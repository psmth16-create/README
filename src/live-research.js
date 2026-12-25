// Live display of frozen paper-research observations at the historical 12m decision.
// These observations never change the primary signal or authorize a real order.
import {evaluateDownResearch} from "./down-research.js";
import {predictiveRead} from "./strategy.js";
import {evaluatePaperEntry} from "./trade-decision.js";
const min=60_000, downModel="DOWN_LOGISTIC_12M_20261225_V1",upModel="UP_FORECAST_MARKET_AGREE_12M_V1";
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const status=(s,reason,extra={})=>({status:s,mode:"SHADOW_ONLY",direction:"WAIT",eligible:false,reason,...extra});
const normalizeMarket=m=>{
 const open=Date.parse(m?.open_time),close=Date.parse(m?.close_time),strike=Number(m?.floor_strike??m?.cap_strike);
 return /^KXBTC15M-[A-Z0-9-]+$/i.test(m?.ticker||"")&&Number.isFinite(open)&&Number.isFinite(close)&&close-open===900000&&Number.isFinite(strike)&&strike>0?{ticker:m.ticker,open_ts:open/1000,close_ts:close/1000,strike,decision_ts:close/1000-720}:null;
};
function quoteAt(quotes,t){
 const q=quotes.find(x=>x.end_period_ts===t),b=q?.yes_bid?.close_dollars,a=q?.yes_ask?.close_dollars;
 if(!finite(b)||!finite(a))return null;const bid=Number(b),ask=Number(a);
 return 0<bid&&bid<ask&&ask<1?{bid,ask}:null;
}
export function evaluateLiveResearch({market,candles=[],quoteCandles=[],now=Date.now()}={}){
 const m=normalizeMarket(market);
 if(!m)return status("UNAVAILABLE","Verified active 15-minute strike and timing required.");
 const d=m.decision_ts,meta={ticker:m.ticker,decision_ts:d,model:"UP_AND_DOWN_SHADOW_12M",historical_quote_only:true};
 if(now<d*1000)return status("WAIT_FOR_WINDOW","Paper research runs at 12 minutes remaining.",meta);
 if(now>=m.close_ts*1000)return status("EXPIRED","This research decision window has closed.",meta);
 const q=quoteAt(quoteCandles,d);
 if(!q||!quoteAt(quoteCandles,d-60))return status("COLLECTING","Waiting for the exact completed Kalshi decision quotes.",meta);
 const history=candles.filter(c=>c.time>=d*1000-360*min&&c.time<d*1000).sort((a,b)=>a.time-b.time);
 if(history.length!==360||history.some((c,i)=>c.time!==d*1000-(360-i)*min||!["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))||c.low<=0||c.high<Math.max(c.open,c.close)||c.low>Math.min(c.open,c.close)||c.volume<0))
  return status("COLLECTING","Waiting for complete Binance BTCUSDT candle history at the decision minute.",meta);
 const down=evaluateDownResearch({market:m,candles:history,quoteCandles});
 if(!down.available)return status("COLLECTING",down.reason,meta);
 const forecast=predictiveRead(history,d*1000,m.close_ts*1000,m.strike,m.open_ts*1000);
 const upCheck=evaluatePaperEntry({direction:forecast.bias==="UP"&&(q.bid+q.ask)/2>=.5?"UP":null,market:{...market,yes_bid_dollars:q.bid,yes_ask_dollars:q.ask,no_bid_dollars:1-q.ask,no_ask_dollars:1-q.bid},secondsRemaining:720});
 const up={model:upModel,eligible:upCheck.eligible,direction:upCheck.eligible?"UP":"WAIT",ask:upCheck.ask??null,fee:upCheck.fee??null,unit_cost:upCheck.unit_cost??null,reason:upCheck.eligible?"Completed-candle UP forecast and Kalshi quote agreed at the 12-minute decision.":forecast.bias!=="UP"?"Full-window forecast did not favor UP.":(q.bid+q.ask)/2<.5?"Kalshi quote did not favor UP.":upCheck.reason};
 const both={...meta,down,up,forecast_bias:forecast.bias};
 if(down.eligible&&up.eligible)return status("SHADOW_CONFLICT","UP and DOWN research models disagreed. Both are tracked separately; no live entry is authorized.",both);
 if(down.eligible)return {...status("SHADOW_ENTRY","DOWN research qualified at the 12-minute quote; historical model estimate, not a live BUY.",both),direction:"DOWN",eligible:true,model:downModel,probability_estimate:down.probability_estimate,ask:down.ask,fee:down.fee,unit_cost:down.unit_cost};
 if(up.eligible)return {...status("SHADOW_ENTRY","UP research qualified at the 12-minute quote; hypothesis only, not a live BUY.",both),direction:"UP",eligible:true,model:upModel,ask:up.ask,fee:up.fee,unit_cost:up.unit_cost};
 return status("SHADOW_WAIT","No research paper entry at the decision minute. DOWN: "+down.reason+" UP: "+up.reason,both);
}
export function createLiveResearchReader({fetchJson,now=()=>Date.now()}={}){
 let key=null,cached=null,inFlight=null,lastAttempt=0;
 return async function read(market){
  const m=normalizeMarket(market),at=now();
  if(!m)return status("UNAVAILABLE","Verified active 15-minute contract required.");
  if(at<m.decision_ts*1000)return status("WAIT_FOR_WINDOW","Paper research runs at 12 minutes remaining.",{ticker:m.ticker,decision_ts:m.decision_ts});
  if(at>=m.close_ts*1000)return status("EXPIRED","Contract closed.",{ticker:m.ticker});
  // No stale previous-ticker result; freezes a completed decision without inventing fills.
  if(key!==m.ticker){key=m.ticker;cached=null;inFlight=null;lastAttempt=0;}
  if(cached)return cached;
  if(inFlight)return inFlight;
  if(at-lastAttempt<10_000)return status("COLLECTING","Awaiting the next research data retry.",{ticker:m.ticker,decision_ts:m.decision_ts});
  lastAttempt=at;
  const d=m.decision_ts,ticker=m.ticker;
  const request=(async()=>{try{
   const k=new URL("https://data-api.binance.vision/api/v3/klines");for(const [name,value] of Object.entries({symbol:"BTCUSDT",interval:"1m",startTime:(d-360*60)*1000,endTime:d*1000-1,limit:360}))k.searchParams.set(name,value);
   const q=new URL("https://external-api.kalshi.com/trade-api/v2/series/KXBTC15M/markets/"+encodeURIComponent(ticker)+"/candlesticks");for(const [name,value] of Object.entries({start_ts:d-60,end_ts:d,period_interval:1}))q.searchParams.set(name,value);
   const [raw,quoteData]=await Promise.all([fetchJson(k),fetchJson(q)]);
   const candles=Array.isArray(raw)?raw.map(r=>({time:Number(r[0]),open:Number(r[1]),high:Number(r[2]),low:Number(r[3]),close:Number(r[4]),volume:Number(r[5])})):[];
   const selection=evaluateLiveResearch({market,candles,quoteCandles:quoteData?.candlesticks||[],now:at});
   if(key===ticker&&["SHADOW_ENTRY","SHADOW_WAIT","SHADOW_CONFLICT"].includes(selection.status))cached=selection;
   return selection;
  }catch(error){return status("COLLECTING","Research source unavailable; no decision invented.",{ticker,decision_ts:d,source_error:String(error?.message||error).slice(0,240)});}
  finally{if(key===ticker){inFlight=null;lastAttempt=now();}}})();
  inFlight=request;return request;
 };
}
