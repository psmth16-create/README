import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createCompletedMinuteReader,verifyCompletedCandles,binanceCompletedRow,krakenCompletedRow,coinbaseCompletedRow} from "../src/completed-minute-candles.js";
const minute=Date.parse("2026-12-26T00:01:00Z");
function b(t){return [t,"100","102","98","101","2",t+59999];}
function k(t){return [t/1000,"100","102","98","101","100","2",10];}
function c(t){return [t/1000,98,102,100,101,2];}
const rows=(fn,m,n=360)=>Array.from({length:n},(_,i)=>fn(m-(n-1-i)*60000));
test("same source and request length within minute coalesce 30 concurrent and sequential calls; current candle excluded",async()=>{
 let now=minute+1000,calls=0;const read=createCompletedMinuteReader({clock:()=>now});
 const request={source:"api.binance.us",limit:360,minimum:330,normalize:binanceCompletedRow,load:async()=>{calls++;return rows(b,minute);}};
 const results=await Promise.all(Array.from({length:30},()=>read(request)));
 assert.equal(calls,1);assert.equal(results[0].candles.length,359);assert.equal(results[0].candles.at(-1).time,minute-60000);assert.equal(results[0].latest_completed_at,minute);
 assert.equal(results.every(x=>x===results[0]),true);assert.equal(Object.isFrozen(results[0].candles),true);
 now=minute+59999;assert.equal(await read(request),results[0]);assert.equal(calls,1);
 now=minute+60000;const next=await read({...request,load:async()=>{calls++;return rows(b,minute+60000);}});
 assert.equal(calls,2);assert.equal(next.candles.at(-1).time,minute);assert.equal(next.latest_completed_at,minute+60000);
});
test("source and length isolated; out-of-order fallback source normalized and verified",async()=>{
 let calls=0;const read=createCompletedMinuteReader({clock:()=>minute+2000});
 const bin={source:"api.binance.us",limit:360,minimum:330,normalize:binanceCompletedRow,load:async()=>{calls++;return rows(b,minute);}};
 await read(bin);const extended=await read({...bin,limit:1000,load:async()=>{calls++;return rows(b,minute,1000);}});
 assert.equal(extended.candles.length,999);
 const kraken=await read({source:"Kraken XBT/USD 1-minute OHLC",limit:720,minimum:35,normalize:krakenCompletedRow,load:async()=>{calls++;return rows(k,minute,100);}});
 const coinbase=await read({source:"Coinbase Exchange BTC-USD 1-minute candles (fallback)",limit:300,minimum:35,normalize:coinbaseCompletedRow,load:async()=>{calls++;return rows(c,minute,80).reverse();}});
 assert.equal(calls,4);assert.equal(kraken.candles.at(-1).time,minute-60000);assert.equal(coinbase.candles.at(-1).time,minute-60000);assert.notEqual(coinbase.source,kraken.source);
});
test("no gaps, conflicting/duplicate timestamps, short or stale/invalid rows accepted; errors uncached",async()=>{
 const normal=rows(b,minute);
 const bad=[normal.slice(0,-2),normal.filter((_,i)=>i!==100),[...normal,normal[20]],normal.slice(-30),normal.map((x,i)=>i===20?[...x.slice(0,6),0]:x),normal.map((x,i)=>i===30?[x[0],null,...x.slice(2)]:x)];
 for(const input of bad)assert.throws(()=>verifyCompletedCandles(input,binanceCompletedRow,minute,330));
 let calls=0;const read=createCompletedMinuteReader({clock:()=>minute+1000});
 const req={source:"api.binance.us",limit:360,minimum:330,normalize:binanceCompletedRow,load:async()=>{calls++;if(calls===1)throw Error("provider unavailable");if(calls===2)return normal.slice(0,-2);return normal;}};
 await assert.rejects(read(req),/provider unavailable/);await assert.rejects(read(req),/latest closed minute/);
 const r=await read(req);assert.equal(calls,3);assert.equal(r.candles.length,359);await read(req);assert.equal(calls,3);
});
test("request crossing boundary cannot overwrite or masquerade as the new minute; no hidden retry",async()=>{
 let now=minute+59900,finish,calls=0;const read=createCompletedMinuteReader({clock:()=>now});
 const req={source:"api.binance.us",limit:360,minimum:330,normalize:binanceCompletedRow,load:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}};
 const old=read(req);await Promise.resolve();
 now=minute+60050;
 const fresh=await read({...req,load:async()=>{calls++;return rows(b,minute+60000);}});
 finish(rows(b,minute));await assert.rejects(old,/minute advanced/);
 assert.equal(calls,2);assert.equal(await read(req),fresh);assert.equal(calls,2);
});
test("actual worker polls fresh market/spot/book while reusing exact completed candles; fallback on next minute",async()=>{
 const originalNow=Date.now,originalFetch=globalThis.fetch;let now=minute+5000,binanceAvailable=true,krakenAvailable=true;
 const counts={binanceCandles:0,krakenCandles:0,coinbaseCandles:0,spot:0,market:0,book:0};
 Date.now=()=>now;
 globalThis.fetch=async(url)=>{
  const u=new URL(String(url)),m=Math.floor(now/60000)*60000;
  if(u.hostname==="api.binance.us"&&u.pathname==="/api/v3/klines"){counts.binanceCandles++;if(!binanceAvailable)return new Response("fixture failure",{status:503});return Response.json(rows(b,m,360));}
  if(u.hostname==="api.kraken.com"&&u.pathname.includes("/OHLC")){counts.krakenCandles++;if(!krakenAvailable)return new Response("fixture failure",{status:404});return Response.json({result:{XXBTZUSD:rows(k,m,80),last:1}});}
  if(u.hostname==="api.exchange.coinbase.com"&&u.pathname.includes("/candles")){counts.coinbaseCandles++;return Response.json(rows(c,m,300).reverse());}
  if(u.hostname==="api.binance.us"&&u.pathname.includes("/ticker/price")){counts.spot++;return Response.json({price:"100"});}
  if(u.hostname==="api.coinbase.com"){counts.spot++;return Response.json({data:{amount:"100"}});}
  if(u.hostname==="api.kraken.com"&&u.pathname.includes("/Ticker")){counts.spot++;return Response.json({result:{XXBTZUSD:{c:["100"]}}});}
  if(u.hostname==="external-api.kalshi.com"&&u.pathname.endsWith("/markets")){counts.market++;return Response.json({markets:[{ticker:"KXBTC15M-FIXTURE",status:"active",open_time:new Date(minute-60000).toISOString(),close_time:new Date(minute+840000).toISOString(),floor_strike:100,yes_bid_dollars:.49,yes_ask_dollars:.51,no_bid_dollars:.49,no_ask_dollars:.51}]});}
  if(u.hostname==="external-api.kalshi.com"&&u.pathname.endsWith("/orderbook")){counts.book++;return Response.json({orderbook_fp:{yes_dollars:[[.49,100]],no_dollars:[[.49,100]]}});}
  throw Error("Unexpected offline fixture URL "+u.hostname+u.pathname);
 };
 try{
  const {default:worker}=await import("../src/index.js");
  const env={MONITOR_TOKEN:"fixture-monitor-token",AUTH_SECRET:"fixture-secret"};
  const get=async()=>{const response=await worker.fetch(new Request("https://dashboard.test/api/snapshot",{headers:{Authorization:"Bearer "+env.MONITOR_TOKEN}}),env,{});assert.equal(response.status,200);return response.json();};
  const first=await get();assert.equal(first.snapshot_status,"LIVE");assert.equal(first.candles.source,"Binance BTCUSDT 1-minute klines via api.binance.us");assert.equal(first.candles.latest_completed_at,new Date(minute).toISOString());
  now+=3000;const again=await get();assert.equal(again.snapshot_status,"LIVE");assert.equal(counts.binanceCandles,1);assert.equal(counts.krakenCandles,1);assert.equal(counts.spot,6);assert.equal(counts.market,2);assert.equal(counts.book,2);
  now=minute+65000;binanceAvailable=false;const fallback=await get();assert.equal(fallback.snapshot_status,"LIVE");assert.equal(fallback.candles.source,"Kraken XBT/USD 1-minute OHLC");assert.equal(fallback.candles.latest_completed_at,new Date(minute+60000).toISOString());assert.equal(counts.binanceCandles,2);assert.equal(counts.krakenCandles,2);assert.equal(counts.coinbaseCandles,0);
  now+=3000;const cachedFallback=await get();assert.equal(cachedFallback.candles.source,fallback.candles.source);assert.equal(counts.krakenCandles,2);
  now=minute+125000;krakenAvailable=false;const secondFallback=await get();assert.equal(secondFallback.snapshot_status,"LIVE");assert.equal(secondFallback.candles.source,"Coinbase Exchange BTC-USD 1-minute candles (fallback)");assert.equal(secondFallback.candles.latest_completed_at,new Date(minute+120000).toISOString());assert.equal(counts.coinbaseCandles,1);
 }finally{Date.now=originalNow;globalThis.fetch=originalFetch;}
 const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
 assert.match(source,/const d=await snapshot\(\),scheduledAt/);assert.match(source,/collectPaperTape\(env,d/);
});
