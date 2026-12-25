// Frozen Binance.US candidate, forward-only after the untouched historical cutoff.
// Public read-only inputs. No live recommendation or individual account access.
import {evaluateUsResearch,scoreUsResearch,US_RESEARCH_ID,US_RESEARCH_SOURCE,US_RESEARCH_CUTOFF} from "../src/us-research.js";
const kalshi="https://external-api.kalshi.com/trade-api/v2",binance="https://api.binance.us/api/v3/klines";
const limit=Math.min(20,Math.max(1,Number(process.env.US_REPLAY_LIMIT)||8));
async function get(base,params){
 const u=new URL(base);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
 let failure;for(let n=0;n<3;n++){try{const r=await fetch(u,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(15000)});if(r.ok)return await r.json();failure=Error(u.hostname+" HTTP "+r.status);if(r.status===403||r.status===451)throw Object.assign(failure,{permanent:true});}catch(error){failure=error;if(error.permanent)throw error;}await new Promise(r=>setTimeout(r,500*(n+1)));}
 throw failure;
}
const list=await get(kalshi+"/markets",{series_ticker:"KXBTC15M",status:"settled",limit});
const settled=(list.markets||[]).filter(m=>["yes","no"].includes(m.result)).map(m=>({ticker:m.ticker,open_ts:Date.parse(m.open_time)/1000,close_ts:Date.parse(m.close_time)/1000,strike:m.floor_strike,result:m.result==="yes"?"UP":"DOWN"})).filter(m=>m.close_ts-m.open_ts===900&&m.close_ts>US_RESEARCH_CUTOFF).sort((a,b)=>a.open_ts-b.open_ts);
const records=[];
if(settled.length){
 const start=settled[0].open_ts,end=settled.at(-1).close_ts;
 if((end-start)/60*settled.length>10000||(end-start)/60+35>1000)throw Error("Replay window too large for bounded provider requests.");
 const [q,k]=await Promise.all([get(kalshi+"/markets/candlesticks",{market_tickers:settled.map(m=>m.ticker).join(","),start_ts:start,end_ts:end,period_interval:1}),get(binance,{symbol:"BTCUSDT",interval:"1m",startTime:(start-35*60)*1000,endTime:end*1000-1,limit:1000})]);
 const quoteMap=new Map((q.markets||[]).map(m=>[m.market_ticker||m.ticker,m.candlesticks||[]]));
 const candles=k.map(x=>({time:+x[0],open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5]}));
 for(const market of settled){const reading=evaluateUsResearch({market,candles,quoteCandles:quoteMap.get(market.ticker)||[],source:US_RESEARCH_SOURCE});records.push({ticker:market.ticker,close_ts:market.close_ts,...scoreUsResearch(reading,market.result)});}
}
function summarize(side){
 const forecasts=records.filter(r=>r.available&&(side==="ALL"||r.forecast===side)),entries=records.filter(r=>r.available&&r.eligible&&(side==="ALL"||r.direction===side));
 const correct=forecasts.filter(r=>r.correct).length,wins=entries.filter(r=>r.entry_correct).length;
 return {forecasts:forecasts.length,correct,wrong:forecasts.length-correct,accuracy:forecasts.length?correct/forecasts.length:null,entries:entries.length,wins,losses:entries.length-wins,entry_accuracy:entries.length?wins/entries.length:null,coverage:records.length?entries.length/records.length:null,net:entries.length?Number(entries.reduce((s,r)=>s+r.net,0).toFixed(4)):null};
}
const unavailable=records.filter(r=>!r.available).length;
console.log("BINANCE_US_FORWARD_SHADOW "+JSON.stringify({model:US_RESEARCH_ID,mode:"SHADOW_ONLY",status:records.length?"FORWARD_REPLAY":"NO_FRESH_SETTLEMENTS",cutoff:new Date(US_RESEARCH_CUTOFF*1000).toISOString(),source:"Binance.US completed BTCUSDT 1m candles, official Kalshi settlements and historical quote closes",limitations:"Frozen exploratory research, not live calls, fills or orders. Deduplicate overlapping runs by ticker and model ID. No promotion.",total:records.length,unavailable,all:summarize("ALL"),up:summarize("UP"),down:summarize("DOWN"),records}));
if(unavailable)process.exitCode=1;
