import test from "node:test";
import assert from "node:assert/strict";
import {createSnapshotReader,coherentSnapshot,staleSnapshot,within} from "../src/snapshot-cache.js";
const MIN=60000;
const fixture=(now,ticker="KXBTC15M-EXAMPLE")=>({
 timestamp:new Date(now).toISOString(),snapshot_started_at:new Date(now).toISOString(),
 kalshi:{ok:true,market:{ticker,title:"Contract",open_time:new Date(now-MIN).toISOString(),close_time:new Date(now+14*MIN).toISOString(),floor_strike:87500,yes_ask:.5,no_ask:.51},orderbook:{yes_bids_top:[[.49,1]],no_bids_top:[[.49,1]]}},
 coinbase:{ok:true,price:87501},kraken:{ok:true,price:87500},binance:{ok:false,price:null},
 candles:{ok:true,source:"BTC fixture",series:Array.from({length:35},(_,i)=>({time:now-(35-i)*MIN,close:87500}))},
 signal:{direction:"UP",setup:"BUY",paper_entry:{eligible:true,ask:.5},paper_executable:true,forecast:{bias:"UP"}},official_index:{price:12345},private_test:"discard"
});
test("coherent refresh preserves the previous chart/ticker/timestamp across incomplete and thrown snapshots; stale cannot trade",async()=>{
 let now=1_800_000_000_000,good=fixture(now),calls=0,mode="good";
 const read=createSnapshotReader({clock:()=>now,read:async()=>{calls++;if(mode==="fail")throw Error("provider secret");if(mode==="partial")return {...fixture(now,"NEW"),kalshi:{ok:false,market:null}};return good;}});
 const first=await read();assert.equal(first.snapshot_status,"LIVE");assert.equal(first.signal.paper_entry.eligible,true);
 now+=1000;assert.equal((await read()).snapshot_status,"LIVE");assert.equal(calls,1);
 now+=1000;mode="partial";const stale=await read();assert.equal(stale.snapshot_status,"STALE");assert.equal(stale.snapshot_stale,true);assert.equal(stale.timestamp,first.timestamp);
 assert.equal(stale.kalshi.market.ticker,good.kalshi.market.ticker);assert.equal(stale.kalshi.market.yes_ask,undefined);assert.equal(stale.kalshi.orderbook,null);assert.equal(stale.kalshi.ok,false);assert.equal(stale.candles.series.length,35);assert.equal(stale.candles.ok,false);
 assert.equal(stale.signal.direction,"WAIT");assert.equal(stale.signal.paper_entry.eligible,false);assert.equal(stale.signal.paper_executable,false);assert.equal(stale.signal.forecast.bias,"NEUTRAL");assert.equal(stale.official_index,undefined);assert.equal(stale.private_test,undefined);
 assert.equal(first.signal.direction,"UP");assert.equal(first.kalshi.ok,true);
 now+=1000;await read();assert.equal(calls,2); // short retry cooldown
 now+=3000;mode="fail";const retry=await read();assert.equal(retry.snapshot_status,"STALE");assert.doesNotMatch(JSON.stringify(retry),/provider secret/);
 now+=1000*121;const aged=await read();assert.equal(aged.snapshot_status,"UNAVAILABLE");assert.equal(aged.kalshi.market,null);
 now+=4000;mode="good";good=fixture(now,"RECOVERED");const recovery=await read();assert.equal(recovery.snapshot_status,"LIVE");assert.equal(recovery.kalshi.market.ticker,"RECOVERED");
});
test("single-flight warm refresh keeps still-verified data live until conservative age bound, then fails closed",async()=>{
 let now=1_800_000_000_000,calls=0,resolve;const old=fixture(now),ctx={waitUntil(p){this.pending=p;}};
 const read=createSnapshotReader({clock:()=>now,warmBudgetMs:5,read:()=>++calls===1?Promise.resolve(old):new Promise(r=>{resolve=r;})});
 assert.equal((await read(ctx)).snapshot_status,"LIVE");now+=2000;
 const [a,b]=await Promise.all([read(ctx),read(ctx)]);assert.equal(a.snapshot_status,"LIVE");assert.equal(b.snapshot_status,"LIVE");assert.equal(a.snapshot_refreshing,true);assert.equal(a.timestamp,old.timestamp);assert.equal(a.snapshot_age_ms,2000);assert.equal(calls,2);assert.ok(ctx.pending);
 now+=3000;const still=await read(ctx);assert.equal(still.snapshot_status,"LIVE");assert.equal(still.snapshot_age_ms,5000);assert.equal(calls,2);
 now+=2001;const stale=await read(ctx);assert.equal(stale.snapshot_status,"STALE");assert.equal(stale.kalshi.orderbook,null);assert.equal(stale.signal.paper_entry.eligible,false);
 resolve(fixture(now,"NEXT"));await ctx.pending;assert.equal((await read(ctx)).snapshot_status,"LIVE");assert.equal((await read(ctx)).kalshi.market.ticker,"NEXT");assert.equal(calls,2);
});
test("cold bounded wait fails closed, no fake timestamps; expiry and optional reads cannot manufacture freshness",async()=>{
 let now=1_800_000_000_000,resolve;const ctx={waitUntil(p){this.pending=p;}};
 const read=createSnapshotReader({clock:()=>now,coldBudgetMs:5,read:()=>new Promise(r=>{resolve=r;})});
 const empty=await read(ctx);assert.equal(empty.snapshot_status,"UNAVAILABLE");assert.equal(empty.timestamp,null);assert.equal(empty.signal.direction,"WAIT");
 resolve(fixture(now));await ctx.pending;assert.equal((await read(ctx)).snapshot_status,"LIVE");
 const last=fixture(now);last.kalshi.market.close_time=new Date(now).toISOString();assert.equal(coherentSnapshot(last,now),false);
 const old=fixture(now-12000);assert.equal(coherentSnapshot(old,now),false);
 assert.equal(staleSnapshot(last,now).kalshi.orderbook,null);
 const fallback={ok:false};assert.equal(await within(Promise.reject(Error("private")),5,fallback),fallback);
 assert.equal(await within(new Promise(()=>{}),5,fallback),fallback);
});

test("known incomplete result or contract expiry immediately inhibits reuse even under 7 seconds",async()=>{
 let now=1_800_000_000_000,calls=0,resolve;
 const old=fixture(now),ctx={waitUntil(p){this.pending=p;}},read=createSnapshotReader({clock:()=>now,warmBudgetMs:5,read:()=>++calls===1?Promise.resolve(old):new Promise(r=>{resolve=r;})});
 await read(ctx);now+=3000;assert.equal((await read(ctx)).snapshot_refreshing,true);
 resolve({...fixture(now),kalshi:{ok:false,market:null}});await ctx.pending;
 now+=1;const stale=await read(ctx);assert.equal(stale.snapshot_status,"STALE");assert.equal(stale.signal.paper_entry.eligible,false);assert.equal(calls,2);
 let phase=0,endResolve;const end=fixture(now);end.kalshi.market.close_time=new Date(now+2000).toISOString();
 const atEnd=createSnapshotReader({clock:()=>now,warmBudgetMs:5,read:()=>phase++===0?Promise.resolve(end):new Promise(r=>{endResolve=r;})});
 await atEnd(ctx);now+=2001;const expired=await atEnd(ctx);assert.equal(expired.snapshot_status,"STALE");assert.equal(expired.kalshi.orderbook,null);
 endResolve(fixture(now,"AFTER"));await ctx.pending;
});
