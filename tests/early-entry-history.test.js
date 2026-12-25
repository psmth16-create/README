import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadEarlyEntryHistory,EARLY_HISTORY_ENDPOINT} from "../scripts/early-entry-history.mjs";
const now=Date.UTC(2026,11,25,19,30),minute=60000,fixture={source:"Binance public BTCUSDT 1m klines",candles:[{time:1,open:1,high:1,low:1,close:1,volume:1}]};
test("generic backtest fetches only exact completed unique Binance.US candles",async()=>{
 const urls=[];
 const result=await loadEarlyEntryHistory({fixture,now,fetchImpl:async u=>{
  urls.push(u);const start=+u.searchParams.get("startTime"),end=+u.searchParams.get("endTime");
  const page=Array.from({length:Math.min(1000,Math.floor((end-start+1)/minute))},(_,i)=>[start+i*minute,100,101,99,100,2]);
  return Response.json(page);
 }});
 assert.equal(result.sourceKind,"BINANCE_US");assert.equal(result.candles.length,43200);
 assert.equal(result.candles.at(-1).time,now-minute);assert.equal(result.retrievalWarning,null);
 assert.ok(urls.every(u=>u.origin==="https://api.binance.us"));assert.equal(urls.length,44);assert.match(result.dataSource,/Binance\.US/);
});
test("denial, rate limit and partial failure fall back to archive only, never another endpoint",async()=>{
 for(const status of [403,418,429,451,503]){
  let calls=0;const result=await loadEarlyEntryHistory({fixture,now,fetchImpl:async u=>{calls++;assert.equal(u.origin,"https://api.binance.us");return Response.json({}, {status});}});
  assert.equal(calls,1);assert.equal(result.sourceKind,"ARCHIVED_FIXTURE");assert.deepEqual(result.candles,fixture.candles);
  assert.match(result.dataSource,/not verified Binance\.US; not current/);assert.match(result.retrievalWarning,new RegExp("HTTP "+status));
 }
 let calls=0;const result=await loadEarlyEntryHistory({fixture,now,fetchImpl:async u=>{calls++;const start=+u.searchParams.get("startTime");return calls===1?Response.json(Array.from({length:1000},(_,i)=>[start+i*minute,100,101,99,100,2])):Response.json({}, {status:429});}});
 assert.equal(calls,2);assert.deepEqual(result.candles,fixture.candles);assert.equal(result.sourceKind,"ARCHIVED_FIXTURE");
});
test("backtest records source kind, retains proxy limitation, and has no global endpoint",()=>{
 const source=readFileSync(new URL("../scripts/early-entry-backtest.mjs",import.meta.url),"utf8");
 assert.match(source,/source_kind: sourceKind/);assert.match(source,/No historical Kalshi quotes/);assert.doesNotMatch(source,/data-api\.binance\.vision|api\d?\.binance\.com/);
 assert.equal(EARLY_HISTORY_ENDPOINT,"https://api.binance.us/api/v3/klines");
});
