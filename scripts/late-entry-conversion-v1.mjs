// Frozen historical candidate, prospective replay ONLY. Never an executable signal.
export const LATE_ENTRY_ID="LATE_5M_ENTRY_CONVERSION_V1", LATE_ENTRY_OPEN_LOCK=Date.parse("2026-12-26T00:00:00Z")/1000;
const MU=[-1.3496112529269124,-0.004410485667401355,0.03308813362017491,-0.4258126477722187],SD=[2.0029615366542264,0.9629201168858011,1.0015084428340908,1.122718825724865],W=[0.6939662858306467,0.04492317328795179,0.5683938132820445,-0.11694570982899545],B=0.17298187026180464;
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length,sd=a=>Math.sqrt(mean(a.map(v=>(v-mean(a))**2))),clip=x=>Math.max(-8,Math.min(8,x)),finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const fee=x=>Math.ceil((.07*x*(1-x)-1e-10)*100)/100;
export function evaluateLateEntry({market,candles=[],quoteCandles=[],source}={}){
 const base={model:LATE_ENTRY_ID,mode:"REPLAY_ONLY",executable:false},fail=reason=>({...base,available:false,reason});
 if(source!=="Binance.US BTCUSDT")return fail("SOURCE_MISMATCH");
 if(!market||!/^KXBTC15M-[A-Z0-9-]+$/.test(market.ticker||"")||!Number.isInteger(market.open_ts)||market.close_ts-market.open_ts!==900||market.open_ts<LATE_ENTRY_OPEN_LOCK||!finite(market.strike)||+market.strike<=0)return fail("INVALID_OR_PRELOCK_MARKET");
 const decision=market.close_ts-300,t=decision*1000,w=candles.filter(c=>c?.time>=t-35*60000&&c.time<t).sort((a,b)=>a.time-b.time);
 if(w.length!==35||w.some((c,i)=>c.time!==t-(35-i)*60000||![c.open,c.high,c.low,c.close].every(Number.isFinite)||!(c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close))))return fail("MISSING_EXACT_COMPLETED_CANDLES");
 const q=quoteCandles.filter(x=>x?.end_period_ts===decision);
 if(q.length!==1||!finite(q[0].yes_bid?.close_dollars)||!finite(q[0].yes_ask?.close_dollars))return fail("MISSING_EXACT_QUOTE");
 const bid=+q[0].yes_bid.close_dollars,ask=+q[0].yes_ask.close_dollars;
 if(!(0<bid&&bid<ask&&ask<1))return fail("INVALID_QUOTE");
 const d=w.slice(1).map((c,i)=>c.close-w[i].close),s=sd(d.slice(-20)),s5=sd(d.slice(-5));
 if(!(s>0))return fail("INVALID_VOLATILITY");
 const last=w.at(-1).close,f=[(+market.strike-last)/(s*Math.sqrt(5)),(w.at(-2).close-last)/s,(w.at(-6).close-last)/(s*Math.sqrt(5)),Math.log(Math.max(s5/s,1e-6))].map(clip);
 const z=B+f.reduce((a,x,i)=>a+(x-MU[i])/SD[i]*W[i],0),p=1/(1+Math.exp(-z)),side=p>=.5?"DOWN":"UP",confidence=Math.max(p,1-p),entryAsk=side==="DOWN"?1-bid:ask,cost=entryAsk+fee(entryAsk);
 const candidate=confidence>=.8&&ask-bid<=.12+1e-9&&cost<1?{side,confidence,ask:entryAsk,estimated_fee:fee(entryAsk),estimated_cost:cost}:null;
 return {...base,available:true,decision_ts:decision,estimate_down:p,forecast:side,confidence,midpoint_down:1-(bid+ask)/2,all_high:candidate,cost_cap_80:candidate&&cost<=.8+1e-9?candidate:null};
}
export function scoreLateEntry(row,settlement){
 if(!["UP","DOWN"].includes(settlement))throw Error("Official binary settlement required");
 const score=r=>r?{...r,correct:r.side===settlement,midpoint_correct:(row.midpoint_down>=.5?"DOWN":"UP")===settlement,net:(r.side===settlement?1:0)-r.estimated_cost}:null;
 return {...row,settlement,forecast_correct:row.available?row.forecast===settlement:null,all_high:score(row.all_high),cost_cap_80:score(row.cost_cap_80)};
}
export function summarizeLateEntry(rows){
 const byTicker=new Map;for(const r of rows)if(!byTicker.has(r.ticker))byTicker.set(r.ticker,r); const unique=[...byTicker.values()].sort((a,b)=>a.close_ts-b.close_ts),available=unique.filter(r=>r.available),stats=rs=>{const n=rs.length,wins=rs.filter(r=>r.correct).length,cost=rs.reduce((a,r)=>a+r.estimated_cost,0),net=rs.reduce((a,r)=>a+r.net,0);return {n,wins,accuracy:n?wins/n:null,midpoint_wins:rs.filter(r=>r.midpoint_correct).length,cost,net,roi:cost?net/cost:null,coverage:unique.length?n/unique.length:null};};
 const policies=Object.fromEntries(["all_high","cost_cap_80"].map(k=>{const r=available.flatMap(x=>x[k]?[x[k]]:[]);return[k,{all:stats(r),UP:stats(r.filter(x=>x.side==="UP")),DOWN:stats(r.filter(x=>x.side==="DOWN"))}];}));
 return {unique:unique.length,available:available.length,missing:unique.length-available.length,policies};
}
