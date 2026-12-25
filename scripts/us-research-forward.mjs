// Frozen Binance.US candidate, forward-only after the untouched historical cutoff.
// Public read-only inputs. No live recommendation or individual account access.
import {evaluateUsResearch,scoreUsResearch,US_RESEARCH_ID,US_RESEARCH_SOURCE,US_RESEARCH_CUTOFF} from "../src/us-research.js";
import {evaluateWatch,scoreWatch,summarizeWatch,boundedForwardLookback,LOCKED_START,ID as WATCH_ID} from "../src/watch-agreement-v1.js";
import {evaluateMarketMidpoint,scoreMarketMidpoint,summarizeMarketMidpoint,MIDPOINT_ID,MIDPOINT_DECISION_CUTOFF} from "../src/market-midpoint-outlook-v1.js";
import {evaluateIndependentPrice,scoreIndependentPrice,summarizeIndependentPrice,INDEPENDENT_PRICE_ID,INDEPENDENT_PRICE_OPEN_LOCK} from "../src/independent-price-v1.js";
import {evaluateFlow,scoreFlow,summarizeFlow,FLOW_ID,FLOW_OPEN_LOCK} from "../src/aggregate-flow-diagnostics-v1.js";
import {evaluateRegime,scoreRegime,summarizeRegime,REGIME_ID,REGIME_OPEN_LOCK} from "../src/volatility-regime-diagnostics-v1.js";
const kalshi="https://external-api.kalshi.com/trade-api/v2",binance="https://api.binance.us/api/v3/klines";
const limit=Math.min(20,Math.max(1,Number(process.env.US_REPLAY_LIMIT)||8));
async function get(base,params){
 const u=new URL(base);for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
 let failure;for(let n=0;n<3;n++){try{const r=await fetch(u,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(15000)});if(r.ok)return await r.json();failure=Error(u.hostname+" HTTP "+r.status);if([403,418,429,451].includes(r.status))throw Object.assign(failure,{permanent:true});}catch(error){failure=error;if(error.permanent)throw error;}await new Promise(r=>setTimeout(r,500*(n+1)));}
 throw failure;
}
const list=await get(kalshi+"/markets",{series_ticker:"KXBTC15M",status:"settled",limit});
const settled=(list.markets||[]).filter(m=>["yes","no"].includes(m.result)).map(m=>({ticker:m.ticker,open_ts:Date.parse(m.open_time)/1000,close_ts:Date.parse(m.close_time)/1000,strike:m.floor_strike,result:m.result==="yes"?"UP":"DOWN"})).filter(m=>m.close_ts-m.open_ts===900&&m.close_ts>US_RESEARCH_CUTOFF).sort((a,b)=>a.open_ts-b.open_ts);
const records=[],watchRecords=[],midpointRecords=[],independentPriceRecords=[],flowRecords=[],regimeRecords=[];
if(settled.length){
 const start=settled[0].open_ts,end=settled.at(-1).close_ts;
 const span=(end-start)/60,lookback=boundedForwardLookback(span);
 if(span*settled.length>10000)throw Error("Replay window too large for bounded provider requests.");
 const [q,k]=await Promise.all([get(kalshi+"/markets/candlesticks",{market_tickers:settled.map(m=>m.ticker).join(","),start_ts:start,end_ts:end,period_interval:1}),get(binance,{symbol:"BTCUSDT",interval:"1m",startTime:(start-lookback*60)*1000,endTime:end*1000-1,limit:1000})]);
 const quoteMap=new Map((q.markets||[]).map(m=>[m.market_ticker||m.ticker,m.candlesticks||[]]));
 const candles=k.map(x=>({time:+x[0],open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5]}));
 for(const market of settled){const input={market,candles,quoteCandles:quoteMap.get(market.ticker)||[],source:US_RESEARCH_SOURCE};const reading=evaluateUsResearch(input);records.push({ticker:market.ticker,close_ts:market.close_ts,...scoreUsResearch(reading,market.result)});
  const watch=market.open_ts>=LOCKED_START?evaluateWatch(input):null;
  if(watch)watchRecords.push({ticker:market.ticker,close_ts:market.close_ts,...scoreWatch(watch,market.result)});
  if(market.close_ts-720>=MIDPOINT_DECISION_CUTOFF){const midpoint=evaluateMarketMidpoint({...input,strictReading:watch});midpointRecords.push({ticker:market.ticker,close_ts:market.close_ts,...scoreMarketMidpoint(midpoint,market.result)});}
  if(market.open_ts>=REGIME_OPEN_LOCK){const regime=evaluateRegime({market,rawKlines:k,quoteCandles:input.quoteCandles,source:US_RESEARCH_SOURCE});regimeRecords.push({ticker:market.ticker,close_ts:market.close_ts,...scoreRegime(regime,market.result)});}
  if(market.open_ts>=FLOW_OPEN_LOCK){const flow=evaluateFlow({market,rawKlines:k,quoteCandles:input.quoteCandles,source:US_RESEARCH_SOURCE});flowRecords.push({ticker:market.ticker,close_ts:market.close_ts,...scoreFlow(flow,market.result)});}
  if(market.open_ts>=INDEPENDENT_PRICE_OPEN_LOCK){const independent=evaluateIndependentPrice({market,candles,source:US_RESEARCH_SOURCE});independentPriceRecords.push({ticker:market.ticker,close_ts:market.close_ts,...scoreIndependentPrice(independent,market.result)});}
 }
}
function summarize(side){
 const forecasts=records.filter(r=>r.available&&(side==="ALL"||r.forecast===side)),entries=records.filter(r=>r.available&&r.eligible&&(side==="ALL"||r.direction===side));
 const correct=forecasts.filter(r=>r.correct).length,wins=entries.filter(r=>r.entry_correct).length;
 return {forecasts:forecasts.length,correct,wrong:forecasts.length-correct,accuracy:forecasts.length?correct/forecasts.length:null,entries:entries.length,wins,losses:entries.length-wins,entry_accuracy:entries.length?wins/entries.length:null,coverage:records.length?entries.length/records.length:null,net:entries.length?Number(entries.reduce((s,r)=>s+r.net,0).toFixed(4)):null};
}
const unavailable=records.filter(r=>!r.available).length;
console.log("BINANCE_US_FORWARD_SHADOW "+JSON.stringify({model:US_RESEARCH_ID,mode:"SHADOW_ONLY",status:records.length?"FORWARD_REPLAY":"NO_FRESH_SETTLEMENTS",cutoff:new Date(US_RESEARCH_CUTOFF*1000).toISOString(),source:"Binance.US completed BTCUSDT 1m candles, official Kalshi settlements and historical quote closes",limitations:"Frozen exploratory research, not live calls, fills or orders. Deduplicate overlapping runs by ticker and model ID. No promotion.",total:records.length,unavailable,all:summarize("ALL"),up:summarize("UP"),down:summarize("DOWN"),records}));
console.log("WATCH_AGREEMENT_FORWARD_ONLY "+JSON.stringify({model:WATCH_ID,mode:"WATCH_ONLY_RESEARCH",locked_open_start:new Date(LOCKED_START*1000).toISOString(),status:watchRecords.length?"FORWARD_REPLAY":"NO_POST_LOCK_SETTLEMENTS",horizon_minutes_remaining:12,source:"Existing authorized Binance.US and Kalshi public forward inputs only; same request count",limitations:"Post-settlement deterministic prospective replay, not contemporaneously logged live signals or actual purchases. Deduplicate by ticker, model and horizon; no P&L or production promotion.",summary:summarizeWatch(watchRecords),records:watchRecords}));
console.log("MARKET_MIDPOINT_OUTLOOK_FORWARD_ONLY "+JSON.stringify({model:MIDPOINT_ID,mode:"FORECAST_RESEARCH_ONLY",decision_cutoff:new Date(MIDPOINT_DECISION_CUTOFF*1000).toISOString(),status:midpointRecords.length?"FORWARD_REPLAY":"NO_POST_CUTOFF_SETTLEMENTS",horizon_minutes_remaining:12,source:"Same exact completed public Kalshi quote and official settlement requested by existing replay",limitations:"Raw market-price comparator, not independent calibrated odds, live forecast, entry, fills or orders. Paired strict only when exact completed Binance.US history available. Deduplicate ticker/model/horizon; no P&L.",summary:summarizeMarketMidpoint(midpointRecords),records:midpointRecords}));
console.log("INDEPENDENT_PRICE_FORECAST_FORWARD_ONLY "+JSON.stringify({model:INDEPENDENT_PRICE_ID,mode:"FORECAST_RESEARCH_ONLY",locked_open_start:new Date(INDEPENDENT_PRICE_OPEN_LOCK*1000).toISOString(),status:independentPriceRecords.length?"FORWARD_REPLAY":"NO_POST_LOCK_SETTLEMENTS",horizon_minutes_remaining:12,source:"Existing source-matched Binance.US completed candles and official Kalshi strike/settlement only; no quote features or additional requests",limitations:"Frozen post-settlement deterministic replay, not live advice, paper entry, fills, P&L or orders. Deduplicate by ticker/model/horizon; no production promotion.",summary:summarizeIndependentPrice(independentPriceRecords),records:independentPriceRecords}));
console.log("AGGREGATE_FLOW_DIAGNOSTICS_FORWARD_ONLY "+JSON.stringify({model:FLOW_ID,mode:"DESCRIPTIVE_RESEARCH_ONLY",locked_open_start:new Date(FLOW_OPEN_LOCK*1000).toISOString(),status:flowRecords.length?"FORWARD_REPLAY":"NO_POST_LOCK_SETTLEMENTS",horizon_minutes_remaining:12,source:"Existing Binance.US raw completed klines and exact Kalshi quote/settlement, no additional requests",limitations:"Aggregate taker activity and mean trade size only; not whale identity, individual prints, prediction, fills or orders. Historical close ask and estimated fee only when quote gate passes, no edge established. Deduplicate ticker/model/horizon. No promotion.",summary:summarizeFlow(flowRecords),records:flowRecords}));
console.log("VOLATILITY_REGIME_DIAGNOSTICS_FORWARD_ONLY "+JSON.stringify({model:REGIME_ID,mode:"DESCRIPTIVE_RESEARCH_ONLY",locked_open_start:new Date(REGIME_OPEN_LOCK*1000).toISOString(),status:regimeRecords.length?"FORWARD_REPLAY":"NO_POST_LOCK_SETTLEMENTS",horizon_minutes_remaining:12,source:"Existing Binance.US completed candle and exact Kalshi quote/settlement inputs only; same request count",limitations:"Historical reconstruction of unchanged candle technical direction only, missing live spot/depth/risk/position conditions. NORMAL DOWN subgroup is not a gate or proven predictor. Estimated one-contract payout less historical quote ask and fee, no actual fills or orders. Deduplicate ticker/model/horizon; no promotion.",summary:summarizeRegime(regimeRecords),records:regimeRecords}));
if(unavailable)process.exitCode=1;
