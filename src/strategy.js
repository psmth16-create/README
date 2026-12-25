// Deterministic, paper-only BTC 15m signal engine.
// It never places orders. All confidence values are heuristic scores, not probabilities.
const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : 0;
const ema = (xs, period) => {
  if (xs.length < period) return null;
  const k=2/(period+1); let v=mean(xs.slice(0,period));
  for(let i=period;i<xs.length;i++) v=xs[i]*k+v*(1-k);
  return v;
};
const rsi = (xs, period=14) => {
  if(xs.length<=period) return null;
  let gains=0,losses=0;
  for(let i=xs.length-period;i<xs.length;i++){const d=xs[i]-xs[i-1];if(d>0)gains+=d;else losses-=d;}
  if(losses===0)return 100;
  const rs=(gains/period)/(losses/period);
  return 100-100/(1+rs);
};
const atr = (cs, period=14) => {
  if(cs.length<=period)return null;
  const tr=[];
  for(let i=1;i<cs.length;i++){const c=cs[i],p=cs[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));}
  return mean(tr.slice(-period));
};
function aggregate(candles, minutes){
  const out=[];
  for(let i=0;i+minutes<=candles.length;i+=minutes){
    const g=candles.slice(i,i+minutes);
    out.push({time:g[0].time,open:g[0].open,high:Math.max(...g.map(x=>x.high)),low:Math.min(...g.map(x=>x.low)),close:g[g.length-1].close,volume:g.reduce((s,x)=>s+x.volume,0)});
  }
  return out.reverse();
}
function frame(candles){
  const c=candles.slice().sort((a,b)=>a.time-b.time);
  const closes=c.map(x=>x.close), last=c[c.length-1];
  return {candles:c,last,ema9:ema(closes,9),ema21:ema(closes,21),rsi:rsi(closes),atr:atr(c),closes};
}
function analyzeMarket({candles=[],market=null,now=Date.now()}={}){
  const clean=candles.filter(c=>[c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)).sort((a,b)=>a.time-b.time);
  if(clean.length<35)return {direction:"WAIT",setup:"NONE",confidence:null,reasons:["Need at least 35 complete one-minute candles."],data_points:clean.length,executable:false};
  const one=frame(clean),five=frame(aggregate(clean,5)),fifteen=frame(aggregate(clean,15));
  if(!one.ema21||!five.ema21||!fifteen.ema9)return {direction:"WAIT",setup:"NONE",confidence:null,reasons:["Insufficient completed candles for multi-timeframe alignment."],data_points:clean.length,executable:false};
  const last=one.last,prev=one.candles.at(-2),prior=one.candles.slice(-11,-1);
  const priorHigh=Math.max(...prior.map(x=>x.high)),priorLow=Math.min(...prior.map(x=>x.low));
  const volBase=mean(one.candles.slice(-21,-1).map(x=>x.volume));
  const volRatio=volBase>0?last.volume/volBase:null;
  const upTrend=one.ema9>one.ema21 && five.ema9>five.ema21 && fifteen.last.close>fifteen.ema9;
  const downTrend=one.ema9<one.ema21 && five.ema9<five.ema21 && fifteen.last.close<fifteen.ema9;
  const upBreak=last.close>priorHigh && last.close>last.open && volRatio!==null && volRatio>=1.2;
  const downBreak=last.close<priorLow && last.close<last.open && volRatio!==null && volRatio>=1.2;
  const upSweep=last.low<priorLow && last.close>priorLow && last.close>last.open;
  const downSweep=last.high>priorHigh && last.close<priorHigh && last.close<last.open;
  const rsi1=one.rsi, rsi5=five.rsi;
  const closeTime=market?.close_time?Date.parse(market.close_time):null;
  const secondsRemaining=Number.isFinite(closeTime)?Math.max(0,Math.floor((closeTime-now)/1000)):null;
  const reasons=[];
  let direction="WAIT",setup="NONE",score=0;
  if(upTrend){score+=2;reasons.push("1m, 5m and 15m EMA trend aligned upward.");}
  if(downTrend){score+=2;reasons.push("1m, 5m and 15m EMA trend aligned downward.");}
  if(upBreak){score+=2;reasons.push("1m candle closed above the prior 10-candle high with elevated volume.");}
  if(downBreak){score+=2;reasons.push("1m candle closed below the prior 10-candle low with elevated volume.");}
  if(upSweep){score+=1;reasons.push("Downside liquidity sweep reclaimed by the latest close.");}
  if(downSweep){score+=1;reasons.push("Upside liquidity sweep rejected by the latest close.");}
  if(rsi1!==null && rsi1>=72){score-=1;reasons.push("1m RSI is extended; upside continuation is less attractive.");}
  if(rsi1!==null && rsi1<=28){score-=1;reasons.push("1m RSI is extended; downside continuation is less attractive.");}
  if(upTrend&&upBreak&&!(rsi1>=72)){direction="UP";setup="LONG";score=Math.max(score,4);}
  else if(downTrend&&downBreak&&!(rsi1<=28)){direction="DOWN";setup="SHORT";score=Math.max(score,4);}
  else if(upSweep&&one.ema9>one.ema21&&rsi1!==null&&rsi1>50){direction="UP";setup="REV L";score=Math.max(score,3);}
  else if(downSweep&&one.ema9<one.ema21&&rsi1!==null&&rsi1<50){direction="DOWN";setup="REV S";score=Math.max(score,3);}
  else {reasons.push("No fully confirmed multi-timeframe setup; remain out.");}
  if(secondsRemaining!==null&&secondsRemaining<90){direction="WAIT";setup="NONE";reasons.push("Less than 90 seconds remain; late entry blocked.");}
  if(!Number.isFinite(volRatio)){direction="WAIT";setup="NONE";reasons.push("Volume baseline unavailable.");}
  const confidence=direction==="WAIT"?null:Math.min(85,55+score*5);
  const invalidation=direction==="UP"?Math.min(last.low,prev.low):direction==="DOWN"?Math.max(last.high,prev.high):null;
  return {direction,setup,confidence,confidence_type:"heuristic_score_not_probability",reasons,metrics:{price:last.close,ema9_1m:one.ema9,ema21_1m:one.ema21,ema9_5m:five.ema9,ema21_5m:five.ema21,ema9_15m:fifteen.ema9,ema21_15m:fifteen.ema21,rsi_1m:rsi1,rsi_5m:rsi5,volume_ratio:volRatio,atr_1m:one.atr,prior_10_high:priorHigh,prior_10_low:priorLow},invalidation,data_points:clean.length,seconds_remaining:secondsRemaining,executable:false,mode:"PAPER_ONLY"};
}
export { analyzeMarket };
