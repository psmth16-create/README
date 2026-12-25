// Owner-only presentation of frozen late paper research. Never a trading signal.
// Symbol survives the existing cache's spreads, but is omitted by JSON.stringify.
import {evaluateLateEntry,LATE_ENTRY_ID,LATE_ENTRY_OPEN_LOCK} from "../scripts/late-entry-conversion-v1.mjs";
export const OWNER_LATE_PREVIEW=Symbol("owner-late-preview");
const SOURCE="Binance.US BTCUSDT",CORE_SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
const base=(core)=>{const m=core?.kalshi?.market,op=Date.parse(m?.open_time||""),cl=Date.parse(m?.close_time||""),ticker=/^KXBTC15M-[A-Z0-9-]+$/.test(m?.ticker||"")?m.ticker:null;
 return {model:LATE_ENTRY_ID,mode:"OWNER_PAPER_RESEARCH_ONLY",source:SOURCE,ticker,decision_ts:ticker&&cl-op===900000&&Number.isInteger(cl/1000)?cl/1000-300:null,available:false,executable:false,forecast:null,confidence:null,all_high:null,cost_cap_80:null};};
const fail=(core,reason,status="UNAVAILABLE")=>({...base(core),status,reason});
export function captureOwnerLatePreview(core,quoteCandles=[],now=Date.now()){
 const b=base(core),m=core?.kalshi?.market,op=Date.parse(m?.open_time||""),cl=Date.parse(m?.close_time||""),started=Date.parse(core?.snapshot_started_at||"");
 if(core?.kalshi?.ok!==true||b.decision_ts===null||!Number.isInteger(op/1000)||now<op||now>=cl)return fail(core,"INVALID_ACTIVE_CONTRACT");
 if(op/1000<LATE_ENTRY_OPEN_LOCK)return fail(core,"PRELOCK_CONTRACT");
 const decision=b.decision_ts*1000;
 if(now<decision)return fail(core,"FIXED_5M_WINDOW_PENDING","WAIT_FOR_WINDOW");
 if(!Number.isFinite(started)||started<decision||started>now||now-started>10000)return fail(core,"POST_CUTOFF_FRESH_SNAPSHOT_REQUIRED");
 if(core?.candles?.ok!==true||core.candles.source!==CORE_SOURCE)return fail(core,"EXACT_SOURCE_REQUIRED");
 try{
  const r=evaluateLateEntry({market:{ticker:b.ticker,open_ts:op/1000,close_ts:cl/1000,strike:m.floor_strike??m.cap_strike},candles:core.candles.series,quoteCandles,source:SOURCE});
  if(!r.available||r.decision_ts!==b.decision_ts)return fail(core,r.reason||"FIXED_INPUTS_UNAVAILABLE");
  return {...b,available:true,status:"AVAILABLE",forecast:r.forecast,confidence:r.confidence,all_high:r.all_high,cost_cap_80:r.cost_cap_80,reason:"HISTORICAL_AS_OF_FIXED_5M_NOT_CURRENT_OR_EXECUTABLE"};
 }catch{return fail(core,"FIXED_INPUTS_UNAVAILABLE");}
}
export function ownerLatePreview(core,now=Date.now()){
 const b=base(core),m=core?.kalshi?.market,op=Date.parse(m?.open_time||""),cl=Date.parse(m?.close_time||""),started=Date.parse(core?.snapshot_started_at||"");
 if(core?.snapshot_status!=="LIVE"||core?.snapshot_stale===true||core?.kalshi?.ok!==true||b.decision_ts===null||now<op||now>=cl||!Number.isFinite(started)||started>now||now-started>10000)return fail(core,"FRESH_ACTIVE_SNAPSHOT_REQUIRED");
 const r=core[OWNER_LATE_PREVIEW];
 if(!r||r.ticker!==b.ticker||r.decision_ts!==b.decision_ts)return fail(core,"FIXED_INPUTS_UNAVAILABLE");
 if(r.available&&(started<b.decision_ts*1000||now<b.decision_ts*1000))return fail(core,"POST_CUTOFF_FRESH_SNAPSHOT_REQUIRED");
 return r;
}
