// Offline replay, never imported by Worker. Directory inputs:
// Binance.US raw BTCUSDT 1m rows in candles.json, finalized binary Kalshi
// {ticker,open_ts,close_ts,strike,result:UP|DOWN}[] in markets.json, and
// unmodified Kalshi batch candles in q<number>.json. Outputs aggregates only.
import {readFileSync,readdirSync} from "node:fs";
import {analyzeMarket} from "../src/strategy.js";
import {indicatorSample} from "../src/indicator-health.js";
import {evaluatePaperEntry} from "../src/trade-decision.js";
import {evaluateLateEntry,LATE_ENTRY_OPEN_LOCK} from "./late-entry-conversion-v1.mjs";
const root=process.argv[2],read=file=>JSON.parse(readFileSync(root+"/"+file,"utf8"));
const quotes=new Map(),bars=new Map(),seen=new Set();
for(const file of readdirSync(root).filter(x=>/^q[0-9]+\.json$/.test(x))){
 for(const m of read(file).markets){
  if(quotes.has(m.market_ticker))throw Error("Duplicate market in quote input");
  quotes.set(m.market_ticker,m.candlesticks);
 }
}
for(const x of read("candles.json")){
 const [time,open,high,low,close,volume,end]=x.slice(0,7).map(Number);
 if(![time,open,high,low,close,volume].every(Number.isFinite)||time%60000||end!==time+59999||end>=Date.now()||low<=0||high<Math.max(open,close)||low>Math.min(open,close)||volume<0||bars.has(time))throw Error("Invalid minute data");
 bars.set(time,{time,open,high,low,close,volume});
}
const markets=read("markets.json").sort((a,b)=>a.open_ts-b.open_ts);
const dir=x=>["UP","DOWN"].includes(x)?x:null,side=x=>x>0?"UP":x<0?"DOWN":null;
const fraction=(a,b)=>b?a/b:null;
function stats(rows,label){
 const calls=rows.filter(r=>dir(r[label])),n=calls.length;
 const score=a=>{
  const count=a.length,wins=a.filter(r=>r[label]===r.outcome).length,p=fraction(wins,count),z=1.96;
  const center=p+z*z/(2*count),half=z*Math.sqrt((p*(1-p)+z*z/(4*count))/count);
  return {count,wins,accuracy:p,wilson95:count?[center-half,center+half].map(v=>v/(1+z*z/count)):null};
 };
 return {...score(calls),coverage:fraction(n,rows.length),up:score(calls.filter(r=>r[label]==="UP")),down:score(calls.filter(r=>r[label]==="DOWN"))};
}
function pnl(rows,key){
 const trades=rows.filter(r=>r[key]?.eligible);
 const money=a=>{
  let wins=0,gross=0,cost=0,fees=0,peak=0,drawdown=0;
  for(const r of a){
   const t=r[key],won=+(t.direction===r.outcome);
   gross+=won-t.ask;wins+=won;cost+=t.ask+t.fee;fees+=t.fee;peak=Math.max(peak,gross-fees);drawdown=Math.max(drawdown,peak-gross+fees);
  }
  return {trades:a.length,wins,accuracy:fraction(wins,a.length),gross,fees,cost,net:a.length?gross-fees:null,roi:fraction(gross-fees,cost),drawdown:a.length?drawdown:null};
 };
 return {...money(trades),coverage:fraction(trades.length,rows.length),up:money(trades.filter(r=>r[key].direction==="UP")),down:money(trades.filter(r=>r[key].direction==="DOWN"))};
}
function paired(rows,a,b){
 const both=rows.filter(r=>dir(r[a])&&dir(r[b]));
 return {n:both.length,only_a:both.filter(r=>r[a]===r.outcome&&r[b]!==r.outcome).length,only_b:both.filter(r=>r[b]===r.outcome&&r[a]!==r.outcome).length};
}
const results={candles:bars.size,markets:markets.length,quotes:quotes.size,from:markets[0].open_ts,to:markets.at(-1).close_ts,cutoffs:[.6,.8].map(v=>markets[Math.floor(v*markets.length)].open_ts),horizons:{}};
for(const m of markets){
 if(!/^KXBTC15M-/.test(m.ticker)||!dir(m.result)||!(m.strike>0)||m.close_ts-m.open_ts!==900||m.open_ts%900||m.close_ts*1000>Date.now()||seen.has(m.open_ts))throw Error("Invalid contract");
 seen.add(m.open_ts);
}
const partitions=rows=>({development:rows.filter(r=>r.start<results.cutoffs[0]),validation:rows.filter(r=>r.start>=results.cutoffs[0]&&r.start<results.cutoffs[1]),holdout:rows.filter(r=>r.start>=results.cutoffs[1])});
let sequence=new Map();
for(const h of [12,7,5]){
 const rows=[];
 for(const m of markets){
  const t=m.close_ts-60*h,candles=Array.from({length:360},(_,i)=>bars.get((t-(360-i)*60)*1000));
  if(candles.some(c=>!c))continue;
  const market={ticker:m.ticker,open_time:new Date(m.open_ts*1000).toISOString(),close_time:new Date(m.close_ts*1000).toISOString(),floor_strike:m.strike};
  const s=analyzeMarket({candles,now:t*1000,market}),last=candles.at(-1).close;
  const r={start:m.open_ts,outcome:m.result,forecast:dir(s.forecast?.bias),setup:dir(s.direction),target:side(last-m.strike),momentum:side(last-candles.at(-6).close)};
  const states=indicatorSample(s);
  for(const [k,v] of Object.entries(states))r["i_"+k]=dir(v?.toUpperCase());
  r.continuation=/CONTINUATION/.test(s.setup)?r.setup:null;
  r.reversal=/RECLAIM|REJECTION|REVERSAL/.test(s.setup)?r.setup:null;
  const raw=quotes.get(m.ticker)||[],matching=raw.filter(x=>x.end_period_ts===t),q=matching.length===1?matching[0]:null;
  const bid=Number(q?.yes_bid?.close_dollars),ask=Number(q?.yes_ask?.close_dollars);
  if(bid>0&&bid<ask&&ask<1){
   r.matched=true;r.midpoint=side(bid+ask-1);
   r.blend=r.forecast===r.midpoint?r.forecast:null;
   const priced={...market,yes_bid:bid,yes_ask:ask,no_bid:+(1-ask).toFixed(4),no_ask:+(1-bid).toFixed(4)};
   const gate=direction=>evaluatePaperEntry({direction,market:priced,secondsRemaining:h*60});
   r.entry=gate(r.setup);r.confirmed=gate(r.blend);
   if(r.entry.eligible&&!sequence.has(m.ticker))sequence.set(m.ticker,r.entry);
   if(h===5&&m.open_ts>=LATE_ENTRY_OPEN_LOCK){
    const late=evaluateLateEntry({market:m,candles,quoteCandles:[q],source:"Binance.US BTCUSDT"});
    r.postlock=true;r.late=late.available?late.forecast:null;
    for(const k of ["all_high","cost_cap_80"])if(late[k])r[k]={eligible:true,direction:late[k].side,ask:late[k].ask,fee:late[k].estimated_fee};
   }
  }
  if(h===5)r.first=sequence.get(m.ticker);
  rows.push(r);
 }
 const parts=partitions(rows),report=results.horizons[h]={};
 for(const [label,block] of Object.entries(parts)){
  const matched=block.filter(x=>x.matched);
  const scores=(rs,keys)=>Object.fromEntries(keys.map(k=>[k,stats(rs,k)]));
  const keys=["forecast","setup","target","momentum","reversal","continuation"];
  report[label]={n:block.length,...scores(block,keys),indicators:scores(block,Object.keys(rows[0]).filter(k=>k.startsWith("i_"))),paired_target:paired(block,"forecast","target"),
   matched:{n:matched.length,...scores(matched,[...keys,"midpoint","blend"]),paired_midpoint:paired(matched,"forecast","midpoint"),entry:pnl(matched,"entry"),confirmed:pnl(matched,"confirmed")}};
  if(h===5){
   report[label].first=pnl(block,"first");
   const late=block.filter(x=>x.postlock);report[label].postlock={n:late.length,forecast:stats(late,"late"),high:pnl(late,"all_high"),cap:pnl(late,"cost_cap_80")};
  }
 }
 console.error("Completed horizon",h,rows.length);
}
console.log(JSON.stringify(results));
