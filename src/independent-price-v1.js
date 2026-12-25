// Frozen forecast-only research; no order, quote, entry, or network inputs.
// Never imported by the production decision engine.
import parameters from "./independent-price-v1-parameters.json" with {type:"json"};
import {predictiveRead} from "./strategy.js";
export const INDEPENDENT_PRICE_ID=parameters.id, INDEPENDENT_PRICE_SOURCE=parameters.source;
export const INDEPENDENT_PRICE_OPEN_LOCK=Date.parse(parameters.lockedOpenStart)/1000;
const H=12,mean=x=>x.reduce((a,b)=>a+b,0)/x.length,finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x)),clamp=x=>Math.max(1e-6,Math.min(1-1e-6,x));
const dir=x=>["UP","DOWN"].includes(x)?x:null;
const probabilityDirection=(p,t)=>p>=t?"DOWN":p<=1-t?"UP":null;
const fail=reason=>({model:INDEPENDENT_PRICE_ID,mode:"FORECAST_RESEARCH_ONLY",available:false,forecast:null,watch:null,strong:null,strict_available:false,executable:false,reason});
const valid=(c,t)=>c.time===t&&["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0;
function exactPast(candles,t,n){
 const w=candles.filter(c=>c.time>=t-n*60000&&c.time<t).sort((a,b)=>a.time-b.time);
 return w.length===n&&!w.some((c,i)=>!valid(c,t-(n-i)*60000))?w:null;
}
export function independentPriceFeatures(w,strike){
 if(!Array.isArray(w)||w.length!==35||!Number.isFinite(strike)||strike<=0)return null;
 const closes=w.map(c=>c.close),vols=w.map(c=>c.volume),last=w.at(-1);
 const atr=mean(w.slice(-15).map((c,i)=>Math.max(c.high-c.low,Math.abs(c.high-closes[19+i]),Math.abs(c.low-closes[19+i]))));
 if(!(atr>0))return null;
 const diffs=closes.slice(-20).slice(1).map((x,i)=>x-closes.slice(-20)[i]),sd=Math.sqrt(mean(diffs.map(x=>(x-mean(diffs))**2))),rel=n=>(last.close-closes.at(-n-1))/atr;
 const priorRange=mean(w.slice(-30,-15).map(c=>c.high-c.low)),volRegime=atr/last.close*10000,range=Math.max(last.high-last.low,1e-9),wick=((last.close-last.low)-(last.high-last.close))/range;
 return [(strike-last.close)/atr,(w.at(-3).open-last.close)/atr,-rel(1),-rel(3),-rel(5),-rel(15),sd/atr,(last.high-last.close)/range,last.volume/Math.max(mean(vols.slice(-21,-1)),1e-9),Math.log(Math.max(1e-8,volRegime)),Math.log(Math.max(1e-8,atr/Math.max(priorRange,1e-8))),wick,rel(1)-rel(5)/5,rel(3)-rel(15)/5,Math.sign(rel(1))*Math.sign(rel(5)),Math.abs(last.close-strike)/atr];
}
export function evaluateIndependentPrice({market,candles=[],source,developmentOnly=false,includeStrict=true}={}){
 if(source!==INDEPENDENT_PRICE_SOURCE)return fail("Exact Binance.US source required.");
 if(!market||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||Number(market.strike)<=0)return fail("Verified 15-minute contract and strike required.");
 if(!developmentOnly&&market.open_ts<INDEPENDENT_PRICE_OPEN_LOCK)return fail("Contract opened before prospective lock.");
 const decision=market.close_ts-H*60,t=decision*1000,w=exactPast(candles,t,35);
 if(!w)return fail("Exact 35 completed source candles missing or invalid.");
 const strike=Number(market.strike),features=independentPriceFeatures(w,strike);
 if(!features||features.some(x=>!Number.isFinite(x)))return fail("Price-only features unavailable.");
 const model=parameters.model,z=model.b+features.reduce((a,v,i)=>a+Math.max(-8,Math.min(8,(v-model.m[i])/model.s[i]))*model.w[i],0),p=1/(1+Math.exp(-Math.max(-40,Math.min(40,z))));
 const forecast=p>.5?"DOWN":p<.5?"UP":null,watch=probabilityDirection(p,parameters.watchThreshold),strong=probabilityDirection(p,parameters.strongThreshold),last=w.at(-1).close,naive=last>strike?"UP":last<strike?"DOWN":null;
 const strictHistory=includeStrict===true?exactPast(candles,t,360):null,strictReading=strictHistory?predictiveRead(strictHistory,t,market.close_ts*1000,strike,market.open_ts*1000):null;
 const strictAvailable=!!strictReading&&["UP","DOWN","NEUTRAL"].includes(strictReading.bias);
 return {model:INDEPENDENT_PRICE_ID,mode:"FORECAST_RESEARCH_ONLY",source:INDEPENDENT_PRICE_SOURCE,available:true,decision_ts:decision,history_kind:developmentOnly?"DEVELOPMENT_ONLY":"FROZEN_FORWARD_REPLAY",down_probability_estimate:p,forecast,watch,strong,naive,strict_available:strictAvailable,strict:strictAvailable?dir(strictReading.bias):null,reversal_hypothesis:!!watch&&!!naive&&watch!==naive,executable:false};
}
export function scoreIndependentPrice(reading,settlement){if(!dir(settlement))throw Error("Official UP/DOWN settlement required");return {...reading,settlement,forecast_correct:reading.forecast?reading.forecast===settlement:null,watch_correct:reading.watch?reading.watch===settlement:null,strong_correct:reading.strong?reading.strong===settlement:null,naive_correct:reading.naive?reading.naive===settlement:null,strict_correct:reading.strict?reading.strict===settlement:null};}
export function summarizeIndependentPrice(records){
 const total=records.length,valid=records.filter(r=>r.available),strictValid=valid.filter(r=>r.strict_available),strictNeutral=strictValid.filter(r=>!dir(r.strict));
 const stat=(a,key,den=a.length)=>{const c=a.filter(r=>dir(r[key])),wins=c.filter(r=>r[key]===r.settlement).length;return {calls:c.length,correct:wins,wrong:c.length-wins,accuracy:c.length?wins/c.length:null,coverage:den?c.length/den:null,by_direction:Object.fromEntries(["UP","DOWN"].map(d=>{const s=c.filter(r=>r[key]===d),w=s.filter(r=>r[key]===r.settlement).length;return [d,{calls:s.length,correct:w,wrong:s.length-w,accuracy:s.length?w/s.length:null}];}))};};
 const pair=(a,k,l)=>{const p=a.filter(r=>dir(r[k])&&dir(r[l]));return {same_windows:p.length,[k]:stat(p,k),[l]:stat(p,l)};};
 const reversals=valid.filter(r=>r.reversal_hypothesis);
 const predicted=valid.filter(r=>Number.isFinite(r.down_probability_estimate)),n=predicted.length;
 const bins=Array.from({length:10},(_,i)=>predicted.filter(r=>Math.floor(Math.min(.99999,r.down_probability_estimate)*10)===i));
 return {total,available:valid.length,unavailable:total-valid.length,full:stat(valid,"forecast",total),watch_52:stat(valid,"watch",total),strong_60:stat(valid,"strong",total),naive:stat(valid,"naive",total),strict:stat(strictValid,"strict",total),strict_unavailable:total-strictValid.length,strict_abstain:strictNeutral.length,paired_watch_naive:pair(valid,"watch","naive"),paired_watch_strict:pair(strictValid,"watch","strict"),watch_when_strict_neutral:stat(strictNeutral,"watch"),reversal_vs_naive:{count:reversals.length,of_watch:valid.filter(r=>dir(r.watch)).length?reversals.length/valid.filter(r=>dir(r.watch)).length:null,watch:stat(reversals,"watch"),naive:stat(reversals,"naive")},calibration:{n,brier:n?mean(predicted.map(r=>(r.down_probability_estimate-Number(r.settlement==="DOWN"))**2)):null,log_loss:n?mean(predicted.map(r=>{const y=Number(r.settlement==="DOWN"),p=clamp(r.down_probability_estimate);return -y*Math.log(p)-(1-y)*Math.log(1-p);})):null,ece:n?bins.reduce((s,b)=>s+(b.length?b.length/n*Math.abs(mean(b.map(r=>r.down_probability_estimate))-mean(b.map(r=>Number(r.settlement==="DOWN")))):0),0):null}};
}
