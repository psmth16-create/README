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
 const forecastProbability=Math.max(downProbability,1-downProbability),reason=direction==="WAIT"?"Exploratory "+forecast+" settlement forecast did not qualify a research entry.": "Exploratory source-matched "+direction+" paper research qualified; no live BUY authorized.";
 return {model:US_RESEARCH_ID,source:US_RESEARCH_SOURCE,mode:"SHADOW_ONLY",status:direction==="WAIT"?"EXPLORATORY_WAIT":"EXPLORATORY_CANDIDATE",exploratory:true,available:true,eligible:direction!=="WAIT",direction,forecast,reason,probability_estimate:forecastProbability,decision_ts:d,down_probability:downProbability,spread,down,up};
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

/** Optional source-specific live diagnostics; no production entry authorization. */
export function createUsLiveShadowReader({now=()=>Date.now(),fetchJson=async url=>{
 const r=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(5000),cache:"no-store"});
 if(!r.ok)throw Error("Public source unavailable.");
 return r.json();
}}={}){
 let key=null,completed=null,inFlight=null,retryAt=0;
 return async function read(market){
  const t=now(),d=market?.close_ts-720;
  if(!market||!/^KXBTC15M-[A-Z0-9-]+$/.test(market.ticker||"")||!Number.isInteger(d)||market.close_ts-market.open_ts!==900||!finite(market.strike)||Number(market.strike)<=0)return fail("Verified current contract and strike required.");
  if(t<d*1000)return {...fail("Research decision window has not opened yet."),status:"WAIT_FOR_WINDOW"};
  if(t>=market.close_ts*1000)return {...fail("Research decision window expired."),status:"EXPIRED"};
  const nextKey=market.ticker+"|"+d;
  if(key!==nextKey){key=nextKey;completed=null;inFlight=null;retryAt=0;}
  if(completed)return completed;
  if(inFlight)return inFlight;
  if(t<retryAt)return {...fail("Waiting for exact-window source retry."),status:"COLLECTING"};
  retryAt=t+10000;
  const pending=(async()=>{
   try{
    const k=new URL("https://api.binance.us/api/v3/klines");
    for(const [name,value] of Object.entries({symbol:"BTCUSDT",interval:"1m",startTime:(d-360*60)*1000,endTime:d*1000-1,limit:360}))k.searchParams.set(name,value);
    const q=new URL("https://external-api.kalshi.com/trade-api/v2/series/KXBTC15M/markets/"+encodeURIComponent(market.ticker)+"/candlesticks");
    for(const [name,value] of Object.entries({start_ts:d-60,end_ts:d,period_interval:1}))q.searchParams.set(name,value);
    const [raw,quoteData]=await Promise.all([fetchJson(k),fetchJson(q)]);
    const candles=Array.isArray(raw)?raw.map(x=>({time:+x[0],open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5]})):[];
    const result=evaluateUsLiveShadow({market,candles,quoteCandles:quoteData?.candlesticks||[],source:US_RESEARCH_SOURCE,now:now()});
    if(key===nextKey&&result.available)completed=result;
    return result;
   }catch{if(key===nextKey)retryAt=now()+30000;return {...fail("Binance.US or Kalshi research source unavailable; no alternative source substituted."),status:"COLLECTING",source_error:"Permitted research source unavailable"};}
   finally{if(key===nextKey){inFlight=null;retryAt=Math.max(retryAt,now()+10000);}}
  })();
  inFlight=pending;return pending;
 };
}
