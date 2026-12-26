// Deterministic paper-only analysis. Scores are evidence-strength points, never settlement probabilities.
import {correctedStructureDiagnostics} from "./corrected-structure-diagnostics.js";
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0;
const ema=(xs,p)=>{if(xs.length<p)return null;const k=2/(p+1);let v=mean(xs.slice(0,p));for(let i=p;i<xs.length;i++)v=xs[i]*k+v*(1-k);return v;};
const rsi=(xs,p=14)=>{if(xs.length<=p)return null;let g=0,l=0;for(let i=xs.length-p;i<xs.length;i++){const d=xs[i]-xs[i-1];if(d>0)g+=d;else l-=d;}if(l===0)return 100;return 100-100/(1+(g/p)/(l/p));};
const atr=(cs,p=14)=>{if(cs.length<=p)return null;const tr=[];for(let i=1;i<cs.length;i++){const c=cs[i],q=cs[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-q.close),Math.abs(c.low-q.close)));}return mean(tr.slice(-p));};
function aggregate(cs,minutes,now){const size=minutes*60000,map=new Map();for(const c of cs){const bucket=Math.floor(c.time/size)*size;if(bucket+size>now)continue;let x=map.get(bucket);if(!x){x={time:bucket,open:c.open,high:c.high,low:c.low,close:c.close,volume:c.volume};map.set(bucket,x);}else{x.high=Math.max(x.high,c.high);x.low=Math.min(x.low,c.low);x.close=c.close;x.volume+=c.volume;}}return [...map.values()].sort((a,b)=>a.time-b.time);}
function frame(cs,slowPeriod=21){const c=cs.slice().sort((a,b)=>a.time-b.time),cl=c.map(x=>x.close);return {candles:c,last:c.at(-1),ema9:ema(cl,9),ema21:ema(cl,slowPeriod),rsi:rsi(cl),atr:atr(c)};}
// Same SMA seed and arithmetic as computing each prefix separately, in one pass.
export function macd(xs){
 if(xs.length<35)return null;
 const fastK=2/13,slowK=2/27,line=[];
 let fast=ema(xs.slice(0,12),12),slow=ema(xs.slice(0,26),26);
 for(let i=12;i<xs.length;i++){
  fast=xs[i]*fastK+fast*(1-fastK);
  if(i<25)continue;
  if(i>25)slow=xs[i]*slowK+slow*(1-slowK);
  line.push(fast-slow);
 }
 const value=line.at(-1),signal=ema(line,9);
 return {line:value,signal,histogram:value-signal};
}
function zones(cs){const out=[];for(let i=Math.max(2,cs.length-40);i<cs.length-2;i++){const c=cs[i],p=cs[i-1],n=cs[i+1],body=Math.abs(c.close-c.open),range=Math.max(c.high-c.low,1e-9),bull=c.close>c.open&&body/range>.6&&c.close>p.high&&c.close>n.high,bear=c.close<c.open&&body/range>.6&&c.close<p.low&&c.close<n.low;if(bull)out.push({type:"DEMAND",low:c.low,high:Math.min(c.open,c.close),time:c.time});if(bear)out.push({type:"SUPPLY",low:Math.max(c.open,c.close),high:c.high,time:c.time});}return out.slice(-8);}
function divergence(cs,period=24){if(cs.length<period)return {bullish:false,bearish:false};const mid=Math.floor(period/2),a=cs.slice(-period,-mid),b=cs.slice(-mid),lo=x=>Math.min(...x.map(c=>c.low)),hi=x=>Math.max(...x.map(c=>c.high)),ra=rsi(a.map(c=>c.close)),rb=rsi(b.map(c=>c.close));return {bullish:lo(b)<lo(a)&&ra!==null&&rb!==null&&rb>ra+3,bearish:hi(b)>hi(a)&&ra!==null&&rb!==null&&rb<ra-3};}
function predictiveRead(input,now=Date.now(),closeTime=null,strike=null,openTime=null){
 const cs=input.slice(-360),one=frame(cs),three=frame(aggregate(cs,3,now)),five=frame(aggregate(cs,5,now)),fifteen=frame(aggregate(cs,15,now));
 if(cs.length<330||!one.last||!three.last||!five.last||!fifteen.last||![one.ema21,three.ema21,five.ema21,fifteen.ema21].every(Number.isFinite))return {bias:"NEUTRAL",score:0,entry:null,watch_direction:null,strength:"LOW",reason:"Not enough completed history for a stable 15-minute forecast. At least 330 completed 1m candles are required to evaluate the 15m EMA21.",confidence_type:"evidence_score_not_probability"};
 const closes=one.candles.map(c=>c.close),last=one.last,roc=n=>closes.length>n?(last.close/closes[closes.length-1-n]-1)*100:0;
 const mac=macd(closes),macDirection=mac?(Math.abs(mac.line)>1e-10?Math.sign(mac.line):Math.sign(mac.histogram)):0,r=one.rsi,volBase=mean(one.candles.slice(-21,-1).map(c=>c.volume)),vol=volBase>0?last.volume/volBase:0;
 const frames=[one,three,five,fifteen],upFrames=frames.filter(f=>f.ema9>f.ema21).length,downFrames=frames.filter(f=>f.ema9<f.ema21).length;
 const r3=roc(3),r5=roc(5),recent=one.candles.slice(-8),prior=one.candles.slice(-16,-8);
 const structureUp=recent.length===8&&prior.length===8&&mean(recent.map(c=>c.high))>mean(prior.map(c=>c.high))&&mean(recent.map(c=>c.low))>mean(prior.map(c=>c.low));
 const structureDown=recent.length===8&&prior.length===8&&mean(recent.map(c=>c.high))<mean(prior.map(c=>c.high))&&mean(recent.map(c=>c.low))<mean(prior.map(c=>c.low));
 const div=divergence(one.candles);
 const contractCandles=Number.isFinite(openTime)?one.candles.filter(c=>c.time>=openTime):[];
 const contractOpen=contractCandles.length?contractCandles[0].open:null;
 const contractMovePct=contractOpen>0?(last.close/contractOpen-1)*100:null;
 const strikeValue=Number(strike),strikeDistancePct=Number.isFinite(strikeValue)&&strikeValue>0?(last.close/strikeValue-1)*100:null;
 const remaining=Number.isFinite(closeTime)?Math.max(0,Math.floor((closeTime-now)/1000)):null;
 let score=0;
 // Whole-chart trend is weighted more heavily than the newest 1m movement.
 score+=(one.ema9>one.ema21 ? .35 : one.ema9<one.ema21 ? -.35 : 0);
 score+=(three.ema9>three.ema21?.65:three.ema9<three.ema21?-.65:0);
 score+=(five.ema9>five.ema21?1.0:five.ema9<five.ema21?-1.0:0);
 score+=(fifteen.ema9>fifteen.ema21?1.25:fifteen.ema9<fifteen.ema21?-1.25:0);
 if(r5>.035)score+=.45;else if(r5<-.035)score-=.45;
 if(r3>.015)score+=.2;else if(r3<-.015)score-=.2;
 if(macDirection>0)score+=.45;else if(macDirection<0)score-=.45;
 if(last.close>one.ema21)score+=.35;else if(last.close<one.ema21)score-=.35;
 if(structureUp)score+=.55;else if(structureDown)score-=.55;
 if(vol>=.65){if(last.close>last.open)score+=.15;else if(last.close<last.open)score-=.15;}
 if(div.bullish)score-=.35;if(div.bearish)score+=.35;
 // Anchor the forecast to this contract's actual opening price and strike.
 if(contractMovePct!==null){if(contractMovePct>.035)score+=.55;else if(contractMovePct<-.035)score-=.55;}
 if(strikeDistancePct!==null&&Math.abs(strikeDistancePct)>.04){score+=strikeDistancePct>0?.45:-.45;}
 const higherUp=five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21;
 const higherDown=five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21;
 const upReversalConfirmed=higherUp&&upFrames>=3&&macDirection>0&&last.close>one.ema21&&r5>0&&structureUp&&!div.bearish;
 const downReversalConfirmed=higherDown&&downFrames>=3&&macDirection<0&&last.close<one.ema21&&r5<0&&structureDown&&!div.bullish;
 // Do not let a tiny spot-price tick or one fast candle reverse the full-window call.
 let bias="NEUTRAL";
 if(score>=1.45&&higherUp&&upFrames>=3&&macDirection>0&&last.close>one.ema21)bias="UP";
 if(score<=-1.45&&higherDown&&downFrames>=3&&macDirection<0&&last.close<one.ema21)bias="DOWN";
 const aligned=bias==="UP"?upFrames:bias==="DOWN"?downFrames:Math.max(upFrames,downFrames);
 const strength=bias==="NEUTRAL"?"LOW":Math.abs(score)>=2.8&&aligned===4&&(structureUp&&bias==="UP"||structureDown&&bias==="DOWN")?"HIGH":"MODERATE";
 // Separate short-term momentum bias from the higher-timeframe 15m forecast.
 // Informational only: it does not authorize a trade or override the 5m/15m trend.
 const shortUp=one.ema9>one.ema21&&three.ema9>three.ema21&&last.close>one.ema21&&r3>.02&&r5>.03&&mac?.histogram>0&&r!==null&&r>=42&&r<=72&&vol>=.85&&!div.bearish;
 const shortDown=one.ema9<one.ema21&&three.ema9<three.ema21&&last.close<one.ema21&&r3<-.02&&r5<-.03&&mac?.histogram<0&&r!==null&&r>=28&&r<=60&&vol>=.85&&!div.bullish;
 const shortTermBias=shortUp?"UP":shortDown?"DOWN":"NEUTRAL";
 const shortTermReason=shortUp?"1m/3m EMA alignment, positive 3m/5m momentum, price above 1m EMA21, positive MACD and volume support show a short-term UP push; 5m/15m trend may still oppose it.":shortDown?"1m/3m EMA alignment, negative 3m/5m momentum, price below 1m EMA21, negative MACD and volume support show a short-term DOWN push; 5m/15m trend may still oppose it.":"Short-term momentum does not meet the separate 1m/3m bias threshold.";
 const direction=bias!=="NEUTRAL"&&remaining!==null&&remaining>45?bias:null;
 const watchDirection=bias==="NEUTRAL"?null:bias;
 const watchTrigger=watchDirection==="UP"?last.high:watchDirection==="DOWN"?last.low:null;
 const watchInvalidation=watchDirection==="UP"?Math.min(last.low,one.candles.at(-2)?.low??last.low):watchDirection==="DOWN"?Math.max(last.high,one.candles.at(-2)?.high??last.high):null;
 const nextCheckAt=new Date(Math.floor(now/60000)*60000+60000).toISOString();
 const triggerRule=watchDirection==="UP"?"15m UP forecast: require a completed 1m close above the trigger while 5m and 15m trends remain bullish; cancel if invalidation breaks.":watchDirection==="DOWN"?"15m DOWN forecast: require a completed 1m close below the trigger while 5m and 15m trends remain bearish; cancel if invalidation breaks.":"No directional trigger: the 5m/15m chart evidence is mixed.";
 const evidence=[upFrames+" of 4 timeframes bullish; "+downFrames+" bearish","5m trend "+(five.ema9>five.ema21?"UP":"DOWN")+", 15m trend "+(fifteen.ema9>fifteen.ema21?"UP":"DOWN"),"5m momentum "+r5.toFixed(4)+"%, 3m momentum "+r3.toFixed(4)+"%", "MACD histogram "+(mac?.histogram??"unavailable"),"recent structure "+(structureUp?"higher highs and lows":structureDown?"lower highs and lows":"mixed"),contractMovePct===null?"contract-open movement unavailable":"contract move from open "+contractMovePct.toFixed(4)+"%",strikeDistancePct===null?"strike distance unavailable":"spot vs strike "+strikeDistancePct.toFixed(4)+"%"];
 const reason=bias==="NEUTRAL"?"15-minute forecast is NEUTRAL because higher-timeframe trend and momentum do not agree strongly enough. "+evidence.join("; "):"15-minute "+bias+" forecast based on the full 1m/3m/5m/15m chart, momentum, structure"+(contractMovePct===null?"":", contract-window movement")+(strikeDistancePct===null?"":", and distance from strike")+". "+evidence.join("; ");
 return {bias,best_estimate:bias,strength,short_term_bias:shortTermBias,short_term_reason:shortTermReason,score:Number(score.toFixed(2)),confidence_type:"evidence_score_not_probability",entry:direction,watch_direction:watchDirection,setup:direction?"15-MINUTE WINDOW FORECAST":"WAIT FOR HIGHER-TIMEFRAME ALIGNMENT",trigger:watchTrigger,watch_trigger:watchTrigger,invalidation:watchInvalidation,trigger_rule:triggerRule,next_check_at:nextCheckAt,entry_timing:"Re-evaluate at the next completed 1-minute candle close; this is a check time, not a guaranteed fill time.",remaining_seconds:remaining,roc_3m_pct:r3,roc_5m_pct:r5,aligned_timeframes:aligned,up_timeframes:upFrames,down_timeframes:downFrames,rsi:r,volume_ratio:vol,contract_open_price:contractOpen,contract_move_pct:contractMovePct,strike:strikeValue||null,strike_distance_pct:strikeDistancePct,reversal_confirmed_up:upReversalConfirmed,reversal_confirmed_down:downReversalConfirmed,reason};
}
// Experimental candle-structure model. It is scored separately from the live entry engine
// until chronological out-of-sample results demonstrate a repeatable improvement.
function candleModelRead(input,now=Date.now()){
 const cs=input.filter(c=>c.time+60000<=now).slice(-360);
 if(cs.length<330)return {direction:"WAIT",score:0,setup:"INSUFFICIENT_HISTORY",trigger:null,invalidation:null,reason:"Need 330 completed 1m candles."};
 const one=frame(cs),three=frame(aggregate(cs,3,now)),five=frame(aggregate(cs,5,now)),fifteen=frame(aggregate(cs,15,now));
 if(!one.last||!three.last||!five.last||!fifteen.last||![five.ema21,fifteen.ema21].every(Number.isFinite))return {direction:"WAIT",score:0,setup:"INSUFFICIENT_HISTORY",trigger:null,invalidation:null,reason:"Higher-timeframe candles are incomplete."};
 const c=one.candles,cl=c.map(x=>x.close),last=one.last,prev=c.at(-2),mac=macd(cl),r=one.rsi;
 const roc=n=>cl.length>n?(last.close/cl[cl.length-1-n]-1)*100:0;
 const r5=roc(5),r15=roc(15),up5=five.ema9>five.ema21,down5=five.ema9<five.ema21,up15=fifteen.ema9>fifteen.ema21,down15=fifteen.ema9<fifteen.ema21;
 const recent=c.slice(-6),prior=c.slice(-12,-6),higherHighs=recent.length===6&&prior.length===6&&Math.max(...recent.map(x=>x.high))>Math.max(...prior.map(x=>x.high)),higherLows=recent.length===6&&prior.length===6&&Math.min(...recent.map(x=>x.low))>Math.min(...prior.map(x=>x.low)),lowerHighs=recent.length===6&&prior.length===6&&Math.max(...recent.map(x=>x.high))<Math.max(...prior.map(x=>x.high)),lowerLows=recent.length===6&&prior.length===6&&Math.min(...recent.map(x=>x.low))<Math.min(...prior.map(x=>x.low));
 const priorRange=c.slice(-13,-1),priorHigh=Math.max(...priorRange.map(x=>x.high)),priorLow=Math.min(...priorRange.map(x=>x.low)),range=Math.max(last.high-last.low,1e-9),closePos=(last.close-last.low)/range,bodyRatio=Math.abs(last.close-last.open)/range;
 const volBase=mean(c.slice(-21,-1).map(x=>x.volume)),volRatio=volBase>0?last.volume/volBase:0;
 const bullishSweep=last.low<priorLow&&last.close>priorLow&&last.close>last.open&&closePos>=.65;
 const bearishSweep=last.high>priorHigh&&last.close<priorHigh&&last.close<last.open&&closePos<=.35;
 const bullishBreak=last.close>priorHigh&&last.close>last.open&&closePos>=.72&&bodyRatio>=.45&&volRatio>=1.1;
 const bearishBreak=last.close<priorLow&&last.close<last.open&&closePos<=.28&&bodyRatio>=.45&&volRatio>=1.1;
 let score=0;
 // Higher-timeframe direction is the anchor; lower-timeframe evidence times the entry.
 if(up5)score+=.8;else if(down5)score-=.8;
 if(up15)score+=1.0;else if(down15)score-=1.0;
 if(one.ema9>one.ema21&&three.ema9>three.ema21)score+=.35;
 else if(one.ema9<one.ema21&&three.ema9<three.ema21)score-=.35;
 score+=Math.max(-.65,Math.min(.65,r5/.06));
 score+=Math.max(-.75,Math.min(.75,r15/.12));
 if(mac?.histogram>0)score+=.3;else if(mac?.histogram<0)score-=.3;
 if(higherHighs&&higherLows)score+=.45;else if(lowerHighs&&lowerLows)score-=.45;
 if(bullishBreak)score+=.55;if(bearishBreak)score-=.55;
 if(bullishSweep)score+=.75;if(bearishSweep)score-=.75;
 if(volRatio>=1.1&&last.close>last.open)score+=.15;
 else if(volRatio>=1.1&&last.close<last.open)score-=.15;
 // Avoid chasing a move that is already stretched; RSI is a penalty, not a direction signal.
 if(r!==null&&r>=78&&score>0)score-=.35;
 if(r!==null&&r<=22&&score<0)score+=.35;
 score=Number(score.toFixed(3));
 const alignedUp=up5&&up15,alignedDown=down5&&down15;
 let direction="WAIT";
 if(score>=1.35&&(alignedUp||bullishSweep&&score>=1.8))direction="UP";
 if(score<=-1.35&&(alignedDown||bearishSweep&&score<=-1.8))direction="DOWN";
 const trigger=direction==="UP"?(bullishBreak?last.close:priorHigh):direction==="DOWN"?(bearishBreak?last.close:priorLow):null;
 const invalidation=direction==="UP"?Math.min(last.low,prev?.low??last.low):direction==="DOWN"?Math.max(last.high,prev?.high??last.high):null;
 const triggered=direction==="UP"?last.close>priorHigh:direction==="DOWN"?last.close<priorLow:false;
 return {direction,score,setup:direction==="WAIT"?"NO_EDGE":triggered?"BREAK_CONFIRMED":"WATCH_TRIGGER",trigger,invalidation,triggered,volume_ratio:Number(volRatio.toFixed(3)),roc_5m_pct:Number(r5.toFixed(5)),roc_15m_pct:Number(r15.toFixed(5)),rsi:r,trend_5m:up5?"UP":down5?"DOWN":"FLAT",trend_15m:up15?"UP":down15?"DOWN":"FLAT",structure:higherHighs&&higherLows?"HIGHER_HIGHS_LOWS":lowerHighs&&lowerLows?"LOWER_HIGHS_LOWS":"MIXED",reason:"Experimental score from completed 1m/3m/5m/15m candles, normalized momentum, structure, breakout/sweep behavior, volume and exhaustion checks. Score is not a probability."};
}
function backtest15m(candles=[]){
 const clean=candles.filter(c=>[c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close)&&c.low>0&&c.volume>=0).sort((a,b)=>a.time-b.time).filter((c,i,a)=>i===0||c.time>a[i-1].time);
 const windows=[],trades=[],strictDownTrades=[],indicatorObservations=[],start=240;
 for(let i=start;i<clean.length-15;i+=15){
  const prefix=clean.slice(Math.max(0,i-359),i+1),now=clean[i].time+60000,read=predictiveRead(prefix,now,now+900000),signal=analyzeMarket({candles:prefix,now,market:{ticker:"KXBTC15M-BACKTEST",open_time:new Date(clean[i].time).toISOString(),close_time:new Date(now+900000).toISOString()}});
  const entry=clean[i].close,exit=clean[i+15].close,movePct=(exit/entry-1)*100,atrAtEntry=atr(prefix,14),flatBandPct=Math.max(.02,atrAtEntry&&entry>0?(atrAtEntry/entry)*100*.15:.02),outcome=Math.abs(movePct)<=flatBandPct?"FLAT":movePct>0?"UP":"DOWN";const candleModel=candleModelRead(prefix,now);
  const direction=["UP","DOWN"].includes(signal.direction)?signal.direction:"WAIT",won=direction==="WAIT"||outcome==="FLAT"?null:direction===outcome;
  const momentumMove=clean[i].close/clean[Math.max(0,i-5)].close-1,baselineDirection=Math.abs(momentumMove)<.00005?"WAIT":momentumMove>0?"UP":"DOWN",baselineWon=baselineDirection==="WAIT"||outcome==="FLAT"?null:baselineDirection===outcome;
  const m=signal.metrics||{},flags=(up,down)=>typeof up==="boolean"&&typeof down==="boolean"?{up,down}:null,cmp=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?flags(a>b,a<b):null,evidence=(prefix,items)=>Array.isArray(items)?items.some(x=>typeof x==="string"&&x.startsWith(prefix)):null;
  const corrected=signal.corrected_structure_diagnostics;
  const indicator_states={divergence:flags(m.divergence?.bullish,m.divergence?.bearish),retest:flags(m.up_retest,m.down_retest),corrected_divergence_research:corrected?.available?flags(corrected.pivot_divergence?.bullish,corrected.pivot_divergence?.bearish):null,corrected_retest_research:corrected?.available?flags(corrected.retest?.upRetest,corrected.retest?.downRetest):null,fakeout:flags(m.down_fakeout,m.up_fakeout),supply_demand:typeof m.demand_zone_state==="string"&&typeof m.supply_zone_state==="string"?flags(m.demand_zone_state==="HELD"||m.supply_zone_state==="BROKEN_WITH_VOLUME",m.supply_zone_state==="HELD"||m.demand_zone_state==="BROKEN_WITH_VOLUME"):null,breakout:flags(evidence("Completed 1m candle closed above",signal.bullish_evidence),evidence("Completed 1m candle closed below",signal.bearish_evidence)),sweep:flags(evidence("Price swept the prior range low",signal.bullish_evidence),evidence("Price swept the prior range high",signal.bearish_evidence)),early_gate:flags(m.up_early?.eligible,m.down_early?.eligible),ema1:cmp(m.ema9_1m,m.ema21_1m),ema3:cmp(m.ema9_3m,m.ema21_3m),ema5:cmp(m.ema9_5m,m.ema21_5m),ema15:cmp(m.ema9_15m,m.ema21_15m),macd:cmp(m.macd_1m?.histogram,0),rsi1:cmp(m.rsi_1m,50),rsi5:cmp(m.rsi_5m,50),roc3:cmp(read.roc_3m_pct,0),roc5:cmp(read.roc_5m_pct,0)};
  const indicator_inputs={atr_1m:Number.isFinite(m.atr_1m),volume_ratio:Number.isFinite(m.volume_ratio),strict_down_gate:typeof m.down_shadow?.eligible==="boolean",failed_breakdown_reclaim:typeof m.failed_breakdown_reclaim?.eligible==="boolean"};
  const indicator_one_sided={strict_down_gate:typeof m.down_shadow?.eligible==="boolean"?m.down_shadow.eligible:null,failed_breakdown_reclaim:typeof m.failed_breakdown_reclaim?.eligible==="boolean"?m.failed_breakdown_reclaim.eligible:null};
  indicatorObservations.push({indicator_states,indicator_inputs,indicator_one_sided});
  const row={index:windows.length,direction,outcome,candle_model_direction:candleModel.direction,candle_model_score:candleModel.score,candle_model_setup:candleModel.setup,candle_model_triggered:candleModel.triggered??false,move_pct:Number(movePct.toFixed(5)),flat_band_pct:Number(flatBandPct.toFixed(5)),forecast_bias:read.bias,short_term_bias:read.short_term_bias||"NEUTRAL",momentum_5m_pct:Number((momentumMove*100).toFixed(5)),roc_3m_pct:read.roc_3m_pct,roc_5m_pct:read.roc_5m_pct,ema1_bias:signal.metrics?.ema9_1m>signal.metrics?.ema21_1m?"UP":signal.metrics?.ema9_1m<signal.metrics?.ema21_1m?"DOWN":"NEUTRAL",ema5_bias:signal.metrics?.ema9_5m>signal.metrics?.ema21_5m?"UP":signal.metrics?.ema9_5m<signal.metrics?.ema21_5m?"DOWN":"NEUTRAL",macd_histogram:signal.metrics?.macd_1m?.histogram??null,volume_ratio:signal.metrics?.volume_ratio??null,rsi_1m:signal.metrics?.rsi_1m??null,entry_time:new Date(clean[i].time).toISOString(),entry_price:entry,exit_price:exit,won,baseline_direction:baselineDirection,baseline_won:baselineWon};
  windows.push(row);if(direction!=="WAIT")trades.push(row);if(direction==="DOWN")strictDownTrades.push(row);
 }
 const summarize=rows=>{const wins=rows.filter(t=>t.won===true).length,losses=rows.filter(t=>t.won===false).length,up=rows.filter(t=>t.direction==="UP"),down=rows.filter(t=>t.direction==="DOWN"),scoredUp=up.filter(t=>t.won!==null),scoredDown=down.filter(t=>t.won!==null),returns=rows.filter(t=>t.won!==null).map(t=>t.direction==="UP"?t.move_pct:-t.move_pct),positive=returns.filter(v=>v>0).reduce((a,v)=>a+v,0),negative=Math.abs(returns.filter(v=>v<0).reduce((a,v)=>a+v,0));let equity=0,peak=0,maxDrawdown=0;for(const v of returns){equity+=v;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);}return {sample_size:rows.length,wins,losses,scored_calls:wins+losses,flat_calls:rows.length-wins-losses,accuracy:wins+losses?wins/(wins+losses):null,up_calls:up.length,down_calls:down.length,up_scored_calls:scoredUp.length,down_scored_calls:scoredDown.length,up_flat_calls:up.length-scoredUp.length,down_flat_calls:down.length-scoredDown.length,up_accuracy:scoredUp.length?scoredUp.filter(t=>t.won===true).length/scoredUp.length:null,down_accuracy:scoredDown.length?scoredDown.filter(t=>t.won===true).length/scoredDown.length:null,average_signed_move_pct:returns.length?mean(returns):null,profit_factor:negative>0?positive/negative:null,max_drawdown_pct:maxDrawdown};};
 const coverage=rows=>{const calls=rows.filter(t=>t.direction!=="WAIT"),directional=rows.filter(t=>t.outcome!=="FLAT"),correct=calls.filter(t=>t.won===true).length,incorrect=calls.filter(t=>t.won===false).length,missed=rows.filter(t=>t.direction==="WAIT"&&t.outcome!=="FLAT").length;return {total_windows:rows.length,wait_windows:rows.length-calls.length,coverage:rows.length?calls.length/rows.length:null,directional_windows:directional.length,correct_calls:correct,incorrect_calls:incorrect,missed_directional_windows:missed,directional_recall:directional.length?correct/directional.length:null,opportunity_coverage:directional.length?(directional.length-missed)/directional.length:null,call_precision:correct+incorrect?correct/(correct+incorrect):null,up_calls:calls.filter(t=>t.direction==="UP").length,down_calls:calls.filter(t=>t.direction==="DOWN").length,up_misses:rows.filter(t=>t.direction==="WAIT"&&t.outcome==="UP").length,down_misses:rows.filter(t=>t.direction==="WAIT"&&t.outcome==="DOWN").length,flat_calls:calls.filter(t=>t.outcome==="FLAT").length};};
 const ACTIVATION_MIN=200,activationStatus=(valid,active)=>valid<ACTIVATION_MIN?"INSUFFICIENT_SAMPLE":active===0?"ZERO_ACTIVATION_REVIEW":"OBSERVED_ACTIVATION";
 const activation=Object.fromEntries(["divergence","retest","corrected_divergence_research","corrected_retest_research","fakeout","supply_demand","breakout","sweep","early_gate","ema1","ema3","ema5","ema15","macd","rsi1","rsi5","roc3","roc5"].map(k=>{const a=indicatorObservations.map(r=>r.indicator_states[k]).filter(Boolean),up=a.filter(x=>x.up).length,down=a.filter(x=>x.down).length,both=a.filter(x=>x.up&&x.down).length,neutral=a.length-up-down+both;return [k,{observed_windows:windows.length,valid_windows:a.length,missing_windows:windows.length-a.length,up_activations:up,down_activations:down,conflicting_activations:both,neutral_windows:neutral,up_status:activationStatus(a.length,up),down_status:activationStatus(a.length,down),status:activationStatus(a.length,up+down-both)}];}));
 const oneSidedActivation=Object.fromEntries(["strict_down_gate","failed_breakdown_reclaim"].map(k=>{const values=indicatorObservations.map(r=>r.indicator_one_sided[k]).filter(x=>typeof x==="boolean"),active=values.filter(Boolean).length;return [k,{observed_windows:windows.length,valid_windows:values.length,missing_windows:windows.length-values.length,activations:active,neutral_windows:values.length-active,status:activationStatus(values.length,active)}];}));
 const inputAvailability=Object.fromEntries(["atr_1m","volume_ratio"].map(k=>{const valid=indicatorObservations.filter(r=>r.indicator_inputs[k]).length;return [k,{observed_windows:windows.length,valid_windows:valid,missing_windows:windows.length-valid,status:valid<ACTIVATION_MIN?"INSUFFICIENT_SAMPLE":"OBSERVED_INPUTS"}];}));
 const split=Math.floor(windows.length*.7),ins=windows.slice(0,split),oos=windows.slice(split),called=rows=>rows.filter(t=>t.direction!=="WAIT"),baseRows=rows=>rows.filter(t=>t.baseline_direction!=="WAIT").map(t=>({...t,direction:t.baseline_direction,won:t.baseline_won})),baseCoverage=rows=>coverage(rows.map(t=>({...t,direction:t.baseline_direction,won:t.baseline_won})));
 const allTrades=called(windows),inTrades=called(ins),outTrades=called(oos);
 const biasRows=(rows,key)=>rows.map(t=>{const d=["UP","DOWN"].includes(t[key])?t[key]:"WAIT";return {...t,direction:d,won:d==="WAIT"||t.outcome==="FLAT"?null:d===t.outcome};});
 const forecastRows=biasRows(windows,"forecast_bias"),shortRows=biasRows(windows,"short_term_bias"),forecastOut=biasRows(oos,"forecast_bias"),shortOut=biasRows(oos,"short_term_bias");
 const momentumThresholdSweep=[.005,.01,.02,.03,.05,.08].map(threshold=>{const rows=windows.map(t=>{const d=Math.abs(t.momentum_5m_pct)>=threshold?(t.momentum_5m_pct>0?"UP":"DOWN"):"WAIT";return {...t,direction:d,won:d==="WAIT"||t.outcome==="FLAT"?null:d===t.outcome};}),trainRows=rows.slice(0,split),testRows=rows.slice(split);return {threshold_pct:threshold,...summarize(called(rows)),coverage:coverage(rows),in_sample:{...summarize(called(trainRows)),coverage:coverage(trainRows)},out_of_sample:{...summarize(called(testRows)),coverage:coverage(testRows)}};});
 const confirmedMomentumSweep=[.005,.01,.02,.03,.05].map(threshold=>{const rows=windows.map(t=>{const d=Math.abs(t.momentum_5m_pct)>=threshold?(t.momentum_5m_pct>0?"UP":"DOWN"):"WAIT",confirmed=d!=="WAIT"&&t.ema1_bias===d&&Number.isFinite(t.macd_histogram)&&(d==="UP"?t.macd_histogram>0:t.macd_histogram<0)&&t.volume_ratio>=.65,direction=confirmed?d:"WAIT";return {...t,direction,won:direction==="WAIT"||t.outcome==="FLAT"?null:direction===t.outcome};}),trainRows=rows.slice(0,split),testRows=rows.slice(split);return {threshold_pct:threshold,...summarize(called(rows)),coverage:coverage(rows),in_sample:{...summarize(called(trainRows)),coverage:coverage(trainRows)},out_of_sample:{...summarize(called(testRows)),coverage:coverage(testRows)}};});
 const modelRows=rows=>rows.map(t=>({...t,direction:t.candle_model_direction,won:t.candle_model_direction==="WAIT"||t.outcome==="FLAT"?null:t.candle_model_direction===t.outcome}));const modelAll=modelRows(windows),modelIn=modelRows(ins),modelOut=modelRows(oos),modelCalls=rows=>rows.filter(t=>t.direction!=="WAIT");
 return {type:"15-minute BTC spot-direction proxy",indicator_activation:{method:"Candle-only diagnostic; counts conditions or inputs, not standalone accuracy. Zero after adequate samples is a review flag, not by itself proof of a fault.",minimum_valid_windows:ACTIVATION_MIN,legacy_structure_status:"Legacy divergence/retest are unreachable; corrected research conditions are reported separately and do not affect trading decisions.",directional:activation,one_sided:oneSidedActivation,input_availability:inputAvailability},experimental_candle_model:{status:"SHADOW_ONLY_NOT_USED_FOR_LIVE_ENTRIES",method:"Completed-candle multi-timeframe trend + normalized 5m/15m momentum + market structure + volume-confirmed breakout/sweep + exhaustion penalty; score is not a probability.",...summarize(modelCalls(modelAll)),coverage:coverage(modelAll),in_sample:{...summarize(modelCalls(modelIn)),coverage:coverage(modelIn)},out_of_sample:{...summarize(modelCalls(modelOut)),coverage:coverage(modelOut)},calls:modelCalls(modelAll).map(t=>({entry_time:t.entry_time,direction:t.direction,outcome:t.outcome,score:t.candle_model_score,setup:t.candle_model_setup,triggered:t.candle_model_triggered,won:t.won}))},...summarize(allTrades),total_windows:windows.length,coverage:coverage(windows),coverage_in_sample:coverage(ins),coverage_out_of_sample:coverage(oos),in_sample:summarize(inTrades),out_of_sample:summarize(outTrades),bias_comparison:{method:"Forecast layers are measured separately across the same complete 15-minute sample; these are watch signals, not automatically executable trades.",full_window_forecast:{...summarize(called(forecastRows)),coverage:coverage(forecastRows),out_of_sample:{...summarize(called(forecastOut)),coverage:coverage(forecastOut)}},short_term_bias:{...summarize(called(shortRows)),coverage:coverage(shortRows),out_of_sample:{...summarize(called(shortOut)),coverage:coverage(shortOut)}}},momentum_threshold_sweep:momentumThresholdSweep,confirmed_momentum_sweep:confirmedMomentumSweep,strict_down_shadow:{method:"Current DOWN gate measured on every test window, including WAIT abstentions; same chronological boundary as other candidates.",...summarize(strictDownTrades),in_sample:summarize(ins.filter(t=>t.direction==="DOWN")),out_of_sample:summarize(oos.filter(t=>t.direction==="DOWN")),coverage:coverage(windows.map(t=>({...t,direction:t.direction==="DOWN"?"DOWN":"WAIT",won:t.direction==="DOWN"?t.won:null})))},out_of_sample_method:"Chronological final 30% of all eligible 15-minute windows, including WAIT abstentions.",baseline_comparison:{method:"Same all-window sample; baseline is prior 5-minute BTC momentum with WAIT for near-flat momentum.",candidate:summarize(allTrades),baseline:summarize(baseRows(windows)),candidate_coverage:coverage(windows),baseline_coverage:baseCoverage(windows),out_of_sample:{candidate:summarize(outTrades),baseline:summarize(baseRows(oos)),candidate_coverage:coverage(oos),baseline_coverage:baseCoverage(oos)}},
 lookahead_minutes:15,overlap:"Non-overlapping 15-minute test windows",outcome_deadband:"FLAT if absolute 15m spot move is no greater than max(0.02%, 0.15 x entry ATR as a percent of price); reported per window. FLAT calls are counted separately and excluded from overall and per-side directional accuracy.",trades,windows,limitations:["Spot-price direction only; not Kalshi contract settlement or payout P/L.","No historical Kalshi entry quotes, spreads, fees, slippage, or fill simulation.","The chronological 70/30 split includes every eligible window, including WAIT abstentions.","The outcome deadband is a proxy and should be sensitivity-tested before using accuracy as a decision threshold.","A proxy win does not establish that an UP/DOWN contract would have been profitable at its actual entry price."]};
}
// Presentation-only fallback for an abstaining strict forecast. Never feed this into
// entry decisions, the official settlement forecast, locks or historical scoring.
// Reuse the existing signed evidence threshold; require independent spot feeds,
// strike position, and the live two-sided Kalshi book to agree with the chart.
function directionalLean({forecast,market,orderbook,now,ageMs,spotFeedCount,spotSpreadPct,strikeDistancePct,spotValues}){
 const unavailable=reason=>({direction:null,strength:"LOW",reason,basis:"UNCONFIRMED_CONTEXT_ONLY",evidence_score:Number.isFinite(forecast?.score)?forecast.score:null});
 if(["UP","DOWN"].includes(forecast?.bias))return unavailable("Confirmed technical forecast already displayed.");
 const op=Date.parse(market?.open_time||""),cl=Date.parse(market?.close_time||"");
 if(!/^KXBTC15M-[A-Z0-9-]+$/.test(market?.ticker||"")||cl-op!==900000||now<op||now>=cl)return unavailable("No verified active 15-minute contract.");
 if(!Number.isFinite(ageMs)||ageMs>90000||spotFeedCount<2||!Number.isFinite(spotSpreadPct)||spotSpreadPct>.35)return unavailable("Fresh completed candles and two agreeing independent spot feeds are required for a directional lean.");
 const score=forecast?.score;
 if(!Number.isFinite(score)||Math.abs(score)<1.45)return unavailable("Chart evidence is mixed or too weak to identify a stronger side.");
 const side=score>0?"UP":"DOWN",opposite=side==="UP"?"DOWN":"UP";
 if(forecast?.short_term_bias===opposite||forecast?.live_bias===opposite)return unavailable("Short-term or live spot pressure conflicts with the chart's signed evidence.");
 const strike=Number(market.floor_strike??market.cap_strike);
 if(!Number.isFinite(strike)||strike<=0||!Number.isFinite(strikeDistancePct)||strikeDistancePct===0||(strikeDistancePct>0)!==(side==="UP")||!spotValues.every(price=>side==="UP"?price>strike:price<strike))return unavailable("Completed and current independent spot prices relative to the strike do not all support the chart's stronger side.");
 // orderbook asks are freshly derived from the opposite executable best bid;
 // a missing side, crossed book, or spread straddling 50c is inconclusive.
 const ask=orderbook?.yes_ask,noAsk=orderbook?.no_ask;
 if(!Number.isFinite(ask)||!Number.isFinite(noAsk)||ask<=0||ask>=1||noAsk<=0||noAsk>=1||!Number.isFinite(orderbook?.yes_bid_size)||!Number.isFinite(orderbook?.no_bid_size)||!(orderbook.yes_bid_size>0)||!(orderbook.no_bid_size>0))return unavailable("A fresh two-sided Kalshi book is unavailable.");
 const bid=1-noAsk;
 if(bid>ask+1e-9)return unavailable("The live Kalshi book is crossed.");
 if((side==="UP"&&bid<=.5)||(side==="DOWN"&&ask>=.5))return unavailable("Kalshi's quote does not independently support the stronger chart side.");
 return {direction:side,strength:"LOW",basis:"UNCONFIRMED_CONTEXT_ONLY",evidence_score:score,reason:side+" has stronger chart evidence, spot is on the corresponding side of the strike, and the live Kalshi book agrees. Strict 15-minute confirmation is still missing; this is not a confirmed forecast, settlement probability or BUY."};
}
function analyzeMarket({candles=[],market=null,now=Date.now(),orderbook=null,spotFeeds=null}={}){
 const sorted=candles.filter(c=>[c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)&&c.time+60000<=now&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close)&&c.low>0&&c.volume>=0).sort((a,b)=>a.time-b.time);
 const clean=sorted.filter((c,i)=>i===0||c.time>sorted[i-1].time);
 const wait=(reason,extra={})=>({direction:"WAIT",setup:"NONE",confidence:null,confidence_type:"not_available",reasons:[reason],forecast:{bias:"NEUTRAL",strength:"LOW",reason,directional_lean:{direction:null,strength:"LOW",basis:"UNCONFIRMED_CONTEXT_ONLY",evidence_score:null,reason}},data_points:clean.length,main:{direction:"WAIT"},scalp:{direction:"WAIT",setup:"NONE"},executable:false,mode:"PAPER_ONLY",...extra});
 if(clean.length<330)return wait("Insufficient clean candle history; at least 330 completed 1-minute candles are required for a stable 15-minute chart forecast.");
 const last=clean.at(-1),ageMs=now-(last.time+60000),gaps=clean.slice(1).filter((c,i)=>c.time-clean[i].time>90000).length;
 if(ageMs>150000)return wait("Latest completed candle is stale; directional signals are disabled.",{data_quality:{candle_age_seconds:Math.round(ageMs/1000),gaps}});
 if(gaps>Math.max(8,Math.floor(clean.length*.08)))return wait("Candle history contains too many missing intervals; directional signals are disabled.",{data_quality:{candle_age_seconds:Math.round(ageMs/1000),gaps}});
 const one=frame(clean),three=frame(aggregate(clean,3,now)),five=frame(aggregate(clean,5,now)),fifteen=frame(aggregate(clean,15,now),21);
 if(!one.last||!three.last||!five.last||!fifteen.last||![one.ema21,three.ema21,five.ema21,fifteen.ema21].every(Number.isFinite))return wait("Insufficient completed candles for 1m/3m/5m/15m analysis.");
 const prev=one.candles.at(-2),prior=one.candles.slice(-11,-1),priorHigh=Math.max(...prior.map(x=>x.high)),priorLow=Math.min(...prior.map(x=>x.low)),volBase=mean(one.candles.slice(-21,-1).map(x=>x.volume)),volRatio=volBase>0?last.volume/volBase:null;
 const upFrames=[one,three,five,fifteen].filter(f=>f.ema9>f.ema21).length,downFrames=[one,three,five,fifteen].filter(f=>f.ema9<f.ema21).length;
 const upTrend=upFrames>=3,downTrend=downFrames>=3,mac=macd(one.candles.map(c=>c.close)),r1=one.rsi,r5=five.rsi,div=divergence(one.candles),supplyDemand=zones(five.candles);
 const range=Math.max(last.high-last.low,1e-9),body=Math.abs(last.close-last.open),closePosition=(last.close-last.low)/range,bodyRatio=body/range;
 const upBreak=last.close>priorHigh&&last.close>last.open&&closePosition>=.75&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const downBreak=last.close<priorLow&&last.close<last.open&&closePosition<=.25&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const upSweep=last.low<priorLow&&last.close>priorLow&&last.close>last.open&&closePosition>=.65;
 const downSweep=last.high>priorHigh&&last.close<priorHigh&&last.close<last.open&&closePosition<=.35;
 const upFakeout=last.high>priorHigh&&last.close<priorHigh;
 const downFakeout=last.low<priorLow&&last.close>priorLow;
 const upRetest=!!prev&&prev.close>priorHigh&&last.low<=priorHigh&&last.close>priorHigh;
 const downRetest=!!prev&&prev.close<priorLow&&last.high>=priorLow&&last.close<priorLow;
 const closeTime=market?.close_time?Date.parse(market.close_time):null,seconds=Number.isFinite(closeTime)?Math.max(0,Math.floor((closeTime-now)/1000)):null;
 const forecast=predictiveRead(clean,now,Number.isFinite(closeTime)?closeTime:null,Number(market?.floor_strike??market?.cap_strike),market?.open_time?Date.parse(market.open_time):null);
 // Live spot pressure is displayed separately from confirmed-candle entry.
 // It can refresh the watch direction sooner, but never approves an entry.
 const liveSpotPrices=[spotFeeds?.binance,spotFeeds?.coinbase,spotFeeds?.kraken].filter(x=>x?.ok&&Number.isFinite(x.price)&&x.price>0).map(x=>x.price).sort((a,b)=>a-b);
 const liveSpot=liveSpotPrices.length?liveSpotPrices[Math.floor(liveSpotPrices.length/2)]:null;
 const liveMovePct=liveSpot!==null?(liveSpot/last.close-1)*100:null;
 const liveThresholdPct=.04;
 const liveUpVotes=liveSpotPrices.filter(p=>(p/last.close-1)*100>=liveThresholdPct).length;
 const liveDownVotes=liveSpotPrices.filter(p=>(p/last.close-1)*100<=-liveThresholdPct).length;
 const liveBias=liveUpVotes>=2?"UP":liveDownVotes>=2?"DOWN":null;
 forecast.live_price=liveSpot;
 forecast.live_move_pct=liveMovePct===null?null:Number(liveMovePct.toFixed(4));
 forecast.live_bias=liveBias;
 forecast.live_pressure=liveBias?(liveBias+" pressure confirmed by "+Math.max(liveUpVotes,liveDownVotes)+" live spot feeds; entry still requires a completed 1m candle and Kalshi checks."):"No decisive live spot pressure; use the completed-candle forecast.";
 // Live spot pressure is diagnostic only; it cannot change the 15-minute forecast direction.
 const nearestZone=(type)=>supplyDemand.filter(z=>z.type===type).sort((a,b)=>{const da=last.close<a.low?a.low-last.close:last.close>a.high?last.close-a.high:0;const db=last.close<b.low?b.low-last.close:last.close>b.high?last.close-b.high:0;return da-db;})[0]||null;
 const demandZone=nearestZone("DEMAND"),supplyZone=nearestZone("SUPPLY");
 const zoneTouched=z=>!!z&&last.low<=z.high&&last.high>=z.low;
 const demandHold=zoneTouched(demandZone)&&last.close>last.open&&last.close>=demandZone.high&&closePosition>=.6&&volRatio!==null&&volRatio>=.85;
 const supplyHold=zoneTouched(supplyZone)&&last.close<last.open&&last.close<=supplyZone.low&&closePosition<=.4&&volRatio!==null&&volRatio>=.85;
 const supplyBreak=!!supplyZone&&last.close>supplyZone.high&&last.close>last.open&&closePosition>=.7&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const demandBreak=!!demandZone&&last.close<demandZone.low&&last.close<last.open&&closePosition<=.3&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const reasons=[],bull=[],bear=[];let direction="WAIT",setup="NONE",score=0;
 if(upTrend)bull.push(upFrames+" of 4 completed timeframes have EMA9 above EMA21.");
 if(downTrend)bear.push(downFrames+" of 4 completed timeframes have EMA9 below EMA21.");
 if(demandHold)bull.push("5m demand zone held: price touched the zone and closed bullishly back above its upper edge with volume participation.");
 if(supplyHold)bear.push("5m supply zone held: price touched the zone and closed bearishly below its lower edge with volume participation.");
 if(supplyBreak)bull.push("5m supply zone broken upward with a strong bullish close and at least 1.35x volume; broken supply may act as demand on retest.");
 if(demandBreak)bear.push("5m demand zone broken downward with a strong bearish close and at least 1.35x volume; broken demand may act as supply on retest.");
 if(mac?.histogram>0)bull.push("1m MACD histogram is positive.");if(mac?.histogram<0)bear.push("1m MACD histogram is negative.");
 if(div.bullish)bull.push("Bullish RSI divergence is present (not a trigger by itself).");if(div.bearish)bear.push("Bearish RSI divergence is present (not a trigger by itself).");
 if(upBreak)bull.push("Completed 1m candle closed above the prior 10-candle high with strong body and at least 1.35x volume.");if(downBreak)bear.push("Completed 1m candle closed below the prior 10-candle low with strong body and at least 1.35x volume.");
 if(upSweep)bull.push("Price swept the prior range low and reclaimed it with a strong close.");if(downSweep)bear.push("Price swept the prior range high and rejected it with a strong close.");
 if(upFakeout)bear.push("Failed upside breakout: price traded above the prior range high but closed back below it.");
 if(downFakeout)bull.push("Failed downside breakout: price traded below the prior range low but closed back above it.");
 if(upRetest)bull.push("Upside breakout retest held the prior range high on a completed 1m candle.");
 if(downRetest)bear.push("Downside breakdown retest rejected the prior range low on a completed 1m candle.");
 if(r1!==null&&r1>=75)bull.push("1m RSI is overbought; long entries are blocked.");if(r1!==null&&r1<=25)bear.push("1m RSI is oversold; short entries are blocked.");
 const bullishConfirm=upTrend&&(upBreak||supplyBreak)&&mac?.histogram>0&&r1>30&&r1<75;
 const earlyBull=upFrames>=3&&five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21&&one.last.close>one.ema9&&mac?.histogram>0&&r1>=42&&r1<=70&&volRatio!==null&&volRatio>=.85;
 const developingBull=upFrames>=2&&five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21&&last.close>one.ema9&&last.close>last.open&&closePosition>=.55&&mac?.histogram>0&&r1!==null&&r1>=40&&r1<=72&&volRatio!==null&&volRatio>=.65&&!div.bearish;
 const bearishPullbackReject=!!prev&&prev.high>=one.ema9&&last.close<one.ema9&&last.close<last.open&&last.close<prev.close&&closePosition<=.45;
 const earlyBear=downFrames>=3&&five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21&&one.last.close<one.ema9&&mac?.histogram<0&&r1!==null&&r1>=30&&r1<=58&&volRatio!==null&&volRatio>=.85&&!div.bullish&&!upFakeout&&(supplyHold||demandBreak||downBreak||downRetest||bearishPullbackReject||!zoneTouched(demandZone));
 const developingBear=downFrames>=2&&five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21&&last.close<one.ema9&&last.close<last.open&&closePosition<=.45&&mac?.histogram<0&&r1!==null&&r1>=28&&r1<=60&&volRatio!==null&&volRatio>=.65&&!div.bullish;
 const failedBreakdownReclaim=downFakeout&&last.close>last.open&&closePosition>=.65&&last.close>one.ema9&&mac?.histogram>0&&r1!==null&&r1>=35&&r1<=72&&volRatio!==null&&volRatio>=.65;
 const bullReversal=(upSweep&&one.ema9>one.ema21&&three.ema9>three.ema21&&mac?.histogram>0&&r1>35&&r1<70)||failedBreakdownReclaim;
 const downTrigger=downBreak||downRetest||(upFakeout&&last.close<last.open&&closePosition<=.35);
 const downShadowChecks={local_trend:one.ema9<one.ema21&&three.ema9<three.ema21,higher_timeframe_alignment:five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21,price_below_ema:last.close<one.ema9,negative_macd:mac?.histogram<0,rsi_not_exhausted:r1!==null&&r1>=25&&r1<=62,five_minute_rsi_bearish:r5!==null&&r5<55,volume_confirmed:volRatio!==null&&volRatio>=.85,structure_confirmed:downBreak||downRetest||bearishPullbackReject,no_bullish_divergence:!div.bullish,no_failed_breakdown:!downFakeout};
 const downShadow={eligible:Object.values(downShadowChecks).every(Boolean),checks:downShadowChecks,trigger:downBreak?"VOLUME_BREAKDOWN":downRetest?"BREAKDOWN_RETEST":upFakeout?"FAILED_UPSIDE_BREAKOUT":"NONE",reason:Object.entries(downShadowChecks).filter(([,ok])=>!ok).map(([key])=>key.replaceAll("_"," ")).join(", ")||"All stricter DOWN conditions passed."};
 const bearishConfirm=downShadow.eligible&&(downBreak||demandBreak);
 const bearReversal=downShadow.eligible&&(downRetest||upFakeout||bearishPullbackReject);
 if(bullishConfirm){direction="UP";setup="CONFIRMED CONTINUATION";score=75+(upFrames===4?10:0)+(volRatio>=1.8?5:0)+(r5>50?5:0);}
 else if(bearishConfirm){direction="DOWN";setup="CONFIRMED CONTINUATION";score=75+(downFrames===4?10:0)+(volRatio>=1.8?5:0)+(r5<50?5:0);}
 else if(bullReversal||(demandHold&&upFrames>=2&&mac?.histogram>0&&r1>35&&r1<70)){direction="UP";setup="CONFIRMED RECLAIM";score=65+(upFrames>=3?10:0)+(r5>50?5:0);}
 else if(bearReversal||(supplyHold&&downFrames>=2&&mac?.histogram<0&&r1>=30&&r1<=65)){direction="DOWN";setup="CONFIRMED REJECTION";score=65+(downFrames===4?10:0)+(r5<50?5:0);}
 else if(earlyBear||developingBear){direction="DOWN";setup=earlyBear?"EARLY CONTINUATION":"DEVELOPING CONTINUATION";score=earlyBear?55+(downFrames===4?5:0)+(r5<50?5:0):52+(r5<50?3:0);reasons.push(earlyBear?"Provisional DOWN setup: 3+ timeframe alignment, bearish 5m/15m trend, negative MACD, non-exhausted RSI and volume support.":"Developing DOWN setup: 5m/15m trend alignment, bearish 1m close, negative MACD, non-exhausted RSI and at least 0.65x volume; monitor the next candle for continuation.");}
 else if(earlyBull||developingBull){direction="UP";setup=earlyBull?"EARLY CONTINUATION":"DEVELOPING CONTINUATION";score=earlyBull?55+(upFrames===4?5:0)+(r5>50?5:0):52+(r5>50?3:0);reasons.push(earlyBull?"Provisional UP setup: 3+ timeframe alignment, positive MACD and price holding above 1m EMA9; breakout confirmation is not present.":"Developing UP setup: 5m/15m trend alignment, bullish 1m close, positive MACD, non-exhausted RSI and at least 0.65x volume; monitor the next candle for continuation.");}
 else reasons.push("No setup passed directional and momentum checks.");
 // The 15-minute forecast is context only. It must never keep a BUY active
 // after the live entry setup loses its candle/structure confirmation.
 if(direction==="UP"&&!((bullishConfirm||bullReversal||earlyBull||developingBull))){direction="WAIT";setup="NONE";score=0;reasons.push("UP entry expired: the live bullish setup is no longer confirmed.");}
 if(direction==="DOWN"&&!((bearishConfirm||bearReversal||earlyBear||developingBear||(supplyHold&&downFrames>=2&&mac?.histogram<0&&r1>=30&&r1<=65)))){direction="WAIT";setup="NONE";score=0;reasons.push("DOWN entry expired: bearish continuation or supply-rejection confirmation is no longer valid.");}
 if(seconds!==null&&seconds<=60){direction="WAIT";setup="NONE";score=0;reasons.push("Main entry blocked: 60 seconds or less remain.");}
 const nearestZoneByDistance=(type)=>supplyDemand.filter(z=>z.type===type).sort((a,b)=>Math.abs((a.low+a.high)/2-last.close)-Math.abs((b.low+b.high)/2-last.close))[0]||null;
 const nearestDemand=nearestZoneByDistance("DEMAND"),nearestSupply=nearestZoneByDistance("SUPPLY");
 const contractOpen=market?.open_time?Date.parse(market.open_time):null;
 const windowOpenCandle=Number.isFinite(contractOpen)?clean.find(c=>c.time<=contractOpen&&c.time+60000>contractOpen)||clean.find(c=>c.time>=contractOpen&&c.time<contractOpen+60000):null;
 const windowOpenPrice=windowOpenCandle?.open??null;
 // Scalp is a separate short-horizon read. Confirm reversals with structure,
 // candle close, EMA reclaim/rejection, MACD, RSI and participation; never rewrite
 // the locked 15-minute forecast from a scalp signal.
 const scalpUpReversal=(downFakeout||upSweep)&&last.close>last.open&&closePosition>=.65&&last.close>one.ema9&&mac?.histogram>0&&r1!==null&&r1>=35&&r1<=70&&volRatio!==null&&volRatio>=.85;
 const scalpDownReversal=(upFakeout||downSweep)&&last.close<last.open&&closePosition<=.35&&last.close<one.ema9&&mac?.histogram<0&&r1!==null&&r1>=30&&r1<=65&&volRatio!==null&&volRatio>=.85;
 const scalpUpContinuation=upBreak&&mac?.histogram>0&&r1!==null&&r1>30&&r1<75;
 const scalpDownContinuation=downBreak&&mac?.histogram<0&&r1!==null&&r1>25&&r1<70;
 let scalpDirection="WAIT",scalpSetup="NONE",scalpConfirmation="No confirmed scalp trigger.";
 if(scalpUpReversal){scalpDirection="UP";scalpSetup="CONFIRMED BULLISH REVERSAL";scalpConfirmation="Failed downside break/reclaim, bullish close above 1m EMA9, positive MACD, non-exhausted RSI and at least 0.85x volume.";}
 else if(scalpDownReversal){scalpDirection="DOWN";scalpSetup="CONFIRMED BEARISH REVERSAL";scalpConfirmation="Failed upside break/rejection, bearish close below 1m EMA9, negative MACD, non-exhausted RSI and at least 0.85x volume.";}
 else if(scalpUpContinuation){scalpDirection="UP";scalpSetup="VOLUME CONFIRMED 1M BREAK";scalpConfirmation="Completed 1m close above prior 10-candle high with positive MACD, RSI confirmation and volume expansion.";}
 else if(scalpDownContinuation){scalpDirection="DOWN";scalpSetup="VOLUME CONFIRMED 1M BREAK";scalpConfirmation="Completed 1m close below prior 10-candle low with negative MACD, RSI confirmation and volume expansion.";}
 const scalpInvalidation=scalpDirection==="UP"?last.low:scalpDirection==="DOWN"?last.high:null;
 const scalpTrigger=scalpDirection==="UP"?(scalpSetup.includes("REVERSAL")?last.close:priorHigh):scalpDirection==="DOWN"?(scalpSetup.includes("REVERSAL")?last.close:priorLow):null;
 const scalpRisk=scalpTrigger!==null&&scalpInvalidation!==null?Math.abs(scalpTrigger-scalpInvalidation):null;
 const scalpTarget=scalpTrigger!==null&&scalpRisk>0?(scalpDirection==="UP"?scalpTrigger+scalpRisk:scalpTrigger-scalpRisk):null;
 const quoteDollars=v=>{if(v===null||v===undefined||v==="")return null;const n=Number(v);return Number.isFinite(n)?(n>1?n/100:n):null;};
 const scalpAsk=market?(scalpDirection==="UP"?quoteDollars(market.yes_ask_dollars??market.yes_ask):scalpDirection==="DOWN"?quoteDollars(market.no_ask_dollars??market.no_ask):null):null;
 const scalpBid=market?(scalpDirection==="UP"?quoteDollars(market.yes_bid_dollars??market.yes_bid):scalpDirection==="DOWN"?quoteDollars(market.no_bid_dollars??market.no_bid):null):null;
 const scalpFee=scalpAsk!==null&&scalpAsk>0&&scalpAsk<1?Math.ceil((.07*scalpAsk*(1-scalpAsk)-1e-10)*100)/100:null;
 const scalp={direction:scalpDirection,setup:scalpSetup,trigger:scalpTrigger,invalidation:scalpInvalidation,target:scalpTarget,duration_minutes:3,cutoff_seconds:seconds===null?null:Math.min(180,seconds),quality_score:scalpDirection==="WAIT"?null:Math.min(100,Math.round(42+(volRatio||0)*12+(upFrames>=3&&scalpDirection==="UP"||downFrames>=3&&scalpDirection==="DOWN"?12:0)+(scalpSetup.includes("REVERSAL")?10:0))),confirmation:scalpConfirmation,contract_side:scalpDirection==="UP"?"UP contract":scalpDirection==="DOWN"?"DOWN contract":null,contract_entry_ask:scalpAsk,contract_bid:scalpBid,estimated_fee:scalpFee,contract_target:null,contract_stop:null,warning:"Scalp is independent of the 15-minute forecast. A reversal needs multiple confirming signals; BTC chart levels are not Kalshi exit quotes."};
 if(seconds!==null&&seconds<45){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · less than 45 seconds remain.";}
 const invalidation=direction==="UP"?Math.min(last.low,prev.low):direction==="DOWN"?Math.max(last.high,prev.high):null;
 const mainRisk=direction==="UP"||direction==="DOWN"?Math.abs(last.close-invalidation):null;
 const mainTarget=mainRisk>0?(direction==="UP"?last.close+1.5*mainRisk:last.close-1.5*mainRisk):null;
 let buckoSignal=direction==="UP"?(setup==="CONFIRMED RECLAIM"?"REV L":setup==="CONFIRMED CONTINUATION"?"LONG":"L?"):direction==="DOWN"?(setup==="CONFIRMED REJECTION"?"REV S":setup==="CONFIRMED CONTINUATION"?"SHORT":"S?"):(forecast.bias==="UP"?"L?":forecast.bias==="DOWN"?"S?":"WAIT");
 const settlementForecast={direction:"UNAVAILABLE",probability:null,source:"UNVERIFIED",reason:"Official contract settlement-index observations are not connected. BTC spot technical direction is not a substitute for the contract's official settlement reference."};
 const spotValues=[spotFeeds?.coinbase?.ok?Number(spotFeeds.coinbase.price):null,spotFeeds?.kraken?.ok?Number(spotFeeds.kraken.price):null,spotFeeds?.binance?.ok?Number(spotFeeds.binance.price):null].filter(v=>Number.isFinite(v)&&v>0);
 const spotSpreadPct=spotValues.length>=2?(Math.max(...spotValues)-Math.min(...spotValues))/mean(spotValues)*100:null;
 const spotFeedCount=spotValues.length;
 const spotFeedsInsufficient=!!spotFeeds&&spotFeedCount<2;
 const strike=Number(market?.floor_strike??market?.cap_strike),strikeDistancePct=Number.isFinite(strike)&&strike>0?(last.close-strike)/strike*100:null;
 const book=orderbook||{},bidSize=Number(book.yes_bid_size)||0,askSize=Number(book.no_bid_size)||0,bookImbalance=bidSize>0&&askSize>0?(bidSize-askSize)/(bidSize+askSize):null;
 forecast.directional_lean=directionalLean({forecast,market,orderbook,now,ageMs,spotFeedCount,spotSpreadPct,strikeDistancePct,spotValues});
 if(spotFeedsInsufficient){direction="WAIT";setup="NONE";score=0;reasons.push("Fewer than two independent BTC spot feeds are healthy; new entries are suppressed.");}
 if(spotSpreadPct!==null&&spotSpreadPct>.35){direction="WAIT";setup="NONE";score=0;reasons.push("Independent Coinbase/Kraken/Binance spot feeds diverge by more than 0.35%; signals are suppressed.");}
 if(bookImbalance!==null&&direction==="UP"&&bookImbalance<-.45){direction="WAIT";setup="NONE";score=0;reasons.push("Kalshi order-book pressure strongly conflicts with UP.");}
 if(bookImbalance!==null&&direction==="DOWN"&&bookImbalance>.45){direction="WAIT";setup="NONE";score=0;reasons.push("Kalshi order-book pressure strongly conflicts with DOWN.");}
 if(!market?.ticker||seconds===null){direction="WAIT";setup="NONE";score=0;reasons.push("No verified active Kalshi contract window; entry recommendations are disabled.");}
 if(spotFeedsInsufficient){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · fewer than two independent BTC spot feeds are healthy.";}
 if(spotSpreadPct!==null&&spotSpreadPct>.35){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · independent Coinbase/Kraken/Binance spot feeds diverge by more than 0.35%.";}
 if(bookImbalance!==null&&scalp.direction==="UP"&&bookImbalance<-.45){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · Kalshi order-book pressure conflicts with UP.";}
 if(bookImbalance!==null&&scalp.direction==="DOWN"&&bookImbalance>.45){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · Kalshi order-book pressure conflicts with DOWN.";}
 if(!market?.ticker||seconds===null){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="NO SCALP AVAILABLE · no verified active Kalshi contract.";}
 if(scalp.direction==="WAIT"){scalp.confirmation=scalp.warning||"No confirmed scalp trigger.";scalp.contract_side=null;scalp.contract_entry_ask=null;scalp.contract_bid=null;scalp.estimated_fee=null;scalp.target=null;scalp.trigger=null;scalp.invalidation=null;scalp.quality_score=null;}
 if(direction==="WAIT")buckoSignal="WAIT";
 // Observational path checks only. Every boolean mirrors the existing branch
 // expression; none is read by the entry, score, forecast, reversal or risk logic.
 const pathChecks=checks=>{const booleans=Object.fromEntries(Object.entries(checks).map(([label,value])=>[label,Boolean(value)]));return {passed:Object.values(booleans).every(Boolean),checks:booleans};};
 const entryPathDiagnostics={
  UP:{
   DEVELOPING:pathChecks({"2+ bullish frames":upFrames>=2,"5m/15m bullish trend":five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21,"price above EMA9":last.close>one.ema9,"bullish 1m body":last.close>last.open,"close in upper 45%":closePosition>=.55,"positive MACD":mac?.histogram>0,"RSI 40–72":r1!==null&&r1>=40&&r1<=72,"volume ≥0.65×":volRatio!==null&&volRatio>=.65,"no bearish divergence":!div.bearish}),
   EARLY:pathChecks({"3+ bullish frames":upFrames>=3,"5m/15m bullish trend":five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21,"price above EMA9":one.last.close>one.ema9,"positive MACD":mac?.histogram>0,"RSI 42–70":r1>=42&&r1<=70,"volume ≥0.85×":volRatio!==null&&volRatio>=.85}),
   CONFIRMED_CONTINUATION:pathChecks({"3+ bullish frames":upTrend,"breakout or supply break":upBreak||supplyBreak,"positive MACD":mac?.histogram>0,"RSI >30 and <75":r1>30&&r1<75}),
   SWEEP_RECLAIM:pathChecks({"upside sweep reclaim":upSweep,"1m/3m bullish trend":one.ema9>one.ema21&&three.ema9>three.ema21,"positive MACD":mac?.histogram>0,"RSI >35 and <70":r1>35&&r1<70}),
   FAILED_BREAKDOWN_RECLAIM:pathChecks({"failed breakdown":downFakeout,"bullish 1m body":last.close>last.open,"close in upper 35%":closePosition>=.65,"price above EMA9":last.close>one.ema9,"positive MACD":mac?.histogram>0,"RSI 35–72":r1!==null&&r1>=35&&r1<=72,"volume ≥0.65×":volRatio!==null&&volRatio>=.65}),
   DEMAND_HOLD_RECLAIM:pathChecks({"demand hold":demandHold,"2+ bullish frames":upFrames>=2,"positive MACD":mac?.histogram>0,"RSI >35 and <70":r1>35&&r1<70})
  },
  DOWN:{
   DEVELOPING:pathChecks({"2+ bearish frames":downFrames>=2,"5m/15m bearish trend":five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21,"price below EMA9":last.close<one.ema9,"bearish 1m body":last.close<last.open,"close in lower 45%":closePosition<=.45,"negative MACD":mac?.histogram<0,"RSI 28–60":r1!==null&&r1>=28&&r1<=60,"volume ≥0.65×":volRatio!==null&&volRatio>=.65,"no bullish divergence":!div.bullish}),
   EARLY:pathChecks({"3+ bearish frames":downFrames>=3,"5m/15m bearish trend":five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21,"price below EMA9":one.last.close<one.ema9,"negative MACD":mac?.histogram<0,"RSI 30–58":r1!==null&&r1>=30&&r1<=58,"volume ≥0.85×":volRatio!==null&&volRatio>=.85,"no bullish divergence":!div.bullish,"no failed upside breakout":!upFakeout,"structure or no demand touch":supplyHold||demandBreak||downBreak||downRetest||bearishPullbackReject||!zoneTouched(demandZone)}),
   CONFIRMED_CONTINUATION:pathChecks({...downShadowChecks,"breakdown or demand break":downBreak||demandBreak}),
   CONFIRMED_REJECTION:pathChecks({...downShadowChecks,"retest, fakeout or EMA rejection":downRetest||upFakeout||bearishPullbackReject}),
   SUPPLY_HOLD_REJECTION:pathChecks({"supply hold":supplyHold,"2+ bearish frames":downFrames>=2,"negative MACD":mac?.histogram<0,"RSI 30–65":r1>=30&&r1<=65})
  }
 };
 return {entry_path_diagnostics:entryPathDiagnostics,corrected_structure_diagnostics:correctedStructureDiagnostics(clean,now),direction,setup,forecast,window_direction:forecast.bias,window_direction_score:forecast.score,bucko_signal:buckoSignal,settlement_forecast:settlementForecast,main_target:direction==="WAIT"?null:mainTarget,maximum_contract_entry:null,maximum_contract_entry_status:"UNVALIDATED",confidence:direction==="WAIT"?null:Math.min(95,score),confidence_type:"confluence_score_not_probability",reasons:[...bull,...bear,...reasons],bullish_evidence:bull,bearish_evidence:bear,main:{direction,setup,invalidation,entry_reference:last.close,decision:"Evidence-based technical direction only; it does not establish the official Kalshi settlement outcome."},scalp,metrics:{price:last.close,ema9_1m:one.ema9,ema21_1m:one.ema21,ema9_3m:three.ema9,ema21_3m:three.ema21,ema9_5m:five.ema9,ema21_5m:five.ema21,ema9_15m:fifteen.ema9,ema21_15m:fifteen.ema21,rsi_1m:r1,rsi_5m:r5,macd_1m:mac,divergence:div,nearest_demand:nearestDemand,nearest_supply:nearestSupply,demand_zone_state:demandBreak?"BROKEN_WITH_VOLUME":demandHold?"HELD":zoneTouched(demandZone)?"TESTING":"UNTESTED",supply_zone_state:supplyBreak?"BROKEN_WITH_VOLUME":supplyHold?"HELD":zoneTouched(supplyZone)?"TESTING":"UNTESTED",supply_demand_timeframe:"5m",window_open_price:windowOpenPrice,distance_from_window_open_pct:windowOpenPrice?((last.close/windowOpenPrice-1)*100):null,up_fakeout:upFakeout,down_fakeout:downFakeout,up_break:upBreak,down_break:downBreak,up_sweep:upSweep,down_sweep:downSweep,up_retest:upRetest,down_retest:downRetest,stage:seconds===null?"UNKNOWN":seconds>11*60?"MINUTES_1_3":seconds>8*60?"MINUTES_4_7":seconds>4*60?"MINUTES_8_11":"MINUTES_12_15",down_shadow:downShadow,down_early:{eligible:earlyBear||developingBear,trigger:downRetest?"BREAKDOWN_RETEST":bearishPullbackReject?"BEARISH_EMA_REJECTION":"NONE",reason:earlyBear?"Early bearish continuation conditions passed.":developingBear?"Developing bearish continuation conditions passed with 5m/15m trend agreement and 0.65x volume.":"Requires 5m/15m bearish alignment, bearish 1m close, negative MACD, non-exhausted RSI and volume >=0.65x."},up_early:{eligible:earlyBull||developingBull,trigger:upBreak?"VOLUME_BREAKOUT":supplyBreak?"SUPPLY_BREAK":"NONE",reason:earlyBull?"Early bullish continuation conditions passed.":developingBull?"Developing bullish continuation conditions passed with 5m/15m trend agreement and 0.65x volume.":"Requires 5m/15m bullish alignment, bullish 1m close, positive MACD, non-exhausted RSI and volume >=0.65x."},failed_breakdown_reclaim:{eligible:failedBreakdownReclaim,reason:failedBreakdownReclaim?"Failed breakdown reclaimed with bullish close above 1m EMA9, positive MACD and volume.":"No confirmed failed-breakdown reclaim."},volume_ratio:volRatio,atr_1m:one.atr,prior_10_high:priorHigh,prior_10_low:priorLow,up_timeframes:upFrames,down_timeframes:downFrames,orderbook_imbalance:bookImbalance,spot_spread_pct:spotSpreadPct,healthy_spot_feeds:spotFeedCount,spot_feed_check_enabled:!!spotFeeds,strike_distance_pct:strikeDistancePct},invalidation,data_points:clean.length,candle_age_seconds:Math.round(ageMs/1000),missing_intervals:gaps,candle_source_time:new Date(last.time).toISOString(),seconds_remaining:seconds,contract_value_status:"UNVALIDATED_NO_CALIBRATED_PROBABILITY_OR_VERIFIED_FEE_MODEL",trade_ev:null,executable:false,mode:"PAPER_ONLY"};
}
export {analyzeMarket,backtest15m,predictiveRead};
