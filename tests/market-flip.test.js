import test from "node:test";
import assert from "node:assert/strict";
import {detectMarketFlip,applyMarketFlipProtection} from "../src/market-flip.js";
const open=Date.UTC(2026,11,1,12,0), now=open+5*60000+5000, t=Math.floor(now/60000)*60;
const q=(end,mid)=>({end_period_ts:end,yes_bid:{close_dollars:String(mid-.01)},yes_ask:{close_dollars:String(mid+.01)}});
function input(dir="UP"){
 const up=dir==="UP",mids=up?[.30,.36,.65]:[.70,.64,.35],live=mids[2];
 const candles=Array.from({length:16},(_,i)=>{const close=50000+(up?1:-1)*i*5;return {time:(t-16*60+i*60)*1000,high:close+3,low:close-3,close};});
 return {market:{ticker:"KXBTC15M-TEST",open_time:new Date(open).toISOString(),close_time:new Date(open+15*60000).toISOString(),yes_bid:live-.01,yes_ask:live+.01},candles,quoteCandles:[q(t-120,mids[0]),q(t-60,mids[1]),q(t,mids[2])],healthySpotFeeds:3,now};
}
test("DOWN-to-UP reversal invalidates the older DOWN entry without forcing BUY UP",()=>{
 const f=input();const flip=detectMarketFlip(f);
 assert.equal(flip.status,"CONFIRMED");assert.equal(flip.confirmed_direction,"UP");
 const old={direction:"DOWN",setup:"CONFIRMED CONTINUATION",forecast:{bias:"DOWN"},main:{direction:"DOWN"},scalp:{direction:"DOWN"},paper_executable:true};
 const after=applyMarketFlipProtection(old,flip);
 assert.equal(after.direction,"WAIT");assert.equal(after.forecast.bias,"DOWN");assert.equal(after.forecast.live_bias,"UP");assert.equal(after.scalp.direction,"WAIT");assert.equal(after.paper_executable,false);
 assert.equal(old.direction,"DOWN");
});
test("UP-to-DOWN confirmation is symmetric and does not suppress a matching valid setup",()=>{
 const flip=detectMarketFlip(input("DOWN"));assert.equal(flip.confirmed_direction,"DOWN");
 assert.equal(applyMarketFlipProtection({direction:"UP",forecast:{bias:"UP"}},flip).direction,"WAIT");
 assert.equal(applyMarketFlipProtection({direction:"DOWN"},flip).direction,"DOWN");
});
test("stale or one-sided live quote and stale/missing history cannot confirm a flip",()=>{
 const f=input();
 assert.notEqual(detectMarketFlip({...f,market:{...f.market,yes_bid:.2,yes_ask:.21}}).status,"CONFIRMED");
 assert.notEqual(detectMarketFlip({...f,market:{...f.market,yes_bid:null}}).status,"CONFIRMED");
 assert.equal(detectMarketFlip({...f,quoteCandles:f.quoteCandles.slice(0,-1)}).status,"UNAVAILABLE");
 assert.equal(detectMarketFlip({...f,candles:f.candles.slice(1)}).status,"UNAVAILABLE");
 assert.equal(detectMarketFlip({...f,healthySpotFeeds:1}).status,"UNAVAILABLE");
});
test("an early opposite move is a watch only and cannot cancel a valid setup",()=>{
 const f=input();f.quoteCandles[2]=q(t,.49);f.market.yes_bid=.48;f.market.yes_ask=.50;
 const flip=detectMarketFlip(f);assert.equal(flip.status,"WATCH");assert.equal(flip.watch_direction,"UP");assert.equal(applyMarketFlipProtection({direction:"DOWN"},flip).direction,"DOWN");
});
test("confirmed reversal guard persists while the new side remains dominant, then clears when it fades",()=>{
 const f=input();const last=f.candles.at(-1);
 const later={...f,now:f.now+60000,candles:[...f.candles,{...last,time:last.time+60000,close:last.close+5,high:last.high+5,low:last.low+5}],quoteCandles:[...f.quoteCandles,q(t+60,.66)],market:{...f.market,yes_bid:.65,yes_ask:.67}};
 assert.equal(detectMarketFlip(later).confirmed_direction,"UP");
 const faded={...later,market:{...later.market,yes_bid:.35,yes_ask:.37}};
 assert.notEqual(detectMarketFlip(faded).status,"CONFIRMED");
});
test("live snapshot applies reversal invalidation before deciding paper eligibility",async()=>{
 const {readFile}=await import("node:fs/promises");
 const server=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
 const html=await readFile(new URL("../public/index.html",import.meta.url),"utf8");
 assert.ok(server.indexOf("out.signal=applyMarketFlipProtection(out.signal,flip)")<server.indexOf("const liveEntryDirection=paperDirectionFromStrategy(out.signal)"));
 assert.match(server,/market_flip:s.market_flip\|\|null/);
 assert.match(html,/entryDirection\|\|flipDirection\|\|flipWatchDirection\|\|forecastWatch/);
 assert.match(html,/"REVERSAL "\+flipDirection\+" · WATCH"/);
});
