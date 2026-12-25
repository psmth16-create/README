// Deterministic, paper-only BTC 15m analysis engine. Never submits orders.
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0;
const ema=(xs,p)=>{if(xs.length<p)return null;const k=2/(p+1);let v=mean(xs.slice(0,p));for(let i=p;i<xs.length;i++)v=xs[i]*k+v*(1-k);return v;};
const rsi=(xs,p=14)=>{if(xs.length<=p)return null;let g=0,l=0;for(let i=xs.length-p;i<xs.length;i++){const d=xs[i]-xs[i-1];if(d>0)g+=d;else l-=d;}if(l===0)return 100;return 100-1e2/(1+(g/p)/(l/p));};
const atr=(cs,p=14)=>{if(cs.length<=p)return null;const tr=[];for(let i=1;i<cs.length;i++){const c=cs[i],q=cs[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-q.close),Math.abs(c.low-q.close)));}return mean(tr.slice(-p));};
function aggregate(cs,minutes,now){const size=minutes*60000,map=new Map();for(const c of cs){const bucket=Math.floor(c.time/size)*size;if(bucket+size>now)continue;let x=map.get(bucket);if(!x){x={time:bucket,open:c.open,high:c.high,low:c.low,close:c.close,volume:c.volume};map.set(bucket,x);}else{x.high=Math.max(x.high,c.high);x.low=Math.min(x.low,c.low);x.close=c.close;x.volume+=c.volume;}}return [...map.values()].sort((a,b)=>a.time-b.time);}
function frame(cs){const c=cs.slice().sort((a,b)=>a.time-b.time),cl=c.map(x=>x.close);return {candles:c,last:c.at(-1),ema9:ema(cl,9),ema21:ema(cl,21),rsi:rsi(cl),atr:atr(c)};}
function analyzeMarket({candles=[],market=null,now=Date.now()}={}){
 const clean=candles.filter(c=>[c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)&&c.time+60000<=now).sort((a,b)=>a.time-b.time);
 const wait=(reason)=>({direction:"WAIT",setup:"NONE",confidence:null,confidence_type:"not_available",reasons:[reason],data_points:clean.length,main:{direction:"WAIT"},scalp:{direction:"WAIT"},executable:false,mode:"PAPER_ONLY"});
 if(clean.length<35)return wait("Insufficient completed one-minute candles.");
 const one=frame(clean),three=frame(aggregate(clean,3,now)),five=frame(aggregate(clean,5,now)),fifteen=frame(aggregate(clean,15,now));
 if(!one.last||!three.last||!five.last||!fifteen.last||!one.ema21||!three.ema21||!five.ema21||!fifteen.ema21)return wait("Insufficient completed candles for 1m/3m/5m/15m alignment.");
 const last=one.last,prev=one.candles.at(-2),prior=one.candles.slice(-11,-1),priorHigh=Math.max(...prior.map(x=>x.high)),priorLow=Math.min(...prior.map(x=>x.low));
 const volBase=mean(one.candles.slice(-21,-1).map(x=>x.volume)),volRatio=volBase>0?last.volume/volBase:null;
 const upTrend=one.ema9>one.ema21&&three.ema9>three.ema21&&five.ema9>five.ema21&&fifteen.ema9>fifteen.ema21;
 const downTrend=one.ema9<one.ema21&&three.ema9<three.ema21&&five.ema9<five.ema21&&fifteen.ema9<fifteen.ema21;
 const upBreak=last.close>priorHigh&&last.close>last.open&&volRatio!==null&&volRatio>=1.2;
 const downBreak=last.close<priorLow&&last.close<last.open&&volRatio!==null&&volRatio>=1.2;
 const upSweep=last.low<priorLow&&last.close>priorLow&&last.close>last.open;
 const downSweep=last.high>priorHigh&&last.close<priorHigh&&last.close<last.open;
 const r1=one.rsi,r5=five.rsi,closeTime=market?.close_time?Date.parse(market.close_time):null;
 const seconds=Number.isFinite(closeTime)?Math.max(0,Math.floor((closeTime-now)/1000)):null;
 const reasons=[];let direction="WAIT",setup="NONE",score=0;
 if(upTrend){score+=2;reasons.push("1m, 3m, 5m and 15m EMA 9/21 trends aligned upward.");}
 if(downTrend){score+=2;reasons.push("1m, 3m, 5m and 15m EMA 9/21 trends aligned downward.");}
 if(upBreak){score+=2;reasons.push("Completed 1m candle broke the prior 10-candle high with at least 1.2x average volume.");}
 if(downBreak){score+=2;reasons.push("Completed 1m candle broke the prior 10-candle low with at least 1.2x average volume.");}
 if(upSweep){score++;reasons.push("Downside sweep reclaimed above the prior range low.");}
 if(downSweep){score++;reasons.push("Upside sweep rejected below the prior range high.");}
 if(r1!==null&&r1>=72)reasons.push("1m RSI is overbought; avoid chasing UP.");
 if(r1!==null&&r1<=28)reasons.push("1m RSI is oversold; avoid chasing DOWN.");
 if(upTrend&&upBreak&&r1<72){direction="UP";setup="CONTINUATION";score=Math.max(score,4);}
 else if(downTrend&&downBreak&&r1>28){direction="DOWN";setup="CONTINUATION";score=Math.max(score,4);}
 else if(upSweep&&one.ema9>one.ema21&&r1>50){direction="UP";setup="REVERSAL RECLAIM";score=Math.max(score,3);}
 else if(downSweep&&one.ema9<one.ema21&&r1<50){direction="DOWN";setup="REVERSAL REJECTION";score=Math.max(score,3);}
 else reasons.push("No confirmed main setup; wait for displacement, volume confirmation and multi-timeframe alignment.");
 if(seconds!==null&&seconds<90){direction="WAIT";setup="NONE";reasons.push("Main entry blocked: under 90 seconds remain.");}
 const scalpDir=upBreak||upSweep?"UP":downBreak||downSweep?"DOWN":"WAIT";
 const scalp={direction:scalpDir,setup:upBreak||downBreak?"1m RANGE BREAK":upSweep||downSweep?"1m SWEEP/RECLAIM":"NONE",trigger:scalpDir==="UP"?priorHigh:scalpDir==="DOWN"?priorLow:null,invalidation:scalpDir==="UP"?last.low:scalpDir==="DOWN"?last.high:null,warning:"Separate fast setup; lower confirmation than the main 15m direction."};
 if(seconds!==null&&seconds<45){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="Scalp blocked: under 45 seconds remain.";}
 const invalidation=direction==="UP"?Math.min(last.low,prev.low):direction==="DOWN"?Math.max(last.high,prev.high):null;
 return {direction,setup,confidence:direction==="WAIT"?null:Math.min(85,55+score*5),confidence_type:"heuristic_score_not_probability",reasons,main:{direction,setup,invalidation,entry_reference:last.close,decision:"Directional analysis, not a guaranteed settlement outcome."},scalp,metrics:{price:last.close,ema9_1m:one.ema9,ema21_1m:one.ema21,ema9_3m:three.ema9,ema21_3m:three.ema21,ema9_5m:five.ema9,ema21_5m:five.ema21,ema9_15m:fifteen.ema9,ema21_15m:fifteen.ema21,rsi_1m:r1,rsi_5m:r5,volume_ratio:volRatio,atr_1m:one.atr,prior_10_high:priorHigh,prior_10_low:priorLow},invalidation,data_points:clean.length,candle_source_time:new Date(last.time).toISOString(),seconds_remaining:seconds,contract_value_status:"UNVALIDATED_NO_CALIBRATED_PROBABILITY_OR_VERIFIED_FEE_MODEL",trade_ev:null,executable:false,mode:"PAPER_ONLY"};
}
export {analyzeMarket};
