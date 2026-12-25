// Frozen bearish research model. Shadow only; it cannot create or authorize a live entry.
import parameters from "./down-research-parameters.json" with {type:"json"};
const minute=60_000;
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const finite=n=>n!==null&&n!==undefined&&n!==""&&Number.isFinite(Number(n));
const quote=(q)=>{const b=q?.yes_bid?.close_dollars,a=q?.yes_ask?.close_dollars;if(!finite(b)||!finite(a))return null;const bid=Number(b),ask=Number(a);return 0<bid&&bid<ask&&ask<1?{bid,ask,mid:(bid+ask)/2}:null;};
const fail=(reason)=>({model:parameters.id,mode:"SHADOW_ONLY",eligible:false,available:false,direction:"WAIT",reason});
export function evaluateDownResearch({market,candles=[],quoteCandles=[]}={}){
 if(!market||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!Number.isFinite(Number(market.strike))||Number(market.strike)<=0)return fail("A verified 15-minute contract and strike are required.");
 const decision=market.close_ts-720;
 const cur=quote(quoteCandles.find(q=>q.end_period_ts===decision)),prev=quote(quoteCandles.find(q=>q.end_period_ts===decision-60));
 if(!cur||!prev)return fail("Exact completed Kalshi quote minutes are missing.");
 const window=candles.filter(c=>c.time>=decision*1000-35*minute&&c.time<decision*1000).sort((a,b)=>a.time-b.time);
 if(window.length!==35||window.some((c,i)=>c.time!==decision*1000-(35-i)*minute||!["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))||c.low>Math.min(c.open,c.close)||c.high<Math.max(c.open,c.close)||c.low<=0||c.volume<0))return fail("The exact 35 completed Binance minute candles are missing or invalid.");
 const highs=window.map(c=>c.high),lows=window.map(c=>c.low),closes=window.map(c=>c.close),vols=window.map(c=>c.volume),last=window.at(-1);
 const atr=mean(window.slice(-15).map((c,i)=>{const prev=closes[19+i];return Math.max(c.high-c.low,Math.abs(c.high-prev),Math.abs(c.low-prev));}));
 if(!(atr>0))return fail("Recent volatility is unavailable.");
 const differences=closes.slice(-20).slice(1).map((x,i)=>x-closes.slice(-20)[i]),sd=Math.sqrt(mean(differences.map(x=>(x-mean(differences))**2)));
 const pDown=1-cur.mid,spread=cur.ask-cur.bid,rel=n=>(last.close-closes.at(-n-1))/atr;
 const features=[Math.log(pDown/(1-pDown)),(Number(market.strike)-last.close)/atr,(window.at(-3).open-last.close)/atr,-rel(1),-rel(3),-rel(5),-rel(15),cur.mid-prev.mid,sd/atr,(last.high-last.close)/Math.max(last.high-last.low,1e-9),last.volume/Math.max(mean(vols.slice(-21,-1)),1e-9),spread];
 const model=parameters.model,z=model.intercept+features.reduce((sum,x,i)=>sum+(x-model.mean[i])/model.scale[i]*model.coefficients[i],0);
 const probability=1/(1+Math.exp(-z)),ask=1-cur.bid,fee=Math.ceil((.07*ask*(1-ask)-1e-10)*100)/100,unitCost=Number((ask+fee).toFixed(4)),edge=probability-unitCost;
 const eligible=spread<=.12+1e-9&&unitCost<1&&probability>=parameters.candidate.min_probability&&edge>=parameters.candidate.min_edge;
 return {model:parameters.id,mode:"SHADOW_ONLY",available:true,eligible,direction:eligible?"DOWN":"WAIT",decision_ts:decision,probability_estimate:probability,ask,fee,unit_cost:unitCost,edge_estimate:edge,spread,reason:eligible?"Frozen DOWN paper-research thresholds passed; hypothetical quote fill only.":spread>.12+1e-9?"Kalshi spread exceeded 12¢.":unitCost>=1?"No positive maximum payout.":probability<parameters.candidate.min_probability?"Estimated DOWN probability below 65%.":"Estimated advantage below 2¢ after fee."};
}
