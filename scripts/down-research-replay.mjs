// Public data only. Replays the frozen DOWN candidate at exactly 12 minutes remaining.
// The official outcome is read only for scoring after the pre-outcome features are computed.
import {evaluateDownResearch,evaluateDirectionResearch,scoreDirectionResearch,summarizeDirectionResearch} from "../src/down-research.js";
import {analyzeMarket} from "../src/strategy.js";
import {evaluatePaperEntry} from "../src/trade-decision.js";
const base="https://external-api.kalshi.com/trade-api/v2",binance="https://data-api.binance.vision/api/v3/klines";
const limit=Math.min(20,Math.max(1,Number(process.env.DOWN_REPLAY_LIMIT)||8));
function seconds(x){return Math.floor(Date.parse(x)/1000);}
async function get(url,params){
 const u=new URL(url);for(const [key,val] of Object.entries(params))u.searchParams.set(key,val);
 let failure;for(let i=0;i<3;i++){try{const r=await fetch(u,{headers:{accept:"application/json"},signal:AbortSignal.timeout(15000)});if(r.ok)return await r.json();failure=new Error(u.hostname+" HTTP "+r.status);if(r.status!==429&&r.status<500)throw failure;}catch(e){failure=e;} await new Promise(resolve=>setTimeout(resolve,500*(i+1)));}
 throw failure;
}
const list=await get(base+"/markets",{series_ticker:"KXBTC15M",status:"settled",limit});
const settled=(list.markets||[]).filter(m=>["yes","no"].includes(m.result)&&seconds(m.close_time)-seconds(m.open_time)===900).map(m=>({ticker:m.ticker,open_ts:seconds(m.open_time),close_ts:seconds(m.close_time),strike:m.floor_strike,result:m.result==="yes"?"UP":"DOWN"})).sort((a,b)=>a.open_ts-b.open_ts);
if(!settled.length)throw new Error("No officially settled 15-minute markets returned.");
const records=[];
for(let i=0;i<settled.length;){
 // Bound each batch to the documented 10,000 requested quote periods and 1,000 Binance bars.
 const chunk=[settled[i++]];
 while(i<settled.length){const next=settled[i],span=(next.close_ts-chunk[0].open_ts)/60;if(span*(chunk.length+1)>10000||span+360>1000)break;chunk.push(next);i++;}
 const start=chunk[0].open_ts,end=chunk.at(-1).close_ts;
 const [q,k]=await Promise.all([get(base+"/markets/candlesticks",{market_tickers:chunk.map(m=>m.ticker).join(","),start_ts:start,end_ts:end,period_interval:1}),get(binance,{symbol:"BTCUSDT",interval:"1m",startTime:(start-360*60)*1000,endTime:end*1000-1,limit:1000})]);
 const quoteMap=new Map((q.markets||[]).map(m=>[m.market_ticker||m.ticker,m.candlesticks||[]]));
 const candles=k.map(row=>({time:Number(row[0]),open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[5])}));
 for(const m of chunk){
  const quoteCandles=quoteMap.get(m.ticker)||[],decision=m.close_ts-720,quote=quoteCandles.find(q=>q.end_period_ts===decision);
  const research=evaluateDownResearch({market:m,candles,quoteCandles});
  const before=candles.filter(x=>x.time<decision*1000&&x.time>=decision*1000-360*60000);
  const bid=Number(quote?.yes_bid?.close_dollars),ask=Number(quote?.yes_ask?.close_dollars);
  const market={ticker:m.ticker,floor_strike:m.strike,open_time:new Date(m.open_ts*1000).toISOString(),close_time:new Date(m.close_ts*1000).toISOString(),yes_bid_dollars:bid,yes_ask_dollars:ask,no_bid_dollars:1-ask,no_ask_dollars:1-bid};
  const strict=analyzeMarket({candles:before,now:decision*1000,market});
  const old=evaluatePaperEntry({direction:strict.direction,market,secondsRemaining:720});
  const baseline=old.direction==="DOWN"&&old.eligible;
  const won=m.result==="DOWN";
  const directionResearch=[13,12,11].map(minutes=>scoreDirectionResearch(evaluateDirectionResearch({market:m,candles,quoteCandles},minutes),m.result));
  records.push({ticker:m.ticker,decision_ts:decision,settlement:m.result,direction_research:directionResearch,research:{...research,won:research.eligible?won:null,net:research.eligible?Number(((won?1:0)-research.unit_cost).toFixed(4)):null},baseline:{eligible:baseline,reason:old.reason,won:baseline?won:null,net:baseline?Number(((won?1:0)-old.unit_cost).toFixed(4)):null}});
 }
}
const totals=key=>{const calls=records.filter(r=>r[key].eligible),wins=calls.filter(r=>r[key].won).length;return {calls:calls.length,wins,losses:calls.length-wins,accuracy:calls.length?wins/calls.length:null,net:Number(calls.reduce((s,r)=>s+r[key].net,0).toFixed(4))};};
console.log("DOWN_RESEARCH_REPLAY "+JSON.stringify({mode:"SHADOW_ONLY",source:"Actual Kalshi quote closes and official settlement, Binance BTCUSDT completed candles",limitations:"Hypothetical one-contract ask and estimated fee, no execution/fill proof. Baseline omits historical order-book and live multi-feed checks.",total:records.length,research:totals("research"),baseline:totals("baseline"),records}));
const newest=settled.at(-1).close_ts,generated=Math.floor(Date.now()/1000);
console.log("DIRECTION_SHADOW_REPLAY "+JSON.stringify({mode:"SHADOW_ONLY",generated_at:new Date(generated*1000).toISOString(),newest_settlement:new Date(newest*1000).toISOString(),settlement_stale:generated-newest>45*60,source:"Official Kalshi settlement, completed quote candles and Binance 1m BTCUSDT",limitations:"Historical replay, not contemporaneously logged live calls or proven contract fills. Frozen DOWN candidate only at 12m. UP complement and 13/11m uses are exploratory. Horizons overlap: never add their net together. Deduplicate runs by ticker and minutes_remaining.",total:records.length,horizons:summarizeDirectionResearch(records),records:records.map(({ticker,settlement,direction_research})=>({ticker,settlement,direction_research}))}));
if(records.some(r=>!r.research.available||r.direction_research.some(x=>!x.available))||generated-newest>45*60){console.error("Incomplete research inputs or stale settlement feed; inspect report.");process.exitCode=1;}
