import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {classifyResearchHealth,safeHistoryIssue,classifyTapeHealth} from "../scripts/health-status.mjs";
test("research health distinguishes the scheduled window, collecting and provider failure without disclosing private details",()=>{
 const candidate={mode:"SHADOW_ONLY",ticker:"PRIVATE-TICKER",direction:"DOWN",ask:0.7,reason:"secret strategy"};
 assert.equal(classifyResearchHealth({...candidate,status:"WAIT_FOR_WINDOW"}).status,"PASS");
 assert.equal(classifyResearchHealth({...candidate,status:"COLLECTING"}).detail,"Research decision inputs not yet complete.");
 assert.equal(classifyResearchHealth({...candidate,status:"COLLECTING",source_error:"https://example.com/private?token=secret"}).detail,"Research provider unavailable; waiting to retry.");
 assert.equal(classifyResearchHealth({...candidate,status:"UNAVAILABLE"}).status,"WARN");
 assert.equal(classifyResearchHealth({...candidate,status:"EXPIRED"}).status,"WARN");
 for(const status of ["SHADOW_ENTRY","SHADOW_WAIT","SHADOW_CONFLICT","EXPLORATORY_CANDIDATE","EXPLORATORY_WAIT"]){
  const result=classifyResearchHealth({...candidate,status});assert.equal(result.status,"PASS");
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE-TICKER|DOWN|0\.7|secret/);
 }
 assert.equal(classifyResearchHealth(null).status,"FAIL");
 assert.equal(classifyResearchHealth({...candidate,status:"BUG"}).status,"FAIL");
});
test("history diagnostics report known migration/quota issues without leaking raw payloads",()=>{
 assert.match(safeHistoryIssue("D1_ERROR: no such table: dashboard_reports; private data"),/migration retry pending/);
 assert.match(safeHistoryIssue(safeHistoryIssue({error:"no such table: dashboard_reports"})),/migration retry pending/);
 assert.match(safeHistoryIssue("D1 daily quota exhausted; token=secret"),/quota or rate limit/);
 assert.match(safeHistoryIssue("No verified dashboard report has been generated yet"),/next verified dashboard report/);
 assert.doesNotMatch(safeHistoryIssue({error:"private token=secret"}),/secret|token/);
});
test("quota bootstrap creates report table twice without existing ledgers or an index scan",()=>{
 const migration=readFileSync(new URL("../migrations/0007_dashboard_reports.sql",import.meta.url),"utf8");
 const workflow=readFileSync(new URL("../.github/workflows/deploy.yml",import.meta.url),"utf8");
 assert.match(workflow,/awk '\/\^CREATE INDEX \/ \{exit\} \{print\}' migrations\/0007_dashboard_reports.sql/);
 assert.match(workflow,/cron: "10 0 \* \* \*"/);
 const bootstrap=migration.split(/^CREATE INDEX /m)[0];
 assert.doesNotMatch(bootstrap,/\b(?:SELECT|DELETE|DROP|ALTER|UPDATE|INSERT)\b/i);
 const db=new DatabaseSync(":memory:");
 db.exec(bootstrap);
 db.exec("INSERT INTO dashboard_reports VALUES ('performance','2026-12-25T00:00:00Z','{}')");
 db.exec(bootstrap);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM dashboard_reports").get().n,1);
 db.close();
});

test("independent tape monitor classification warns about empty, stale, gaps or unavailable, without raw data",()=>{
 const now=Date.now(),base={ok:true,status:"HEALTHY",latest_observation_at:now-1000,private:"secret KXBTC direction DOWN"};
 assert.equal(classifyTapeHealth(base,now).status,"PASS");
 for(const status of ["COLLECTING","EMPTY","STALE","GAP","UNAVAILABLE","UNKNOWN"]){
  const result=classifyTapeHealth({...base,status},now);assert.equal(result.status,"WARN");assert.doesNotMatch(JSON.stringify(result),/secret|KXBTC|DOWN/);
 }
 assert.equal(classifyTapeHealth({...base,latest_observation_at:now-180000},now).status,"WARN");
 assert.equal(classifyTapeHealth({...base,latest_observation_at:null},now).status,"WARN");assert.equal(classifyTapeHealth(null,now).status,"WARN");
});
