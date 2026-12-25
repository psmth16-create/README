// Prospective 12m volatility-stratified diagnostics. Never authorizes a live/paper entry.
import {analyzeMarket} from "./strategy.js";
import {evaluatePaperEntry} from "./trade-decision.js";
export const REGIME_ID="BINANCE_US_TECHNICAL_VOLATILITY_DIAGNOSTICS_V1";
export const REGIME_SOURCE="Binance.US BTCUSDT";
export const REGIME_OPEN_LOCK=Date.parse("2026-12-25T22:00:00Z")/1000;
export const REGIMES=["QUIET","NORMAL","EXPANDING"];
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const direction=x=>x==="UP"||x==="DOWN";
const fail=reason=>({model:REGIME_ID,available:false,reason,executable:false});
const sd=x=>{const mean=x.reduce((a,b)=>a+b,0)/x.length;return Math.sqrt(x.reduce((a,b)=>a+(b-mean)**2,0)/x.length);};
export function classifyVolatility(closes){
 if(closes.length!==76||closes.some(x=>!Number.isFinite(x)||x<=0))return null;
 const returns=closes.slice(1).map((x,i)=>Math.log(x/closes[i])),long=sd(returns.slice(0,60)),short=sd(returns.slice(-15));
 if(!(long>0&&short>0))return null;
 const ratio=short/long;
 return {ratio,short,long,regime:ratio<.75?"QUIET":ratio<1.25?"NORMAL":"EXPANDING"};
}
function valid(c,t){
 if(!Array.isArray(c)||c.length<7||![0,1,2,3,4,5,6].every(i=>finite(c[i])))return false;
 const [time,o,h,l,close,volume,end]=c.map(Number);
 return time===t&&end===t+59999&&l>0&&l<=Math.min(o,close)&&h>=Math.max(o,close)&&volume>=0;
}
function exactQuote(quoteCandles,t){
 const rows=quoteCandles.filter(q=>q.end_period_ts===t);
 if(!rows.length)return null;
 const v=rows.map(q=>[q.yes_bid?.close_dollars,q.yes_ask?.close_dollars]);
 if(v.some(([b,a])=>!finite(b)||!finite(a)||!(0<+b&&+b<+a&&+a<1)))return null;
 const [bid,ask]=v[0].map(Number);
 if(v.some(([b,a])=>+b!==bid||+a!==ask))return null;
 return {bid,ask,mid:(bid+ask)/2};
}
export function evaluateRegime({market,rawKlines=[],quoteCandles=[],source}={}){
 if(source!==REGIME_SOURCE)return fail("Exact Binance.US source required.");
 if(!market?.ticker||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||+market.strike<=0)return fail("Verified 15-minute contract and strike required.");
 if(market.open_ts<REGIME_OPEN_LOCK)return fail("Before frozen prospective open cutoff.");
 const t=market.close_ts-720,now=t*1000;
 const rows=rawKlines.filter(x=>Array.isArray(x)&&finite(x[0])&&+x[0]>=now-359*60000&&+x[0]<now).sort((a,b)=>+a[0]-+b[0]);
 if(rows.length!==359||rows.some((r,i)=>!valid(r,now-(359-i)*60000)))return fail("Exact 359 completed Binance.US rows missing, duplicated or invalid.");
 const candles=rows.map(x=>({time:+x[0],open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5]}));
 return evaluateRegimeCandles({market,candles,quoteCandles,source});
}
// Same exact completed candle evaluator for already-normalized owner core data.
// No quote data is required to reconstruct the technical side; quote eligibility is optional.
export function evaluateRegimeCandles({market,candles=[],quoteCandles=[],source}={}){
 if(source!==REGIME_SOURCE)return fail("Exact Binance.US source required.");
 if(!market?.ticker||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||+market.strike<=0)return fail("Verified 15-minute contract and strike required.");
 if(market.open_ts<REGIME_OPEN_LOCK)return fail("Before frozen prospective open cutoff.");
 const t=market.close_ts-720,now=t*1000;
 candles=candles.filter(c=>c&&Number.isFinite(c.time)&&c.time>=now-359*60000&&c.time<now).sort((a,b)=>a.time-b.time);
 if(candles.length!==359||candles.some((c,i)=>c.time!==now-(359-i)*60000||!["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))||!(c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0)))return fail("Exact 359 completed Binance.US rows missing, duplicated or invalid.");
 const vol=classifyVolatility(candles.slice(-76).map(c=>c.close));if(!vol)return fail("Rolling volatility regime unavailable.");
 const z=Math.log(candles.at(-1).close/+market.strike)/(vol.short*Math.sqrt(12)),abs=Math.abs(z);
 const q=exactQuote(quoteCandles,t),m={ticker:market.ticker,open_time:new Date(market.open_ts*1000).toISOString(),close_time:new Date(market.close_ts*1000).toISOString(),floor_strike:+market.strike,...(q?{yes_bid_dollars:q.bid,yes_ask_dollars:q.ask,no_bid_dollars:1-q.ask,no_ask_dollars:1-q.bid}:{})};
 const s=analyzeMarket({candles,market:m,now});
 // Exact existing completed-candle technical branch, deliberately lacking contemporaneous spot/depth.
 // This is not primary BUY eligibility; no reconstructed/assumed live freshness, book, risk, position or fills.
 const side=direction(s.direction)?s.direction:null,mid=q?q.mid>.5?"UP":q.mid<.5?"DOWN":null:null;
 const gate=side&&q?evaluatePaperEntry({direction:side,market:m,secondsRemaining:720}):null;
 const strikeSide=z>0?"UP":z<0?"DOWN":null;
 return {model:REGIME_ID,available:true,decision_ts:t,regime:vol.regime,volatility_ratio:vol.ratio,strike_distance_sd:z,distance_band:abs<.5?"NEAR":abs<1?"MEDIUM":"FAR",technical_direction:side??"WAIT",technical_setup:s.setup,confluence_score:side?s.confidence:null,normal_down:vol.regime==="NORMAL"&&side==="DOWN",strike_side:strikeSide,technical_strike_relation:side&&strikeSide?(side===strikeSide?"AHEAD":"BEHIND"):null,midpoint_available:!!q,midpoint_direction:mid,quote_eligible:gate?.eligible??null,unit_cost:gate?.eligible?gate.ask+gate.fee:null,executable:false};
}
export function scoreRegime(reading,settlement){
 if(!direction(settlement))throw Error("Official UP/DOWN settlement required.");
 return {...reading,settlement};
}
export function summarizeRegime(records){
 const valid=records.filter(r=>r.available);
 function stats(group,side){
  const calls=group.filter(r=>direction(r.technical_direction)&&(side==="ALL"||r.technical_direction===side)),wins=calls.filter(r=>r.technical_direction===r.settlement).length;
  const eligible=calls.filter(r=>r.quote_eligible&&Number.isFinite(r.unit_cost)),ew=eligible.filter(r=>r.technical_direction===r.settlement).length;
  const paired=calls.filter(r=>direction(r.midpoint_direction)),mw=paired.filter(r=>r.midpoint_direction===r.settlement).length;
  return {calls:calls.length,correct:wins,wrong:calls.length-wins,accuracy:calls.length?wins/calls.length:null,coverage:records.length?calls.length/records.length:null,within_cohort_coverage:group.length?calls.length/group.length:null,paired_midpoint_calls:paired.length,paired_midpoint_correct:mw,paired_midpoint_accuracy:paired.length?mw/paired.length:null,eligible:eligible.length,eligible_correct:ew,eligible_wrong:eligible.length-ew,eligible_coverage:records.length?eligible.length/records.length:null,estimated_net:eligible.length?Number((ew-eligible.reduce((a,r)=>a+r.unit_cost,0)).toFixed(4)):null};
 }
 const cohort=g=>({n:g.length,wait:g.filter(r=>r.technical_direction==="WAIT").length,quote_available:g.filter(r=>r.midpoint_available).length,...Object.fromEntries(["ALL","UP","DOWN"].map(side=>[side,stats(g,side)]))});
 return {total:records.length,available:valid.length,unavailable:records.length-valid.length,technical:cohort(valid),regimes:Object.fromEntries(REGIMES.map(k=>[k,cohort(valid.filter(r=>r.regime===k))])),normal_down:stats(valid.filter(r=>r.regime==="NORMAL"),"DOWN")};
}
