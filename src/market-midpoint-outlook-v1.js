// Independent prospective market-price comparator only; no strategy/entry use.
export const MIDPOINT_ID="MARKET_MIDPOINT_OUTLOOK_V1";
export const MIDPOINT_DECISION_CUTOFF=Date.parse("2026-12-25T21:15:00Z")/1000;
const dir=x=>["UP","DOWN"].includes(x)?x:null;
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const fail=reason=>({model:MIDPOINT_ID,available:false,direction:null,watch:null,strong:null,executable:false,net:null,reason});
export function evaluateMarketMidpoint({market,quoteCandles=[],strictReading}={}){
 if(!market||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900)return fail("Verified 15-minute contract required.");
 const t=market.close_ts-720;if(t<MIDPOINT_DECISION_CUTOFF)return fail("Before frozen midpoint benchmark decision cutoff.");
 const exact=quoteCandles.filter(q=>q.end_period_ts===t);
 if(!exact.length)return fail("Exact completed quote missing.");
 const quotes=exact.map(q=>[q.yes_bid?.close_dollars,q.yes_ask?.close_dollars]);
 if(quotes.some(([b,a])=>!finite(b)||!finite(a)||!(0<+b&&+b<+a&&+a<1)))return fail("Invalid exact two-sided quote.");
 const [bid,ask]=quotes[0].map(Number);if(quotes.some(([b,a])=>+b!==bid||+a!==ask))return fail("Conflicting duplicate exact quote.");
 const qUp=(bid+ask)/2,direction=qUp>.5?"UP":qUp<.5?"DOWN":null,confidence=Math.max(qUp,1-qUp);
 const strictAvailable=strictReading?.available===true&&strictReading.decision_ts===t;
 return {model:MIDPOINT_ID,available:true,decision_ts:t,q_up:qUp,q_down:1-qUp,direction,watch:confidence>=.52?direction:null,strong:confidence>=.60?direction:null,
  strict_available:strictAvailable,strict:strictAvailable?dir(strictReading.strict):null,executable:false,net:null};
}
export function scoreMarketMidpoint(reading,settlement){
 if(!dir(settlement))throw Error("Official UP/DOWN settlement required.");
 const compare=k=>dir(reading[k])?reading[k]===settlement:null;
 return {...reading,settlement,correct:compare("direction"),watch_correct:compare("watch"),strong_correct:compare("strong"),strict_correct:reading.strict_available?compare("strict"):null};
}
function stats(records,key,total){
 const calls=records.filter(r=>dir(r[key])),correct=calls.filter(r=>r[key]===r.settlement).length;
 return {calls:calls.length,correct,wrong:calls.length-correct,accuracy:calls.length?correct/calls.length:null,coverage:total?calls.length/total:null,by_direction:Object.fromEntries(["UP","DOWN"].map(side=>{const rows=calls.filter(r=>r[key]===side),wins=rows.filter(r=>r.settlement===side).length;return [side,{calls:rows.length,correct:wins,wrong:rows.length-wins,accuracy:rows.length?wins/rows.length:null}]}))};
}
function calibration(records){
 if(!records.length)return {n:0,brier:null,log_loss:null,ece:null,bins:[]};
 let brier=0,loss=0;const bins=Array.from({length:10},(_,i)=>({bin:i,n:0,probability_sum:0,actual_sum:0}));
 for(const r of records){const p=r.q_up,y=r.settlement==="UP"?1:0; brier+=(p-y)**2;loss-=y*Math.log(p)+(1-y)*Math.log(1-p);const bin=bins[Math.min(9,Math.floor(10*p))];bin.n++;bin.probability_sum+=p;bin.actual_sum+=y;}
 const display=bins.filter(b=>b.n).map(b=>({bin:b.bin,n:b.n,mean_probability:b.probability_sum/b.n,actual_up_rate:b.actual_sum/b.n}));
 return {n:records.length,brier:brier/records.length,log_loss:loss/records.length,ece:display.reduce((sum,b)=>sum+b.n/records.length*Math.abs(b.mean_probability-b.actual_up_rate),0),bins:display};
}
export function summarizeMarketMidpoint(records){
 const valid=records.filter(r=>r.available),paired=valid.filter(r=>r.strict_available),strictCalled=paired.filter(r=>dir(r.strict));
 return {total:records.length,available:valid.length,missing:records.length-valid.length,full:stats(valid,"direction",records.length),watch52:stats(valid,"watch",records.length),strong60:stats(valid,"strong",records.length),calibration:calibration(valid),
  paired:{n:paired.length,strict_unavailable:valid.length-paired.length,strict_abstained:paired.length-strictCalled.length,market_midpoint:stats(paired,"direction",paired.length),strict:stats(paired,"strict",paired.length),same_strict_called_windows:{n:strictCalled.length,market_midpoint:stats(strictCalled,"direction",strictCalled.length),strict:stats(strictCalled,"strict",strictCalled.length)}},net:null};
}
