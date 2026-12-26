import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import worker from "../src/index.js";
import {createDashboardReportReader,refreshDashboardReport,isMaintenanceSlot,isReportRefreshSlot,isBacktestRefreshSlot,REPORT_POLICIES,validVisitorId,ACTIVE_VISITOR_MS} from "../src/dashboard-reporting.js";

function fakeD1(){
 const rows=new Map(),queries=[];let unavailable=false;
 const db={prepare(sql){queries.push(sql);let args=[];const stmt={bind(...x){args=x;return stmt},async first(){if(unavailable)throw Error("daily D1 row read quota exhausted");const row=rows.get(args[0]);return row?{...row}:null},async run(){if(unavailable)throw Error("quota");rows.set(args[0],{generated_at:args[1],payload_json:args[2]});return {success:true}}};return stmt;}};
 return {env:{DB:db},rows,queries,fail(){unavailable=true;}};
}
function fakeEdge(){const records=new Map();return {async match(req){const metadata=records.get(req.url);return metadata?new Response(metadata):undefined;},async put(req,response){records.set(req.url,await response.text());}};}
const report={ok:true,calls:[{status:"RESOLVED",won:1}],summary:{wins:1,losses:0,accuracy:1}};
test("visitor performance polling uses only a materialized report and coalesces reads",async()=>{
 const d=fakeD1(),t=Date.parse("2026-12-25T12:00Z");await refreshDashboardReport(d.env,"performance",async()=>report,t);
 d.queries.length=0;
 const r=createDashboardReportReader({now:()=>t+1000});
 const [a,b]=await Promise.all([r.read(d.env,"performance"),r.read(d.env,"performance")]);
 assert.equal(a.summary.wins,1);assert.equal(a.stale,false);assert.equal(b.generated_at,new Date(t).toISOString());assert.equal(d.queries.length,1);
 assert.match(d.queries[0],/FROM dashboard_reports WHERE cache_key/);await r.read(d.env,"performance");assert.equal(d.queries.length,1);
});
test("cold isolate can display genuine edge-cached history on D1 failure, explicitly stale",async()=>{
 const d=fakeD1(),edge=fakeEdge(),t=Date.parse("2026-12-25T12:00Z");
 await refreshDashboardReport(d.env,"performance",async()=>report,t);
 await createDashboardReportReader({edge,now:()=>t+1000}).read(d.env,"performance");d.fail();
 const stale=await createDashboardReportReader({edge,now:()=>t+500000}).read(d.env,"performance");
 assert.equal(stale.ok,true);assert.equal(stale.stale,true);assert.equal(stale.cache_age_ms,500000);assert.match(stale.database_error,/quota/);
 assert.equal(stale.summary.wins,1);assert.equal(stale.generated_at,new Date(t).toISOString());
 const none=await createDashboardReportReader({now:()=>t+500000}).read(d.env,"performance");
 assert.equal(none.ok,false);assert.equal(none.generated_at,null);assert.equal(none.summary,undefined);
});
test("refresh cadence is persistent across collector cold starts, and failure does not replace history",async()=>{
 const d=fakeD1(),t=Date.parse("2026-12-25T12:00Z");let builds=0;
 const build=async()=>{builds++;return report;};
 assert.equal(await refreshDashboardReport(d.env,"backtest",build,t),true);
 assert.equal(await refreshDashboardReport(d.env,"backtest",build,t+3600000),false);assert.equal(builds,1);
 await assert.rejects(refreshDashboardReport(d.env,"backtest",async()=>{throw Error("unavailable");},t+21600000),/unavailable/);
 assert.equal(JSON.parse(d.rows.get("backtest").payload_json).summary.wins,1);
 assert.equal(isReportRefreshSlot(t),false);assert.equal(isReportRefreshSlot(t+2*60000),true);assert.equal(isReportRefreshSlot(t+60000),false);
 assert.equal(isMaintenanceSlot(Date.parse("2026-12-26T00:20Z")),true);
 assert.equal(isMaintenanceSlot(Date.parse("2026-12-26T00:50Z")),true);
 assert.equal(isMaintenanceSlot(Date.parse("2026-12-26T01:20Z")),false);
});
test("only admin owns browser counts; active interval, anonymous UUID and heartbeat write guard are explicit",async()=>{
 const counts=[],DB={prepare(sql){counts.push(sql);return {bind(){return this},async first(){return {n:7}},async run(){return {success:true}}};}};
 const env={ADMIN_PASSWORD:"test-admin-password",AUTH_SECRET:"test-owner-session-secret",DB};
 const anon=await worker.fetch(new Request("https://dashboard.test/api/visitors/stats"),env,{});
 assert.equal(anon.status,401);assert.equal(counts.length,0);
 const login=await worker.fetch(new Request("https://dashboard.test/auth/admin",{method:"POST",headers:{Origin:"https://dashboard.test"},body:new URLSearchParams({password:env.ADMIN_PASSWORD})}),env,{});
 assert.equal(login.status,303);const Cookie=login.headers.get("Set-Cookie").split(";")[0];
 const response=await worker.fetch(new Request("https://dashboard.test/api/visitors/stats",{headers:{Cookie}}),env,{});
 assert.equal(response.status,200);const d=await response.json();assert.equal(d.active,7);assert.equal(d.active_window_seconds,120);assert.equal(d.unit,"anonymous browser IDs");assert.equal(ACTIVE_VISITOR_MS,120000);
 assert.ok(counts.every(sql=>/SELECT COUNT/.test(sql)));
 const adminPage=await worker.fetch(new Request("https://dashboard.test/admin",{headers:{Cookie}}),env,{});
 const html=await adminPage.text();assert.match(html,/Owner-only audience analytics/);assert.match(html,/\/api\/visitors\/stats/);
 const page=await worker.fetch(new Request("https://dashboard.test/admin"),env,{});assert.doesNotMatch(await page.text(),/Live audience/);
 assert.equal(validVisitorId("not-a-visitor"),false);assert.equal(validVisitorId("12345678-1234-4abc-8abc-123456789abc"),true);
 const heartbeat=await worker.fetch(new Request("https://dashboard.test/api/visitors/heartbeat",{method:"POST",headers:{Cookie,"Content-Type":"application/json"},body:JSON.stringify({visitor_id:"12345678-1234-4abc-8abc-123456789abc"})}),env,{});
 assert.equal(heartbeat.status,200);assert.match(counts.at(-1),/WHERE site_visitors.last_seen<=/);
});
test("heavy reads are behind scheduled report builders, retention uses date guard, and settlement lifecycle is direction-aware",async()=>{
 const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
 const backtest=source.slice(source.indexOf('if(url.pathname==="/api/backtest")'),source.indexOf('if(url.pathname==="/api/market-result")'));
 assert.match(backtest,/dashboardReports.read\(env,"backtest"\)/);assert.doesNotMatch(backtest,/persistObservation|LIMIT 10000|\.prepare\(/);
 assert.match(source,/if\(existing\)return;/);assert.match(source,/latest\?\.snapshot_at\?\.slice\(0,10\)===day/);
 assert.match(source,/WHEN direction='UP' THEN CASE WHEN \?='yes'/);
 assert.doesNotMatch(source,/DELETE FROM trade_calls|DELETE FROM session_forecasts/);
});
test("scheduled reports use one materialization per settlement quarter and four backtests daily, not every minute",async()=>{
 const start=Date.parse("2026-12-26T00:00Z"),minutes=Array.from({length:1440},(_,i)=>start+i*60000);
 const perf=minutes.filter(isReportRefreshSlot),bt=minutes.filter(isBacktestRefreshSlot);
 assert.equal(perf.length,96);assert.equal(bt.length,4);
 assert.deepEqual(perf.slice(0,4).map(x=>new Date(x).getUTCMinutes()),[2,17,32,47]);
 assert.deepEqual(bt.map(x=>new Date(x).toISOString().slice(11,16)),["00:14","06:14","12:14","18:14"]);
 assert.equal(REPORT_POLICIES.performance.refreshMs,900000);
 // Full bounded query sample cost comparison, not measured Cloudflare billing rows.
 const oldMaterializations=minutes.filter(t=>new Date(t).getUTCMinutes()%5===0).length;
 assert.equal(oldMaterializations,288);assert.equal((oldMaterializations-perf.length)*1650,316800);
 const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8"),scheduled=source.slice(source.indexOf("async scheduled(controller"));
 assert.ok(scheduled.indexOf("collectPaperTape(")<scheduled.indexOf("await runTrackingCycle("));
 assert.ok(scheduled.indexOf("await runTrackingCycle(")<scheduled.indexOf("isReportRefreshSlot("));
 assert.match(scheduled,/if\(env.DB&&isBacktestRefreshSlot\(scheduledAt\)\)\{/);
 const config=await readFile(new URL("../wrangler.toml",import.meta.url),"utf8");assert.match(config,/crons = \["\* \* \* \* \*"\]/);
});
test("performance cadence is persistent; genuine generated timestamp and stale state stay explicit",async()=>{
 const d=fakeD1(),t=Date.parse("2026-12-25T12:02Z");let builds=0;const build=async()=>{builds++;return report;};
 assert.equal(await refreshDashboardReport(d.env,"performance",build,t),true);
 assert.equal(await refreshDashboardReport(d.env,"performance",build,t+300000),false);
 assert.equal(await refreshDashboardReport(d.env,"performance",build,t+600000),false);assert.equal(builds,1);
 const fresh=await createDashboardReportReader({now:()=>t+15*60000}).read(d.env,"performance");
 assert.equal(fresh.stale,false);assert.equal(fresh.generated_at,new Date(t).toISOString());assert.equal(fresh.refresh_interval_ms,900000);
 const old=await createDashboardReportReader({now:()=>t+17*60000+1}).read(d.env,"performance");
 assert.equal(old.stale,true);assert.equal(old.generated_at,fresh.generated_at);
 assert.equal(await refreshDashboardReport(d.env,"performance",build,t+15*60000),true);assert.equal(builds,2);
});
