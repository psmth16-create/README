import {coherentSnapshot} from "./snapshot-cache.js";
// Versioned, bounded, **prospective associations**, not explanations inferred
// from settlement. Every category is a fixed enum; never retain raw text here.
const HORIZONS=[2,3,4];
const direction=v=>["UP","DOWN"].includes(v)?v:null;
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const DIMENSIONS=Object.freeze({
 forecast_basis:["STRICT_HIGH","STRICT_MODERATE","STRICT_UNSPECIFIED","NEUTRAL_MIXED","NEUTRAL_HISTORY","NEUTRAL_STALE","NEUTRAL_UNSPECIFIED"],
 alignment:["UP_4","UP_3","DOWN_4","DOWN_3","MIXED"],
 momentum:["UP_AGREES","DOWN_AGREES","MIXED_OR_FLAT"],
 flip:["CONFIRMED_UP","CONFIRMED_DOWN","WATCH_UP","WATCH_DOWN","NO_FLIP","NOT_READY","UNAVAILABLE"],
 pressure_basis:["CONFIRMED_FLIP","LIVE_SPOT_PRESSURE","WATCH_FLIP","SHORT_TERM_WATCH","DIRECTIONAL_SETUP","MIXED","UNAVAILABLE"],
 setup:["CONFIRMED_CONTINUATION","CONFIRMED_RECLAIM","CONFIRMED_REJECTION","EARLY_CONTINUATION","DEVELOPING_CONTINUATION","NONE"],
 entry_gate:["ELIGIBLE_QUOTE","QUOTE_RECHECK_FAILED","NO_DIRECTION_NO_SETUP","NO_DIRECTION_SETUP_EXPIRED","NO_DIRECTION_DATA","NO_DIRECTION_FLIP","BLOCKED_TIME","BLOCKED_MARKET","BLOCKED_DATA","BLOCKED_BOOK_CONFLICT","BLOCKED_QUOTE_MISSING","BLOCKED_QUOTE_CROSSED","BLOCKED_SPREAD","BLOCKED_FEE","BLOCKED_OTHER"],
 source_validity:["CANDLE_STALE","CANDLE_GAPS","CANDLE_HISTORY","CANDLE_UNAVAILABLE","SPOT_INSUFFICIENT","SPOT_DIVERGENT","BOOK_ONE_SIDED_OR_MISSING","INPUTS_AVAILABLE"]
});
const known=(dim,value)=>DIMENSIONS[dim].includes(value)?value:"UNKNOWN";

function sourceStatus(snapshot,s){
 const c=snapshot?.candles||{},m=s?.metrics||{},reasons=Array.isArray(s?.reasons)?s.reasons:[];
 const exact=(r)=>reasons.some(x=>typeof x==="string"&&r.test(x));
 if((finite(s?.data_quality?.candle_age_seconds)&&s.data_quality.candle_age_seconds>150)||(finite(s?.candle_age_seconds)&&s.candle_age_seconds>150)||exact(/^Latest completed candle is stale/))return "CANDLE_STALE";
 if(exact(/^Candle history contains too many missing intervals/))return "CANDLE_GAPS";
 if(exact(/^Not enough completed history|^Insufficient clean candle history|^Need at least|^Need 330 completed/))return "CANDLE_HISTORY";
 if(c.ok===false)return "CANDLE_UNAVAILABLE";
 if(c.forecast_ready===false||(finite(c.count)&&c.count<330))return "CANDLE_HISTORY";
 if((finite(m.healthy_spot_feeds)&&m.healthy_spot_feeds<2)||exact(/^Fewer than two independent BTC spot feeds/))return "SPOT_INSUFFICIENT";
 if((finite(m.spot_spread_pct)&&m.spot_spread_pct>.35)||exact(/^Independent Coinbase\/Kraken\/Binance spot feeds diverge/))return "SPOT_DIVERGENT";
 const spots=[snapshot?.coinbase,snapshot?.kraken,snapshot?.binance];
 const allSpotsKnown=spots.every(x=>x&&typeof x.ok==="boolean");
 if(allSpotsKnown&&spots.filter(x=>x.ok&&finite(x.price)&&x.price>0).length<2)return "SPOT_INSUFFICIENT";
 const book=snapshot?.kalshi?.orderbook;
 if(book&&(!(book.yes_bids_top?.length||book.yes_bids?.length)||!(book.no_bids_top?.length||book.no_bids?.length)))return "BOOK_ONE_SIDED_OR_MISSING";
 if(snapshot?.kalshi?.ok===true&&book===null)return "BOOK_ONE_SIDED_OR_MISSING";
 if(c.ok===true&&c.forecast_ready===true&&allSpotsKnown&&book&&finite(m.spot_spread_pct))return "INPUTS_AVAILABLE";
 return "UNKNOWN";
}
function forecastBasis(f,s,source){
 if(direction(f?.bias))return f.strength==="HIGH"?"STRICT_HIGH":f.strength==="MODERATE"?"STRICT_MODERATE":"STRICT_UNSPECIFIED";
 if(f?.bias!=="NEUTRAL"&&f?.bias!=="WAIT")return "UNKNOWN";
 if(source==="CANDLE_STALE")return "NEUTRAL_STALE";
 if(source==="CANDLE_HISTORY"||/^Not enough completed history/.test(f?.reason||""))return "NEUTRAL_HISTORY";
 if(/^15-minute forecast is NEUTRAL because higher-timeframe trend and momentum do not agree strongly enough/.test(f?.reason||""))return "NEUTRAL_MIXED";
 return "NEUTRAL_UNSPECIFIED";
}
function alignment(f,s){
 const up=finite(f?.up_timeframes)?f.up_timeframes:s?.metrics?.up_timeframes,down=finite(f?.down_timeframes)?f.down_timeframes:s?.metrics?.down_timeframes;
 if(!Number.isInteger(up)||!Number.isInteger(down)||up<0||down<0||up+down>4)return "UNKNOWN";
 return up>=3?"UP_"+up:down>=3?"DOWN_"+down:"MIXED";
}
function momentum(f){
 const a=f?.roc_3m_pct,b=f?.roc_5m_pct;if(!finite(a)||!finite(b))return "UNKNOWN";
 return a>0&&b>0?"UP_AGREES":a<0&&b<0?"DOWN_AGREES":"MIXED_OR_FLAT";
}
function flipCode(f){
 if(f?.status==="CONFIRMED"&&direction(f.confirmed_direction))return "CONFIRMED_"+f.confirmed_direction;
 if(f?.status==="WATCH"&&direction(f.watch_direction))return "WATCH_"+f.watch_direction;
 return known("flip",f?.status);
}
function entryGate(s,quoteValid){
 const e=s?.paper_entry||{},r=typeof e.reason==="string"?e.reason:"",reasons=Array.isArray(s?.reasons)?s.reasons:[];
 if(e.eligible===true)return quoteValid===true?"ELIGIBLE_QUOTE":"QUOTE_RECHECK_FAILED";
 if(e.status==="NO_DIRECTION"){
  if(s?.market_flip?.status==="CONFIRMED"&&typeof s.market_flip.reason==="string"&&reasons[0]===s.market_flip.reason)return "NO_DIRECTION_FLIP";
  if(reasons.some(x=>typeof x==="string"&&/^(Latest completed candle is stale|Candle history contains too many missing intervals|Not enough completed history|Insufficient clean candle history|Need at least|Need 330 completed|Fewer than two independent BTC spot feeds|Independent Coinbase\/Kraken\/Binance spot feeds diverge|No verified active Kalshi contract window)/.test(x)))return "NO_DIRECTION_DATA";
  if(reasons.some(x=>typeof x==="string"&&/^Kalshi order-book pressure strongly conflicts/.test(x)))return "BLOCKED_BOOK_CONFLICT";
  if(reasons.includes("Main entry blocked: 60 seconds or less remain."))return "BLOCKED_TIME";
  if(reasons.includes("UP entry expired: the live bullish setup is no longer confirmed.")||reasons.includes("DOWN entry expired: bearish continuation or supply-rejection confirmation is no longer valid."))return "NO_DIRECTION_SETUP_EXPIRED";
  if(reasons.includes("No setup passed directional and momentum checks."))return "NO_DIRECTION_NO_SETUP";
  return "UNKNOWN";
 }
 if(e.status!=="BLOCKED")return "UNKNOWN";
 if(/^More than 60 seconds/.test(r))return "BLOCKED_TIME";
 if(/^No verified active Kalshi contract/.test(r))return "BLOCKED_MARKET";
 if(/^(Independent Coinbase\/Kraken\/Binance spot feeds diverge|Fewer than two independent BTC spot feeds|Spot feeds disagree)/i.test(r))return "BLOCKED_DATA";
 if(/^Kalshi order-book pressure strongly conflicts/.test(r))return "BLOCKED_BOOK_CONFLICT";
 if(/^A valid two-sided Kalshi quote/.test(r))return "BLOCKED_QUOTE_MISSING";
 if(/^Kalshi bid\/ask is crossed or locked/.test(r))return "BLOCKED_QUOTE_CROSSED";
 if(/^Kalshi spread is wider/.test(r))return "BLOCKED_SPREAD";
 if(/^Entry price plus estimated taker fee/.test(r))return "BLOCKED_FEE";
 return "BLOCKED_OTHER";
}
// Mirrors dashboard decisionPresentation pressureSide priority exactly. This
// is a descriptive comparison against terminal settlement, not a probability,
// forecast or entry eligibility, and not a browser-view recording.
export function displayedPressure(signal,forecast){
 if(!signal||typeof signal!=="object")return {side:null,basis:"UNKNOWN"};
 const flip=signal.market_flip||{};
 const candidates=[
  ["CONFIRMED_FLIP",flip.status==="CONFIRMED"?direction(flip.confirmed_direction):null],
  ["LIVE_SPOT_PRESSURE",direction(forecast?.live_bias)],
  ["WATCH_FLIP",flip.status==="WATCH"?direction(flip.watch_direction):null],
  ["SHORT_TERM_WATCH",direction(forecast?.short_term_bias)],
  ["DIRECTIONAL_SETUP",direction(signal.direction)]
 ];
 const hit=candidates.find(([,side])=>side);
 return hit?{side:hit[1],basis:hit[0]}:{side:"WAIT",basis:"MIXED"};
}
// Called at capture time, before settlement and without changing the signal.
export function captureDecisionAttribution(snapshot,quoteValid,now=Date.now()){
 const s=snapshot?.signal||{},f=s.forecast||{},source=sourceStatus(snapshot,s);
 // Scheduled raw snapshots do not carry browser cache status. Require the same
 // server coherent-data gate and the dashboard's stricter 10s age bound before
 // describing which pressure side its presentation would show. Do not alter
 // the existing forecast or pre-D1 quote scoring for those older observations.
 const origin=Date.parse(snapshot?.snapshot_started_at||snapshot?.timestamp),fresh=Number.isFinite(origin)&&origin<=now&&now-origin<10000&&snapshot?.snapshot_stale!==true&&snapshot?.ok!==false&&(!snapshot?.snapshot_status||snapshot.snapshot_status==="LIVE")&&coherentSnapshot(snapshot,now);
 const pressure=fresh?displayedPressure(snapshot?.signal,f):{side:null,basis:"UNAVAILABLE"};
 return {version:1,pressure_side:pressure.side,codes:{forecast_basis:forecastBasis(f,s,source),alignment:alignment(f,s),momentum:momentum(f),flip:flipCode(s.market_flip),pressure_basis:pressure.basis,setup:known("setup",typeof s.setup==="string"?s.setup.replaceAll(" ","_"):null),entry_gate:entryGate(s,quoteValid),source_validity:source}};
}
export function sanitizeAttribution(input){
 if(input?.version!==1||!input.codes||typeof input.codes!=="object")return null;
 return {version:1,pressure_side:direction(input.pressure_side)||(input.pressure_side==="WAIT"?"WAIT":null),codes:Object.fromEntries(Object.keys(DIMENSIONS).map(dim=>[dim,known(dim,input.codes[dim])]))};
}

// Sparse 33-counter vectors per known enum; bounded regardless of raw text,
// no extra daily storage row, and one aggregate update in existing settlement tx.
// 0-3 forecast correct/wrong by side, 4-5 abstain by outcome, 6-9 missing/late
// by outcome, 10-13 eligible entry outcomes, 14-15 no entry by outcome, 16-18
// actual pre-D1 strategy direction UP/DOWN/WAIT/unknown (separate counts).
const N=33;
function empty(){return Array(N).fill(0);}
function blank(){return {version:1,contracts:0,horizons:Object.fromEntries(HORIZONS.map(h=>[h,{}]))};}
function countVector(o,result){
 const v=empty(),isUp=result==="UP",outcomeIndex=isUp?0:1;
 if(!o){v[6+outcomeIndex]++;return v;}
 if(o.status!=="CAPTURED"){v[8+outcomeIndex]++;return v;}
 const f=direction(o.forecast);
 if(f)v[(f==="UP"?0:2)+(f===result?0:1)]++;else v[4+outcomeIndex]++;
 const e=direction(o.eligible_entry),valid=e&&Number.isInteger(o.cost_ticks)&&o.cost_ticks>0&&o.cost_ticks<10000;
 if(valid)v[(e==="UP"?10:12)+(e===result?0:1)]++;else v[14+outcomeIndex]++;
 const s=o.strategy_direction;
 v[s==="UP"?16:s==="DOWN"?17:s==="WAIT"?18:19]++;
 const sd=direction(s);
 if(sd)v[(sd==="UP"?20:22)+(sd===result?0:1)]++;else if(s==="WAIT")v[24+outcomeIndex]++;
 const pressure=o.attribution?.pressure_side,pd=direction(pressure);
 if(pd)v[(pd==="UP"?26:28)+(pd===result?0:1)]++;else if(pressure==="WAIT")v[30+outcomeIndex]++;else v[32]++;
 return v;
}
function add(target,source){for(let i=0;i<N;i++)if(Number.isSafeInteger(source?.[i])&&source[i]>=0)target[i]+=source[i];}
function permittedCode(dim,code){return ["UNKNOWN","MISSING","LATE"].includes(code)||DIMENSIONS[dim].includes(code);}
// The caller invokes once per finalized ticker in the existing score transaction.
export function scoreReasonAttribution(bucket,contract){
 if(contract?.official_status!=="finalized"||!direction(contract.result))return;
 const a=bucket.reason_attribution??=blank();a.contracts++;
 for(const h of HORIZONS){
  const o=contract.horizon_observations?.[h],actual=contract.result,v=countVector(o,actual),captured=sanitizeAttribution(o?.attribution),row=a.horizons[h];
  for(const dim of Object.keys(DIMENSIONS)){
   const code=!o?"MISSING":o.status!=="CAPTURED"?"LATE":captured?.codes[dim]||"UNKNOWN";
   const group=row[dim]??={},counts=group[code]??=empty();add(counts,v);
  }
 }
}
function directionComparison(v,start,abstainStart,unknown){
 const correct=v[start]+v[start+2],incorrect=v[start+1]+v[start+3],calls=correct+incorrect,abstain=v[abstainStart]+v[abstainStart+1],missing=v[6]+v[7],late=v[8]+v[9],total=calls+abstain+missing+late+unknown;
 return {correct,incorrect,calls,accuracy:calls?correct/calls:null,coverage:total?calls/total:null,abstain,unknown,missing,late,by_direction:{UP:{correct:v[start],incorrect:v[start+1]},DOWN:{correct:v[start+2],incorrect:v[start+3]}},abstention_by_outcome:{UP:v[abstainStart],DOWN:v[abstainStart+1]}};
}
function stats(v){
 const fc=v[0]+v[2],fw=v[1]+v[3],entryCorrect=v[10]+v[12],entryWrong=v[11]+v[13];
 return {observations:fc+fw+v[4]+v[5]+v[6]+v[7]+v[8]+v[9],
  forecast:{correct:fc,incorrect:fw,by_direction:{UP:{correct:v[0],incorrect:v[1]},DOWN:{correct:v[2],incorrect:v[3]}}},
  abstention_by_outcome:{UP:v[4],DOWN:v[5]},missing_by_outcome:{UP:v[6],DOWN:v[7]},late_by_outcome:{UP:v[8],DOWN:v[9]},
  eligible_hypothetical_entry:{correct:entryCorrect,incorrect:entryWrong,by_direction:{UP:{correct:v[10],incorrect:v[11]},DOWN:{correct:v[12],incorrect:v[13]}}},
  no_entry_by_outcome:{UP:v[14],DOWN:v[15]},strategy_direction:{UP:v[16],DOWN:v[17],WAIT:v[18],UNKNOWN:v[19]},strategy_vs_settlement:directionComparison(v,20,24,v[19]),displayed_pressure_vs_settlement:directionComparison(v,26,30,v[32])};
}
export function reasonAttributionSummary(buckets,start,now,allFinalized){
 const out=blank();
 for(const b of buckets){
  const a=b?.reason_attribution;if(a?.version!==1)continue;
  if(Number.isSafeInteger(a.contracts)&&a.contracts>=0)out.contracts+=a.contracts;
  for(const h of HORIZONS)for(const dim of Object.keys(DIMENSIONS)){
   const groups=a.horizons?.[h]?.[dim]||{},target=out.horizons[h][dim]??={};
   for(const [code,v] of Object.entries(groups))if(permittedCode(dim,code))add(target[code]??=empty(),v);
  }
 }
 return {version:1,status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,as_of:new Date(now).toISOString(),
  scope:"Decision-time categories, finalized binary outcomes only. Older windows have no reason attribution; UNKNOWN marks missing/unrecognized capture fields; MISSING/LATE mark unavailable exact-minute samples, not inferred reasons. Each dimension is a separate association: do not add counts across dimensions or treat association as causal explanation. Pre-D1 strategy/quote eligibility; displayed pressure is the dashboard priority rule applied only to a server-coherent scheduled observation within 10s; stale/unavailable pressure is unknown, and its terminal-outcome comparison is descriptive (pressure can be short-term), not an official settlement forecast or actual observed browser label. No real trades, paid fees or outcome inference.",
  attributed_finalized_contracts:out.contracts,prior_unattributed_finalized_contracts:Math.max(0,allFinalized-out.contracts),
  horizons:HORIZONS.map(h=>{
   const total=empty();for(const v of Object.values(out.horizons[h].forecast_basis||{}))add(total,v);
   return {elapsed_minute:h,nominal_minutes_remaining:15-h,strategy_vs_settlement:directionComparison(total,20,24,total[19]),displayed_pressure_vs_settlement:directionComparison(total,26,30,total[32]),dimensions:Object.fromEntries(Object.keys(DIMENSIONS).map(dim=>[dim,Object.fromEntries(Object.entries(out.horizons[h][dim]||{}).map(([code,v])=>[code,stats(v)]))]))};
  })};
}
