// Corrected observational diagnostics only. These conditions are deliberately not used
// in the active forecast, entry, sizing, scoring or paper-accounting functions.
const rsi14=xs=>{if(xs.length!==15)return null;let g=0,l=0;for(let i=1;i<xs.length;i++){const d=xs[i]-xs[i-1];if(d>0)g+=d;else l-=d;}return l===0?100:100-100/(1+(g/14)/(l/14));};
export function pivotDivergence(cs,period=24){
 if(!Number.isInteger(period)||period<2||cs.length<period)return {bullish:false,bearish:false};
 const from=cs.length-period,split=cs.length-Math.floor(period/2),to=cs.length;
 const pivot=(start,end,key,lower)=>{let idx=start;for(let i=start+1;i<end;i++)if(lower?cs[i][key]<cs[idx][key]:cs[i][key]>cs[idx][key])idx=i;return idx;};
 const at=i=>i>=14?rsi14(cs.slice(i-14,i+1).map(c=>c.close)):null;
 const aLow=pivot(from,split,"low",true),bLow=pivot(split,to,"low",true),aHigh=pivot(from,split,"high",false),bHigh=pivot(split,to,"high",false);
 const al=at(aLow),bl=at(bLow),ah=at(aHigh),bh=at(bHigh);
 return {bullish:cs[bLow].low<cs[aLow].low&&al!==null&&bl!==null&&bl>al+3,bearish:cs[bHigh].high>cs[aHigh].high&&ah!==null&&bh!==null&&bh<ah-3};
}
export function retestConfirmation(cs){
 if(cs.length<12)return {upRetest:false,downRetest:false};
 const prev=cs.at(-2),last=cs.at(-1),range=cs.slice(-12,-2),high=Math.max(...range.map(c=>c.high)),low=Math.min(...range.map(c=>c.low));
 return {upRetest:prev.close>high&&last.low<=high&&last.close>high,downRetest:prev.close<low&&last.high>=low&&last.close<low};
}
export function correctedStructureDiagnostics(cs,now){
 const base={mode:"OBSERVATIONAL_RESEARCH_ONLY",executable:false,legacy_status:"UNREACHABLE_LEGACY_CONDITIONS_NOT_ACTIVE_EVIDENCE",decision_ts:null,available:false,pivot_divergence:null,retest:null};
 const fail=reason=>({...base,status:"UNAVAILABLE",reason});
 if(!Number.isFinite(now)||!Array.isArray(cs)||cs.length<38)return fail("INSUFFICIENT_COMPLETED_HISTORY");
 const w=cs.slice(-38),last=w.at(-1);
 if(w.some((c,i)=>![c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)||c.low<=0||c.low>Math.min(c.open,c.close)||c.high<Math.max(c.open,c.close)||(i>0&&c.time!==w[i-1].time+60000)||c.time+60000>now)||now-(last.time+60000)>150000)return fail("STALE_INVALID_OR_INCOMPLETE_CANDLES");
 return {...base,status:"AVAILABLE",available:true,decision_ts:(last.time+60000)/1000,pivot_divergence:pivotDivergence(w),retest:retestConfirmation(w),reason:"Corrected conditions are observed independently; active primary logic remains unchanged because historical integration reduced simulated performance."};
}
