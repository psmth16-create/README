// Frozen Binance.US-specific paper research model; never authorizes primary BUY.
import parameters from "./us-research-parameters.json" with {type:"json"};
export const US_RESEARCH_SOURCE=parameters.source, US_RESEARCH_ID=parameters.id;
export const US_RESEARCH_CUTOFF=Date.parse(parameters.training.final_cutoff)/1000;
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
function quote(q){const b=q?.yes_bid?.close_dollars,a=q?.yes_ask?.close_dollars;if(!finite(b)||!finite(a))return null;const bid=Number(b),ask=Number(a);return 0<bid&&bid<ask&&ask<1?{bid,ask,mid:(bid+ask)/2}:null}
function validCandle(c,t){return c.time===t&&["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.low>0&&c.volume>=0}
function fail(reason){return {model:US_RESEARCH_ID,source:US_RESEARCH_SOURCE,mode:"SHADOW_ONLY",status:"UNAVAILABLE",exploratory:true,available:false,eligible:false,direction:"WAIT",forecast:"WAIT",reason}}
export function evaluateUsResearch({market,candles=[],quoteCandles=[],source}={}){
 if(source!==US_RESEARCH_SOURCE)return fail("Exact Binance.US source is required; no substitute.");
 if(!market||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||Number(market.strike)<=0)return fail("A verified 15-minute contract and strike are required.");
 const d=market.close_ts-720,cur=quote(quoteCandles.find(q=>q.end_period_ts===d)),prev=quote(quoteCandles.find(q=>q.end_period_ts===d-60));
 if(!cur||!prev)return fail("Exact completed Kalshi quote minutes missing.");
 const w=candles.filter(c=>c.time>=d*1000-35*60000&&c.time<d*1000).sort((a,b)=>a.time-b.time);
 if(w.length!==35||w.some((c,i)=>!validCandle(c,d*1000-(35-i)*60000)))return fail("Exact completed Binance.US candles missing or invalid.");
 const closes=w.map(c=>c.close),vols=w.map(c=>c.volume),last=w.at(-1);
 const atr=mean(w.slice(-15).map((c,i)=>Math.max(c.high-c.low,Math.abs(c.high-closes[19+i]),Math.abs(c.low-closes[19+i]))));if(!(atr>0))return fail("Recent volatility unavailable.");
 const differences=closes.slice(-20).slice(1).map((x,i)=>x-closes.slice(-20)[i]),sd=Math.sqrt(mean(differences.map(x=>(x-mean(differences))**2))),p=1-cur.mid,rel=n=>(last.close-closes.at(-n-1))/atr;
 const features=[Math.log(p/(1-p)),(Number(market.strike)-last.close)/atr,(w.at(-3).open-last.close)/atr,-rel(1),-rel(3),-rel(5),-rel(15),cur.mid-prev.mid,sd/atr,(last.high-last.close)/Math.max(last.high-last.low,1e-9),last.volume/Math.max(mean(vols.slice(-21,-1)),1e-9),cur.ask-cur.bid];
 const model=parameters.model,z=model.intercept+features.reduce((sum,v,i)=>sum+Math.max(-8,Math.min(8,(v-model.mean[i])/model.scale[i]))*model.coefficients[i],0);
 const downProbability=1/(1+Math.exp(-z)),spread=cur.ask-cur.bid;
 function side(name,probability,ask){const fee=Math.ceil((.07*ask*(1-ask)-1e-10)*100)/100,cost=ask+fee,edge=probability-cost,threshold=parameters.thresholds[name],eligible=spread<=parameters.thresholds.max_spread+1e-9&&cost<1&&probability>=threshold.probability&&edge>=threshold.edge;
  return {eligible,probability_estimate:probability,ask,fee,unit_cost:cost,edge_estimate:edge,reason:eligible?"Exploratory shadow eligibility thresholds passed.":spread>parameters.thresholds.max_spread+1e-9?"Spread too wide.":cost>=1?"No positive maximum payout.":probability<threshold.probability?"Estimated probability below validation-selected threshold.":"Estimated edge below validation-selected threshold."};
 }
 const down=side("DOWN",downProbability,1-cur.bid),up=side("UP",1-downProbability,cur.ask);
 const direction=down.eligible?"DOWN":up.eligible?"UP":"WAIT",forecast=downProbability>=.5?"DOWN":"UP";
 return {model:US_RESEARCH_ID,source:US_RESEARCH_SOURCE,mode:"SHADOW_ONLY",status:direction==="WAIT"?"EXPLORATORY_WAIT":"EXPLORATORY_CANDIDATE",exploratory:true,available:true,eligible:direction!=="WAIT",direction,forecast,decision_ts:d,down_probability:downProbability,spread,down,up};
}
export function scoreUsResearch(reading,settlement){
 if(!["UP","DOWN"].includes(settlement))throw Error("Official settlement required");
 const side=reading.direction==="UP"?reading.up:reading.direction==="DOWN"?reading.down:null;
 const correct=reading.available?reading.forecast===settlement:null,entryCorrect=reading.available&&reading.eligible?reading.direction===settlement:null;
 const net=entryCorrect===null?null:Number(((entryCorrect?1:0)-side.unit_cost).toFixed(4));
 return {...reading,settlement,correct,entry_correct:entryCorrect,net};
}
export function evaluateUsLiveShadow({market,candles=[],quoteCandles=[],source,now=Date.now()}={}){
 const d=market?.close_ts-720;
 if(!Number.isInteger(d)||now<d*1000)return {...fail("Research decision window has not opened yet."),status:"WAIT_FOR_WINDOW"};
 if(now>=market.close_ts*1000)return {...fail("Research decision window expired."),status:"EXPIRED"};
 const history=candles.filter(c=>c.time>=d*1000-360*60000&&c.time<d*1000).sort((a,b)=>a.time-b.time);
 if(history.length!==360||history.some((c,i)=>!validCandle(c,d*1000-(360-i)*60000)))return {...fail("Exact 360-minute source history not complete."),status:"COLLECTING"};
 return evaluateUsResearch({market,candles:history,quoteCandles,source});
}
