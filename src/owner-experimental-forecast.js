// Decorative owner-only research metadata. Existing snapshot inputs only.
// No provider call, no mutation of core, no trade or tracking dependency.
import {evaluateIndependentPrice,INDEPENDENT_PRICE_ID,INDEPENDENT_PRICE_SOURCE,INDEPENDENT_PRICE_OPEN_LOCK} from "./independent-price-v1.js";

const CORE_SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
const MAX_DISPLAY_AGE_MS=10000;
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const tickerPattern=/^KXBTC15M-[A-Z0-9-]+$/;
export function ownerExperimentalPriceForecast(core,now=Date.now()){
 const m=core?.kalshi?.market,ticker=tickerPattern.test(m?.ticker||"")?m.ticker:null;
 const op=Date.parse(m?.open_time||""),cl=Date.parse(m?.close_time||"");
 const validWindow=!!ticker&&Number.isInteger(op/1000)&&Number.isInteger(cl/1000)&&cl-op===900000;
 const decision=validWindow?cl/1000-720:null;
 const base={model:INDEPENDENT_PRICE_ID,mode:"FORECAST_RESEARCH_ONLY",source:INDEPENDENT_PRICE_SOURCE,ticker,decision_ts:decision,available:false,direction:null,estimated_model_confidence:null};
 const unavailable=reason=>({...base,status:"UNAVAILABLE",reason});
 if(!Number.isFinite(now)||!validWindow||now<op||now>=cl||core?.kalshi?.ok!==true)return unavailable("No verified active 15-minute contract.");
 if(op/1000<INDEPENDENT_PRICE_OPEN_LOCK)return unavailable("Current contract opened before the frozen research cutoff.");
 const captured=Date.parse(core?.snapshot_started_at||"");
 if(core?.snapshot_status!=="LIVE"||core?.snapshot_stale===true||!Number.isFinite(captured)||captured>now||now-captured>MAX_DISPLAY_AGE_MS)return unavailable("A fresh verified core snapshot is required.");
 if(now<decision*1000)return {...base,status:"WAIT_FOR_WINDOW",reason:"Wait for the fixed 12-minute-remaining completed-candle decision."};
 // A snapshot started before the decision cannot certify that its last
 // required candle was complete, even if the request finishes after it.
 if(captured<decision*1000)return unavailable("Waiting for a fresh snapshot captured after the fixed completed-candle decision.");
 if(core?.candles?.ok!==true||core.candles.source!==CORE_SOURCE||!Array.isArray(core.candles.series))return unavailable("Exact Binance.US completed candle source unavailable; fallback sources are not used.");
 const strike=m.floor_strike??m.cap_strike;
 if(!finite(strike)||Number(strike)<=0)return unavailable("Verified Kalshi strike unavailable.");
 try{
  const reading=evaluateIndependentPrice({
   market:{ticker,open_ts:op/1000,close_ts:cl/1000,strike:Number(strike)},
   candles:core.candles.series,source:INDEPENDENT_PRICE_SOURCE,includeStrict:false
  });
  if(!reading.available||reading.decision_ts!==decision||!Number.isFinite(reading.down_probability_estimate)||reading.down_probability_estimate<0||reading.down_probability_estimate>1)
   return unavailable("Exact completed Binance.US candle inputs for the fixed decision are unavailable.");
  return {...base,status:"AVAILABLE",available:true,direction:reading.watch||"NEUTRAL",estimated_model_confidence:Math.max(reading.down_probability_estimate,1-reading.down_probability_estimate),reason:"Unproven research estimate reconstructed only from candles completed at the fixed decision cutoff; not a current directional call, entry or BUY."};
 }catch{return unavailable("Fixed research forecast unavailable; primary dashboard remains independent.");}
}
