// Owner-only, reversible descriptive field. No upstream calls, storage or entry use.
import {evaluateRegimeCandles,REGIME_ID,REGIME_SOURCE,REGIME_OPEN_LOCK} from "./volatility-regime-diagnostics-v1.js";

const CORE_SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
const tickerPattern=/^KXBTC15M-[A-Z0-9-]+$/;
const validCandle=(c,t)=>c?.time===t&&["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0;
export function ownerVolatilityResearch(core,now=Date.now()){
 const m=core?.kalshi?.market,ticker=tickerPattern.test(m?.ticker||"")?m.ticker:null;
 const op=Date.parse(m?.open_time||""),cl=Date.parse(m?.close_time||"");
 const validWindow=!!ticker&&Number.isInteger(op/1000)&&Number.isInteger(cl/1000)&&cl-op===900000;
 const decision=validWindow?cl/1000-720:null;
 const base={model:REGIME_ID,mode:"DESCRIPTIVE_RESEARCH_ONLY",source:REGIME_SOURCE,ticker,decision_ts:decision,available:false,normal_down:null,regime:null,technical_direction:null,executable:false};
 const unavailable=reason=>({...base,status:"UNAVAILABLE",reason});
 if(!Number.isFinite(now)||!validWindow||now<op||now>=cl||core?.kalshi?.ok!==true)return unavailable("No verified active 15-minute contract.");
 if(op/1000<REGIME_OPEN_LOCK)return unavailable("Current contract opened before frozen research cutoff.");
 const captured=Date.parse(core?.snapshot_started_at||"");
 if(core?.snapshot_status!=="LIVE"||core?.snapshot_stale===true||!Number.isFinite(captured)||captured>now||now-captured>10000)return unavailable("A fresh verified core snapshot is required.");
 if(now<decision*1000)return {...base,status:"WAIT_FOR_WINDOW",reason:"Wait for the fixed 12-minute-remaining completed-candle decision."};
 if(captured<decision*1000)return unavailable("Waiting for a fresh snapshot captured after the fixed completed-candle decision.");
 if(core?.candles?.ok!==true||core.candles.source!==CORE_SOURCE||!Array.isArray(core.candles.series))return unavailable("Exact Binance.US completed candle source unavailable; fallback sources are not used.");
 const strike=m.floor_strike??m.cap_strike;
 if(!finite(strike)||Number(strike)<=0)return unavailable("Verified Kalshi strike unavailable.");
 try{
  const reading=evaluateRegimeCandles({market:{ticker,open_ts:op/1000,close_ts:cl/1000,strike:Number(strike)},candles:core.candles.series,source:REGIME_SOURCE});
  if(reading.available&&reading.decision_ts===decision&&typeof reading.normal_down==="boolean"&&["QUIET","NORMAL","EXPANDING"].includes(reading.regime)&&["UP","DOWN","WAIT"].includes(reading.technical_direction))
   return {...base,status:"AVAILABLE",available:true,normal_down:reading.normal_down,regime:reading.regime,technical_direction:reading.technical_direction,reason:"Fixed as-of 12m completed candle technical reconstruction only; not a calibrated forecast or BUY."};
  // Browser may retain an already-verified result solely when a healthy, contiguous
  // exact-source rolling window has advanced past the earliest required candle.
  const rows=core.candles.series.slice().sort((a,b)=>a.time-b.time);
  if(now>=decision*1000+60000&&rows.length>=359&&rows[0].time>decision*1000-359*60000&&rows.at(-1).time>=decision*1000&&rows.at(-1).time+60000<=now&&now-(rows.at(-1).time+60000)<=120000&&rows.every((c,i)=>validCandle(c,rows[0].time+i*60000)))
   return {...base,status:"HISTORY_WINDOW_MOVED",reason:"Exact source window advanced; only a previously verified same-contract as-of result may be retained."};
  return unavailable("Exact completed Binance.US history or volatility regime unavailable.");
 }catch{return unavailable("Fixed research diagnostic unavailable; primary dashboard remains independent.");}
}
