import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {OWNER_LATE_PREVIEW,captureOwnerLatePreview,ownerLatePreview} from "../src/owner-late-preview.js";
import {LATE_ENTRY_OPEN_LOCK,evaluateLateEntry} from "../scripts/late-entry-conversion-v1.mjs";
const op=LATE_ENTRY_OPEN_LOCK,cl=op+900,t=(cl-300)*1000,now=t+2000;
const market={ticker:"KXBTC15M-FIXTURE",open_time:new Date(op*1000).toISOString(),close_time:new Date(cl*1000).toISOString(),floor_strike:50000};
const series=Array.from({length:35},(_,i)=>{const close=49900+(i%2?2:-2);return {time:t-(35-i)*60000,open:close,close,high:close+1,low:close-1};});
const quotes=[{end_period_ts:t/1000,yes_bid:{close_dollars:"0.25"},yes_ask:{close_dollars:"0.26"}}];
const core={snapshot_started_at:new Date(t+1000).toISOString(),snapshot_status:"LIVE",snapshot_stale:false,kalshi:{ok:true,market},candles:{ok:true,source:"Binance BTCUSDT 1-minute klines via api.binance.us",series},signal:{direction:"UP",paper_entry:{eligible:true,direction:"UP"}}};
test("same frozen exact 5m candidate, symbol hidden from visitor serialization, primary untouched",()=>{
 const before=JSON.stringify(core),result=captureOwnerLatePreview(core,quotes,now);
 assert.equal(result.available,true);assert.equal(result.forecast,"DOWN");assert.equal(result.executable,false);assert.equal(result.decision_ts,t/1000);assert.ok(result.cost_cap_80);
 const expected=evaluateLateEntry({market:{ticker:market.ticker,open_ts:op,close_ts:cl,strike:50000},candles:series,quoteCandles:quotes,source:"Binance.US BTCUSDT"});
 assert.deepEqual(result.all_high,expected.all_high);assert.deepEqual(result.cost_cap_80,expected.cost_cap_80);
 const cached={...core,[OWNER_LATE_PREVIEW]:result};assert.deepEqual(ownerLatePreview({...cached},now),result);
 assert.equal(JSON.stringify(cached),before);assert.equal(JSON.stringify(core),before);assert.equal(cached.signal.paper_entry.direction,"UP");
 const future={...core,candles:{...core.candles,series:[...series,{time:t,open:50000,close:60000,high:60000,low:50000}]}};
 assert.deepEqual(captureOwnerLatePreview(future,quotes,now),result);
});
test("pending, pre-cutoff capture, invalid/missing exact source/quote, expired and stale fail closed",()=>{
 const pending={...core,snapshot_started_at:new Date(t-2000).toISOString()};
 assert.equal(captureOwnerLatePreview(pending,quotes,t-1000).status,"WAIT_FOR_WINDOW");
 assert.equal(captureOwnerLatePreview(pending,quotes,now).available,false);
 assert.equal(captureOwnerLatePreview({...core,candles:{...core.candles,source:"Kraken"}},quotes,now).available,false);
 assert.equal(captureOwnerLatePreview(core,[],now).available,false);
 assert.equal(captureOwnerLatePreview(core,[{...quotes[0],end_period_ts:t/1000+60}],now).available,false);
 const result=captureOwnerLatePreview(core,quotes,now),cached={...core,[OWNER_LATE_PREVIEW]:result};
 for(const x of [{...cached,snapshot_stale:true},{...cached,snapshot_status:"STALE"},{...cached,kalshi:{...cached.kalshi,market:{...market,ticker:"KXBTC15M-OTHER"}}}])assert.equal(ownerLatePreview(x,now).available,false);
 assert.equal(ownerLatePreview(cached,cl*1000).available,false);assert.equal(ownerLatePreview(cached,t+20000).available,false);
});
test("only existing quotes and owner snapshot gate are wired; no changes to paper strategy",async()=>{
 const index=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
 assert.match(index,/out\[OWNER_LATE_PREVIEW\]=captureOwnerLatePreview\(out,quoteCandles,evaluatedAt\)/);
 assert.match(index,/const late=ownerExperiment&&env\.OWNER_LATE_PREVIEW_ENABLED!=="false"\?\{experimental_late_preview:ownerLatePreview\(freshCore,Date\.now\(\)\)\}:\{\}/);
 assert.match(index,/const ownerExperiment=isOwner&&!monitorAuth&&request\.method==="GET"&&url\.pathname==="\/api\/snapshot"/);
});
