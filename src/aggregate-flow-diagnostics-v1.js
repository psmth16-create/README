// Prospective descriptive aggregate execution-flow audit; not a signal, predictor or entry engine.
import {evaluatePaperEntry} from "./trade-decision.js";
export const FLOW_ID="BINANCE_US_AGGREGATE_FLOW_DIAGNOSTICS_V1";
export const FLOW_SOURCE="Binance.US BTCUSDT";
export const FLOW_OPEN_LOCK=Date.parse("2026-12-25T21:45:00Z")/1000;
export const FLOW_RULES=["FLOW_65","ACTIVE_FLOW_65","FLOW_DISPLACEMENT","PERSISTENT_FLOW_DISPLACEMENT","LARGE_MEAN_TICKET_PROXY","FLOW_MARKET_STRIKE_AGREEMENT"];
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const direction=x=>x==="UP"||x==="DOWN";
const fail=reason=>({model:FLOW_ID,available:false,reason,executable:false});
function valid(raw,t){
 if(!Array.isArray(raw)||raw.length<11||![0,1,2,3,4,5,6,7,8,9,10].every(i=>finite(raw[i])))return false;
 const [time,o,h,l,c,b,end,q,n,buyBase,buyQuote]=raw.map(Number);
 return time===t&&end===t+59999&&l>0&&l<=Math.min(o,c)&&h>=Math.max(o,c)&&b>=0&&q>=0&&Number.isInteger(n)&&n>=0&&buyBase>=0&&buyBase<=b+1e-8&&buyQuote>=0&&buyQuote<=q+1e-5;
}
function quoteAt(quotes,t){
 const exact=quotes.filter(q=>q.end_period_ts===t);
 if(!exact.length)return null;
 const v=exact.map(q=>[q.yes_bid?.close_dollars,q.yes_ask?.close_dollars]);
 if(v.some(([b,a])=>!finite(b)||!finite(a)||!(0<+b&&+b<+a&&+a<1)))return null;
 const [b,a]=v[0].map(Number);
 if(v.some(([bb,aa])=>+bb!==b||+aa!==a))return null;
 return {bid:b,ask:a,mid:(b+a)/2};
}
export function evaluateFlow({market,rawKlines=[],quoteCandles=[],source}={}){
 if(source!==FLOW_SOURCE)return fail("Exact Binance.US source required.");
 if(!market?.ticker||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900)return fail("Verified 15-minute contract required.");
 if(market.open_ts<FLOW_OPEN_LOCK)return fail("Before frozen prospective open cutoff.");
 const t=market.close_ts-720;
 const rows=rawKlines.filter(x=>Array.isArray(x)&&finite(x[0])&&+x[0]>=t*1000-21*60000&&+x[0]<t*1000).sort((a,b)=>+a[0]-+b[0]);
 if(rows.length!==21||rows.some((r,i)=>!valid(r,t*1000-(21-i)*60000)))return fail("Exact completed source rows missing, duplicated or invalid.");
 const cs=rows.map(x=>({o:+x[1],h:+x[2],l:+x[3],c:+x[4],q:+x[7],n:+x[8],buy:+x[10]})),cur=cs.at(-1),prior=cs.slice(0,-1),priorQ=prior.reduce((s,x)=>s+x.q,0),priorN=prior.reduce((s,x)=>s+x.n,0),recent=cs.slice(-3),Q=recent.reduce((s,x)=>s+x.q,0),buy=recent.reduce((s,x)=>s+x.buy,0);
 const share=cur.q>0?Math.min(1,cur.buy/cur.q):null,share3=Q>0?Math.min(1,buy/Q):null,volRatio=priorQ>0?20*cur.q/priorQ:null,avg=cur.n>0?cur.q/cur.n:null,avgRatio=avg!==null&&priorQ>0&&priorN>0?avg/(priorQ/priorN):null;
 const atr=prior.slice(-15).reduce((sum,b,i,a)=>sum+Math.max(b.h-b.l,i?Math.abs(b.h-a[i-1].c):0,i?Math.abs(b.l-a[i-1].c):0),0)/15;
 const disp=atr>0?(cur.c-prior.at(-1).c)/atr:null,loc=(cur.c-cur.l)/Math.max(cur.h-cur.l,1e-8),body=cur.c-cur.o;
 const q=quoteAt(quoteCandles,t),mid=q?.mid??null,midSide=mid===null?null:mid>.5?"UP":mid<.5?"DOWN":null;
 const flowSide=share===null?null:share>=.65?"UP":share<=.35?"DOWN":null;
 const rules=Object.fromEntries(FLOW_RULES.map(k=>[k,null]));
 let quoteEligible=null,unitCost=null;
 if(flowSide){const u=flowSide==="UP",s=u?1:-1,flow3=share3===null?null:u?share3:1-share3;
  const active=volRatio!==null&&volRatio>=1.5,structure=active&&disp!==null&&s*disp>=.5&&s*body>0&&(u?loc:1-loc)>=.65;
  const persistent=structure&&flow3!==null&&flow3>=.6,meanProxy=structure&&avgRatio!==null&&avgRatio>=2&&cur.n>=5;
  const mSide=mid===null?null:u?mid:1-mid,strike=finite(market.strike)&&+market.strike>0&&s*(cur.c-+market.strike)>0;
  const pass=[true,active,structure,persistent,meanProxy,persistent&&mSide!==null&&mSide>=.6&&strike];
  FLOW_RULES.forEach((k,i)=>{if(pass[i])rules[k]=flowSide;});
  if(q){const gate=evaluatePaperEntry({direction:flowSide,market:{ticker:market.ticker,yes_bid_dollars:q.bid,yes_ask_dollars:q.ask,no_bid_dollars:1-q.ask,no_ask_dollars:1-q.bid},secondsRemaining:720});quoteEligible=gate.eligible;unitCost=gate.eligible?gate.ask+gate.fee:null;}
 }
 const band=(x,a,b)=>x===null?null:x<a?"LOW":x<b?"MID":"HIGH";
 return {model:FLOW_ID,available:true,decision_ts:t,quote_volume:cur.q,trade_count:cur.n,taker_buy_quote_fraction:share,taker_buy_quote_fraction_3m:share3,mean_ticket_quote:avg,relative_quote_volume:volRatio,relative_mean_ticket:avgRatio,volume_band:band(volRatio,1,1.5),mean_ticket_band:band(avgRatio,1,2),flow_band:share===null?null:flowSide??"MIXED",displacement_atr:disp,close_location:loc,body_direction:body>0?"UP":body<0?"DOWN":null,midpoint_available:!!q,midpoint_direction:midSide,quote_eligible:quoteEligible,unit_cost:unitCost,rules,executable:false};
}
export function scoreFlow(reading,settlement){
 if(!direction(settlement))throw Error("Official UP/DOWN settlement required.");
 return {...reading,settlement};
}
export function summarizeFlow(records){
 const valid=records.filter(r=>r.available);
 function sums(key,side){
  const calls=valid.filter(r=>direction(r.rules?.[key])&&(side==="ALL"||r.rules[key]===side)),wins=calls.filter(r=>r.rules[key]===r.settlement).length;
  const paired=calls.filter(r=>direction(r.midpoint_direction)),midWins=paired.filter(r=>r.midpoint_direction===r.settlement).length,eligible=calls.filter(r=>r.quote_eligible&&Number.isFinite(r.unit_cost)),ew=eligible.filter(r=>r.rules[key]===r.settlement).length;
  return {calls:calls.length,correct:wins,wrong:calls.length-wins,accuracy:calls.length?wins/calls.length:null,coverage:records.length?calls.length/records.length:null,paired_midpoint_calls:paired.length,paired_midpoint_correct:midWins,paired_midpoint_accuracy:paired.length?midWins/paired.length:null,eligible:eligible.length,eligible_correct:ew,eligible_wrong:eligible.length-ew,estimated_net:eligible.length?Number((ew-eligible.reduce((a,r)=>a+r.unit_cost,0)).toFixed(4)):null};
 }
 const counts=key=>Object.fromEntries([...new Set(valid.map(r=>r[key]??"UNAVAILABLE"))].map(v=>[v,valid.filter(r=>(r[key]??"UNAVAILABLE")===v).length]));
 return {total:records.length,available:valid.length,unavailable:records.length-valid.length,quote_available:valid.filter(r=>r.midpoint_available).length,volume_bands:counts("volume_band"),mean_ticket_bands:counts("mean_ticket_band"),flow_bands:counts("flow_band"),rules:Object.fromEntries(FLOW_RULES.map(k=>[k,Object.fromEntries(["ALL","UP","DOWN"].map(side=>[side,sums(k,side)]))]))};
}
