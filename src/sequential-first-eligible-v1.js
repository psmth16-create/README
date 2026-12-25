// Rejected development hypothesis frozen solely for prospective paper diagnostics.
// No network, production engine, dashboard, or actual trade; no new provider calls.
import parameters from "./sequential-first-eligible-v1-parameters.json" with {type:"json"};
export const SEQUENTIAL_ID=parameters.id, SEQUENTIAL_OPEN_LOCK=Date.parse(parameters.lockedOpenStart)/1000;
export const SEQUENTIAL_SOURCE=parameters.source, SEQUENTIAL_HORIZONS=[13,12,11];
const sides=["UP","DOWN"],mean=x=>x.reduce((s,y)=>s+y,0)/x.length,fee=x=>Math.ceil((.07*x*(1-x)-1e-10)*100)/100;
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const validCandle=(c,t)=>c?.time===t&&["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0;
export function sequentialPriceFeatures(w,strike,h){
 if(!SEQUENTIAL_HORIZONS.includes(h)||!Array.isArray(w)||w.length!==35||!Number.isFinite(strike)||strike<=0)return null;
 const closes=w.map(c=>c.close),vols=w.map(c=>c.volume),last=w.at(-1),atr=mean(w.slice(-15).map((c,i)=>Math.max(c.high-c.low,Math.abs(c.high-closes[19+i]),Math.abs(c.low-closes[19+i]))));
 if(!(atr>0))return null;
 const diffs=closes.slice(-20).slice(1).map((x,i)=>x-closes.slice(-20)[i]),sd=Math.sqrt(mean(diffs.map(x=>(x-mean(diffs))**2))),rel=n=>(last.close-closes.at(-n-1))/atr,priorRange=mean(w.slice(-30,-15).map(c=>c.high-c.low)),volRegime=atr/last.close*10000,range=Math.max(last.high-last.low,1e-9),wick=((last.close-last.low)-(last.high-last.close))/range;
 return [(strike-last.close)/atr,(w.at(-(15-h)).open-last.close)/atr,-rel(1),-rel(3),-rel(5),-rel(15),sd/atr,(last.high-last.close)/range,last.volume/Math.max(mean(vols.slice(-21,-1)),1e-9),Math.log(Math.max(1e-8,volRegime)),Math.log(Math.max(1e-8,atr/Math.max(priorRange,1e-8))),wick,rel(1)-rel(5)/5,rel(3)-rel(15)/5,Math.sign(rel(1))*Math.sign(rel(5)),Math.abs(last.close-strike)/atr];
}
function exactQuote(quoteCandles,t){
 const rows=quoteCandles.filter(q=>q?.end_period_ts===t);if(rows.length!==1)return null;
 const rawB=rows[0]?.yes_bid?.close_dollars,rawA=rows[0]?.yes_ask?.close_dollars;
 if(!finite(rawB)||!finite(rawA))return null;
 const bid=Number(rawB),ask=Number(rawA);return 0<bid&&bid<ask&&ask<1?{bid,ask,spread:ask-bid}:null;
}
function evaluateHorizon(market,candles,quoteCandles,h){
 const decision=market.close_ts-h*60,t=decision*1000,base={h,decision_ts:decision};
 const w=candles.filter(c=>c&&c.time>=t-35*60000&&c.time<t).sort((a,b)=>a.time-b.time);
 if(w.length!==35||w.some((c,i)=>!validCandle(c,t-(35-i)*60000)))return {...base,available:false,reason:"EXACT_COMPLETED_CANDLES_MISSING"};
 const q=exactQuote(quoteCandles,decision);if(!q)return {...base,available:false,reason:"EXACT_TWO_SIDED_QUOTE_MISSING"};
 const f=sequentialPriceFeatures(w,Number(market.strike),h);
 if(!f||f.some(x=>!Number.isFinite(x)))return {...base,available:false,reason:"PRICE_FEATURES_INVALID"};
 const model=parameters.models[String(h)],z=model.b+f.reduce((sum,v,i)=>sum+Math.max(-8,Math.min(8,(v-model.m[i])/model.s[i]))*model.w[i],0),p=1/(1+Math.exp(-Math.max(-40,Math.min(40,z))));
 let candidate=null;
 for(const side of sides){const ps=side==="DOWN"?p:1-p,ask=side==="DOWN"?1-q.bid:q.ask,f=fee(ask),cost=ask+f,edge=ps-cost;if(ps>=parameters.threshold.p&&edge>=parameters.threshold.edge&&q.spread<=parameters.threshold.spread+1e-9&&cost<1){candidate={h,decision_ts:decision,side,estimated_probability:ps,ask,estimated_fee:f,estimated_cost:cost,estimated_edge:edge};break;}}
 return {...base,available:true,estimate_down:p,reason:candidate?"RESEARCH_THRESHOLD_MET":"NO_QUALIFYING_EDGE",candidate};
}
export function chooseFirstEligible(horizons){
 // A missing earlier observation is not WAIT. Use a paired complete cohort
 // rather than selecting a later entry with hindsight or silently excluding gaps.
 if(!SEQUENTIAL_HORIZONS.every(h=>horizons?.[h]?.available===true))return null;
 for(const h of SEQUENTIAL_HORIZONS){const c=horizons[h].candidate;if(c)return c;}
 return null;
}
export function evaluateSequential({market,candles=[],quoteCandles=[],source,developmentOnly=false}={}){
 const fail=reason=>({model:SEQUENTIAL_ID,mode:"SEQUENTIAL_ENTRY_RESEARCH_ONLY",executable:false,available:false,complete:false,reason,horizons:{},sequential:null,fixed12:null});
 if(source!==SEQUENTIAL_SOURCE)return fail("EXACT_SOURCE_REQUIRED");
 if(!market||!/^KXBTC15M-[A-Z0-9-]+$/.test(market.ticker||"")||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||Number(market.strike)<=0)return fail("VERIFIED_CONTRACT_AND_STRIKE_REQUIRED");
 if(!developmentOnly&&market.open_ts<SEQUENTIAL_OPEN_LOCK)return fail("BEFORE_PROSPECTIVE_LOCK");
 if(!Array.isArray(candles)||!Array.isArray(quoteCandles))return fail("INPUTS_MISSING");
 const horizons=Object.fromEntries(SEQUENTIAL_HORIZONS.map(h=>[h,evaluateHorizon(market,candles,quoteCandles,h)])),complete=SEQUENTIAL_HORIZONS.every(h=>horizons[h].available);
 return {model:SEQUENTIAL_ID,mode:"SEQUENTIAL_ENTRY_RESEARCH_ONLY",executable:false,source:SEQUENTIAL_SOURCE,available:complete,complete,reason:complete?"COMPLETE_PAIRED_OBSERVATIONS":"INCOMPLETE_PAIRED_OBSERVATIONS",history_kind:developmentOnly?"DEVELOPMENT_ONLY":"FROZEN_FORWARD_REPLAY",horizons,sequential:complete?chooseFirstEligible(horizons):null,fixed12:complete?horizons[12].candidate:null};
}
export function scoreSequential(reading,settlement){
 if(!sides.includes(settlement))throw Error("Official UP/DOWN settlement required");
 const score=c=>c?{...c,correct:c.side===settlement,payout:c.side===settlement?1:0,hypothetical_net:(c.side===settlement?1:0)-c.estimated_cost}:null;
 return {...reading,settlement,sequential:score(reading.sequential),fixed12:score(reading.fixed12)};
}
export function summarizeSequential(records){
 // Deduplicate within a report conservatively. Cross-run aggregation must do
 // the same using first chronological recorded ticker/model, retaining gaps.
 const unique=new Map;for(const r of records){const key=r.ticker;if(typeof key==="string"&&key&&!unique.has(key))unique.set(key,r);}
 const a=[...unique.values()],complete=a.filter(r=>r.complete===true).sort((x,y)=>x.close_ts-y.close_ts),total=a.length;
 const stats=(x,den)=>{const n=x.length,sum=k=>x.reduce((s,r)=>s+r[k],0),wins=x.filter(r=>r.correct===true).length,ask=sum("ask"),estimatedFees=sum("estimated_fee"),net=sum("hypothetical_net");return {entries:n,wins,losses:n-wins,accuracy:n?wins/n:null,coverage_observed:den?n/den:null,ask_cost:ask,estimated_fees:estimatedFees,net_before_fees:sum("payout")-ask,hypothetical_net:net};};
 function policy(rows,key,den=total){const x=rows.flatMap(r=>r[key]?[r[key]]:[]);const bySide=Object.fromEntries(sides.map(d=>[d,stats(x.filter(r=>r.side===d),den)]));return {...stats(x,den),paired_complete_coverage:rows.length?x.length/rows.length:null,by_direction:bySide,by_horizon:Object.fromEntries(SEQUENTIAL_HORIZONS.map(h=>[h,stats(x.filter(r=>r.h===h),den)])),interim_minimum_30_each_side:sides.every(d=>bySide[d].entries>=parameters.interimMinEachSide)};}
 const mid=Math.floor(complete.length/2),seq=policy(complete,"sequential"),fixed=policy(complete,"fixed12"),both=complete.filter(r=>r.sequential&&r.fixed12),extra=complete.filter(r=>r.sequential&&!r.fixed12),fixedOnly=complete.filter(r=>r.fixed12&&!r.sequential),net=(rows,key)=>rows.reduce((s,r)=>s+(r[key]?.hypothetical_net||0),0);
 return {observed_unique_contracts:total,duplicate_records:records.length-total,complete_paired:complete.length,incomplete:total-complete.length,missing_by_horizon:Object.fromEntries(SEQUENTIAL_HORIZONS.map(h=>[h,a.filter(r=>!r.horizons?.[h]?.available).length])),capture_coverage:total?complete.length/total:null,sequential:seq,fixed12:fixed,interim_comparison_ready:seq.interim_minimum_30_each_side&&fixed.interim_minimum_30_each_side,chronological_halves:[{sequential:policy(complete.slice(0,mid),"sequential",mid),fixed12:policy(complete.slice(0,mid),"fixed12",mid)},{sequential:policy(complete.slice(mid),"sequential",complete.length-mid),fixed12:policy(complete.slice(mid),"fixed12",complete.length-mid)}],paired:{shared:both.length,changed_side:both.filter(r=>r.sequential.side!==r.fixed12.side).length,changed_timing:both.filter(r=>r.sequential.h!==12).length,shared_sequential_net:net(both,"sequential"),shared_fixed12_net:net(both,"fixed12"),incremental_entries:extra.length,incremental_net:net(extra,"sequential"),fixed_only:fixedOnly.length,fixed_only_net:net(fixedOnly,"fixed12")}};
}
