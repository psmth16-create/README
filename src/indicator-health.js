// Read the raw conditions, independent of the text displayed to the user.
const flag=(up,down)=>typeof up!=="boolean"||typeof down!=="boolean"?null:up&&down?"conflict":up?"up":down?"down":"neutral";
const compare=(v,w)=>Number.isFinite(v)&&Number.isFinite(w)?flag(v>w,v<w):null;
const single=(v,side)=>typeof v==="boolean"?(v?side:"neutral"):null;
const inputs=["volume","atr"];
const oneSide={strict_down:"down",reclaim:"up"};
export const INDICATOR_KEYS=Object.freeze(["ema1","ema3","ema5","ema15","rsi1","rsi5","macd","roc3","roc5","divergence_research","retest_research","fakeout","supply_demand","breakout","sweep","early","strict_down","reclaim","volume","atr","book","feeds"]);
const keys=INDICATOR_KEYS;
export function indicatorSample(signal={}){
 const m=signal.metrics||{},f=signal.forecast||{},c=signal.corrected_structure_diagnostics;
 const div=c?.available?c.pivot_divergence:null,retest=c?.available?c.retest:null;
 const states={
  rsi1:compare(m.rsi_1m,50),rsi5:compare(m.rsi_5m,50),macd:compare(m.macd_1m?.histogram,0),
  roc3:compare(f.roc_3m_pct,0),roc5:compare(f.roc_5m_pct,0),
  divergence_research:flag(div?.bullish,div?.bearish),retest_research:flag(retest?.upRetest,retest?.downRetest),
  fakeout:flag(m.down_fakeout,m.up_fakeout),breakout:flag(m.up_break,m.down_break),sweep:flag(m.up_sweep,m.down_sweep),
  supply_demand:m.demand_zone_state&&m.supply_zone_state?flag(m.demand_zone_state==="HELD"||m.supply_zone_state==="BROKEN_WITH_VOLUME",m.supply_zone_state==="HELD"||m.demand_zone_state==="BROKEN_WITH_VOLUME"):null,
  early:flag(m.up_early?.eligible,m.down_early?.eligible),strict_down:single(m.down_shadow?.eligible,"down"),reclaim:single(m.failed_breakdown_reclaim?.eligible,"up"),
  volume:Number.isFinite(m.volume_ratio)?"neutral":null,atr:Number.isFinite(m.atr_1m)?"neutral":null,
  book:compare(m.orderbook_imbalance,0),feeds:!m.spot_feed_check_enabled||m.healthy_spot_feeds<2||!Number.isFinite(m.spot_spread_pct)?null:compare(f.live_move_pct,0)
 };
 for(const t of [1,3,5,15])states["ema"+t]=compare(m["ema9_"+t+"m"],m["ema21_"+t+"m"]);
 return states;
}
const fields=["up","down","neutral","conflict","unavailable"];
const empty=()=>({up:0,down:0,neutral:0,conflict:0,unavailable:0});
// Two blocks retain 720–1440 minute samples, including input failures. No history scan.
export function recordIndicators(meta,sample,at){
 const audit=meta.indicators??={current:{n:0,counts:{}},previous:null};
 if(audit.current.n>=720){audit.previous=audit.current;audit.current={n:0,counts:{}};}
 const block=audit.current;
 block.n++;block.start??=at;block.end=at;
 for(const k of keys){
  const value=sample?.[k],row=block.counts[k]??=empty();
  row[fields.includes(value)?value:"unavailable"]++;
 }
}
export function indicatorSummary(audit){
 if(!audit?.current)return null;
 const counts={},flags=[],blocks=[audit.previous,audit.current].filter(Boolean);
 const samples=blocks.reduce((n,b)=>n+b.n,0);
 if(!Number.isSafeInteger(samples)||samples<1||samples>1440)return null;
 for(const k of keys){
  const row=counts[k]=empty();
  for(const b of blocks)for(const f of fields){
   const v=b.counts?.[k]?.[f];
   if(!Number.isSafeInteger(v)||v<0)return null;
   row[f]+=v;
  }
  if(Object.values(row).reduce((a,b)=>a+b,0)!==samples)return null;
  const valid=samples-row.unavailable;
  if(samples>=30&&row.unavailable>samples/5)flags.push(k+"_MISSING");
  if(valid<200||inputs.includes(k))continue;
  for(const side of oneSide[k]?[oneSide[k]]:["up","down"])
   if(row[side]+row.conflict===0)flags.push(k+"_ZERO_"+side.toUpperCase());
 }
 return {samples,counts,flags,minimum_valid:200,first:blocks[0].start,last:audit.current.end};
}
