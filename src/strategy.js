// Deterministic paper-only analysis. Scores are evidence-strength points, never settlement probabilities.
const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:0;
const ema=(xs,p)=>{if(xs.length<p)return null;const k=2/(p+1);let v=mean(xs.slice(0,p));for(let i=p;i<xs.length;i++)v=xs[i]*k+v*(1-k);return v;};
const rsi=(xs,p=14)=>{if(xs.length<=p)return null;let g=0,l=0;for(let i=xs.length-p;i<xs.length;i++){const d=xs[i]-xs[i-1];if(d>0)g+=d;else l-=d;}if(l===0)return 100;return 100-100/(1+(g/p)/(l/p));};
const atr=(cs,p=14)=>{if(cs.length<=p)return null;const tr=[];for(let i=1;i<cs.length;i++){const c=cs[i],q=cs[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-q.close),Math.abs(c.low-q.close)));}return mean(tr.slice(-p));};
function aggregate(cs,minutes,now){const size=minutes*60000,map=new Map();for(const c of cs){const bucket=Math.floor(c.time/size)*size;if(bucket+size>now)continue;let x=map.get(bucket);if(!x){x={time:bucket,open:c.open,high:c.high,low:c.low,close:c.close,volume:c.volume};map.set(bucket,x);}else{x.high=Math.max(x.high,c.high);x.low=Math.min(x.low,c.low);x.close=c.close;x.volume+=c.volume;}}return [...map.values()].sort((a,b)=>a.time-b.time);}
function frame(cs,slowPeriod=21){const c=cs.slice().sort((a,b)=>a.time-b.time),cl=c.map(x=>x.close);return {candles:c,last:c.at(-1),ema9:ema(cl,9),ema21:ema(cl,slowPeriod),rsi:rsi(cl),atr:atr(c)};}
function macd(xs){if(xs.length<35)return null;const fast=[],slow=[];for(let i=0;i<xs.length;i++){fast.push(ema(xs.slice(0,i+1),12));slow.push(ema(xs.slice(0,i+1),26));}const line=fast.map((v,i)=>v===null||slow[i]===null?null:v-slow[i]),valid=line.filter(Number.isFinite),signal=ema(valid,9),value=line.at(-1);return value===null||signal===null?null:{line:value,signal,histogram:value-signal};}
function zones(cs){const out=[];for(let i=Math.max(2,cs.length-40);i<cs.length-2;i++){const c=cs[i],p=cs[i-1],n=cs[i+1],body=Math.abs(c.close-c.open),range=Math.max(c.high-c.low,1e-9),bull=c.close>c.open&&body/range>.6&&c.close>p.high&&c.close>n.high,bear=c.close<c.open&&body/range>.6&&c.close<p.low&&c.close<n.low;if(bull)out.push({type:"DEMAND",low:c.low,high:Math.min(c.open,c.close),time:c.time});if(bear)out.push({type:"SUPPLY",low:Math.max(c.open,c.close),high:c.high,time:c.time});}return out.slice(-8);}
function divergence(cs,period=24){if(cs.length<period)return {bullish:false,bearish:false};const mid=Math.floor(period/2),a=cs.slice(-period,-mid),b=cs.slice(-mid),lo=x=>Math.min(...x.map(c=>c.low)),hi=x=>Math.max(...x.map(c=>c.high)),ra=rsi(a.map(c=>c.close)),rb=rsi(b.map(c=>c.close));return {bullish:lo(b)<lo(a)&&ra!==null&&rb!==null&&rb>ra+3,bearish:hi(b)>hi(a)&&ra!==null&&rb!==null&&rb<ra-3};}
function analyzeMarket({candles=[],market=null,now=Date.now(),orderbook=null,spotFeeds=null}={}){
 const sorted=candles.filter(c=>[c.time,c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite)&&c.time+60000<=now&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close)&&c.low>0&&c.volume>=0).sort((a,b)=>a.time-b.time);
 const clean=sorted.filter((c,i)=>i===0||c.time>sorted[i-1].time);
 const wait=(reason,extra={})=>({direction:"WAIT",setup:"NONE",confidence:null,confidence_type:"not_available",reasons:[reason],data_points:clean.length,main:{direction:"WAIT"},scalp:{direction:"WAIT",setup:"NONE"},executable:false,mode:"PAPER_ONLY",...extra});
 if(clean.length<100)return wait("Insufficient clean candle history; at least 100 completed 1-minute candles are required.");
 const last=clean.at(-1),ageMs=now-(last.time+60000),gaps=clean.slice(1).filter((c,i)=>c.time-clean[i].time>90000).length;
 if(ageMs>150000)return wait("Latest completed candle is stale; directional signals are disabled.",{data_quality:{candle_age_seconds:Math.round(ageMs/1000),gaps}});
 if(gaps>Math.max(8,Math.floor(clean.length*.08)))return wait("Candle history contains too many missing intervals; directional signals are disabled.",{data_quality:{candle_age_seconds:Math.round(ageMs/1000),gaps}});
 const one=frame(clean),three=frame(aggregate(clean,3,now)),five=frame(aggregate(clean,5,now)),fifteen=frame(aggregate(clean,15,now),10);
 if(!one.last||!three.last||!five.last||!fifteen.last||![one.ema21,three.ema21,five.ema21,fifteen.ema21].every(Number.isFinite))return wait("Insufficient completed candles for 1m/3m/5m/15m analysis.");
 const prev=one.candles.at(-2),prior=one.candles.slice(-11,-1),priorHigh=Math.max(...prior.map(x=>x.high)),priorLow=Math.min(...prior.map(x=>x.low)),volBase=mean(one.candles.slice(-21,-1).map(x=>x.volume)),volRatio=volBase>0?last.volume/volBase:null;
 const upFrames=[one,three,five,fifteen].filter(f=>f.ema9>f.ema21).length,downFrames=[one,three,five,fifteen].filter(f=>f.ema9<f.ema21).length;
 const upTrend=upFrames>=3,downTrend=downFrames>=3,mac=macd(one.candles.map(c=>c.close)),r1=one.rsi,r5=five.rsi,div=divergence(one.candles),supplyDemand=zones(one.candles);
 const range=Math.max(last.high-last.low,1e-9),body=Math.abs(last.close-last.open),closePosition=(last.close-last.low)/range,bodyRatio=body/range;
 const upBreak=last.close>priorHigh&&last.close>last.open&&closePosition>=.75&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const downBreak=last.close<priorLow&&last.close<last.open&&closePosition<=.25&&bodyRatio>=.5&&volRatio!==null&&volRatio>=1.35;
 const upSweep=last.low<priorLow&&last.close>priorLow&&last.close>last.open&&closePosition>=.65;
 const downSweep=last.high>priorHigh&&last.close<priorHigh&&last.close<last.open&&closePosition<=.35;
 const closeTime=market?.close_time?Date.parse(market.close_time):null,seconds=Number.isFinite(closeTime)?Math.max(0,Math.floor((closeTime-now)/1000)):null;
 const reasons=[],bull=[],bear=[];let direction="WAIT",setup="NONE",score=0;
 if(upTrend)bull.push("All four completed timeframes (1m/3m/5m/15m) have EMA9 above EMA21.");
 if(downTrend)bear.push("All four completed timeframes (1m/3m/5m/15m) have EMA9 below EMA21.");
 if(mac?.histogram>0)bull.push("1m MACD histogram is positive.");if(mac?.histogram<0)bear.push("1m MACD histogram is negative.");
 if(div.bullish)bull.push("Bullish RSI divergence is present (not a trigger by itself).");if(div.bearish)bear.push("Bearish RSI divergence is present (not a trigger by itself).");
 if(upBreak)bull.push("Completed 1m candle closed above the prior 10-candle high with strong body and at least 1.35x volume.");if(downBreak)bear.push("Completed 1m candle closed below the prior 10-candle low with strong body and at least 1.35x volume.");
 if(upSweep)bull.push("Price swept the prior range low and reclaimed it with a strong close.");if(downSweep)bear.push("Price swept the prior range high and rejected it with a strong close.");
 if(r1!==null&&r1>=75)bull.push("1m RSI is overbought; long entries are blocked.");if(r1!==null&&r1<=25)bear.push("1m RSI is oversold; short entries are blocked.");
 const bullishConfirm=upTrend&&upBreak&&mac?.histogram>0&&r1>30&&r1<75;
 const bearishConfirm=downTrend&&downBreak&&mac?.histogram<0&&r1>25&&r1<70;
 const earlyBull=upTrend&&one.last.close>one.ema9&&mac?.histogram>0&&r1>=42&&r1<=70&&volRatio!==null&&volRatio>=.85;
 const earlyBear=downTrend&&one.last.close<one.ema9&&mac?.histogram<0&&r1>=30&&r1<=58&&volRatio!==null&&volRatio>=.85;
 const bullReversal=upSweep&&one.ema9>one.ema21&&three.ema9>three.ema21&&mac?.histogram>0&&r1>35&&r1<70;
 const bearReversal=downSweep&&one.ema9<one.ema21&&three.ema9<three.ema21&&mac?.histogram<0&&r1>30&&r1<65;
 if(bullishConfirm){direction="UP";setup="CONFIRMED CONTINUATION";score=75+(upFrames===4?10:0)+(volRatio>=1.8?5:0)+(r5>50?5:0);}
 else if(bearishConfirm){direction="DOWN";setup="CONFIRMED CONTINUATION";score=75+(downFrames===4?10:0)+(volRatio>=1.8?5:0)+(r5<50?5:0);}
 else if(bullReversal){direction="UP";setup="CONFIRMED RECLAIM";score=65+(upFrames>=3?10:0)+(r5>50?5:0);}
 else if(bearReversal){direction="DOWN";setup="CONFIRMED REJECTION";score=65+(downFrames>=3?10:0)+(r5<50?5:0);}
 else if(earlyBull){direction="UP";setup="EARLY CONTINUATION";score=55+(upFrames===4?5:0)+(r5>50?5:0);reasons.push("Provisional UP setup: 3+ timeframe alignment, positive MACD and price holding above 1m EMA9; breakout confirmation is not present.");}
 else if(earlyBear){direction="DOWN";setup="EARLY CONTINUATION";score=55+(downFrames===4?5:0)+(r5<50?5:0);reasons.push("Provisional DOWN setup: 3+ timeframe alignment, negative MACD and price holding below 1m EMA9; breakdown confirmation is not present.");}
 else reasons.push("No setup passed directional and momentum checks.");
 if(seconds!==null&&seconds<90){direction="WAIT";setup="NONE";score=0;reasons.push("Main entry blocked: less than 90 seconds remain.");}
 const nearestDemand=supplyDemand.filter(z=>z.type==="DEMAND").at(-1)||null,nearestSupply=supplyDemand.filter(z=>z.type==="SUPPLY").at(-1)||null;
 let scalpDirection=upBreak&&mac?.histogram>0?"UP":downBreak&&mac?.histogram<0?"DOWN":"WAIT";
 const scalp={direction:scalpDirection,setup:scalpDirection==="WAIT"?"NONE":"VOLUME CONFIRMED 1M BREAK",trigger:scalpDirection==="UP"?priorHigh:scalpDirection==="DOWN"?priorLow:null,invalidation:scalpDirection==="UP"?last.low:scalpDirection==="DOWN"?last.high:null,warning:"Separate short-horizon signal; not a settlement forecast."};
 if(seconds!==null&&seconds<45){scalp.direction="WAIT";scalp.setup="NONE";scalp.warning="Scalp blocked: less than 45 seconds remain.";}
 const invalidation=direction==="UP"?Math.min(last.low,prev.low):direction==="DOWN"?Math.max(last.high,prev.high):null;
 const spotValues=[spotFeeds?.coinbase?.ok?spotFeeds.coinbase.price:null,spotFeeds?.kraken?.ok?spotFeeds.kraken.price:null].filter(Number.isFinite);
 const spotSpreadPct=spotValues.length===2?Math.abs(spotValues[0]-spotValues[1])/mean(spotValues)*100:null;
 const strike=Number(market?.floor_strike??market?.cap_strike),strikeDistancePct=Number.isFinite(strike)&&strike>0?(last.close-strike)/strike*100:null;
 const book=orderbook||{},bidSize=Number(book.yes_bid_size)||0,askSize=Number(book.no_bid_size)||0,bookImbalance=bidSize+askSize>0?(bidSize-askSize)/(bidSize+askSize):null;
 if(spotSpreadPct!==null&&spotSpreadPct>.35){direction="WAIT";setup="NONE";score=0;reasons.push("Coinbase and Kraken spot feeds disagree by more than 0.35%; signals are suppressed.");}
 if(bookImbalance!==null&&direction==="UP"&&bookImbalance<-.45){direction="WAIT";setup="NONE";score=0;reasons.push("Kalshi order-book pressure strongly conflicts with UP.");}
 if(bookImbalance!==null&&direction==="DOWN"&&bookImbalance>.45){direction="WAIT";setup="NONE";score=0;reasons.push("Kalshi order-book pressure strongly conflicts with DOWN.");}
 return {direction,setup,confidence:direction==="WAIT"?null:Math.min(95,score),confidence_type:"confluence_score_not_probability",reasons:[...bull,...bear,...reasons],bullish_evidence:bull,bearish_evidence:bear,main:{direction,setup,invalidation,entry_reference:last.close,decision:"Evidence-based technical direction only; it does not establish the official Kalshi settlement outcome."},scalp,metrics:{price:last.close,ema9_1m:one.ema9,ema21_1m:one.ema21,ema9_3m:three.ema9,ema21_3m:three.ema21,ema9_5m:five.ema9,ema21_5m:five.ema21,ema9_15m:fifteen.ema9,ema21_15m:fifteen.ema21,rsi_1m:r1,rsi_5m:r5,macd_1m:mac,divergence:div,nearest_demand:nearestDemand,nearest_supply:nearestSupply,stage:seconds===null?"UNKNOWN":seconds>11*60?"MINUTES_1_3":seconds>8*60?"MINUTES_4_7":seconds>4*60?"MINUTES_8_11":"MINUTES_12_15",volume_ratio:volRatio,atr_1m:one.atr,prior_10_high:priorHigh,prior_10_low:priorLow,up_timeframes:upFrames,down_timeframes:downFrames,orderbook_imbalance:bookImbalance,spot_spread_pct:spotSpreadPct,strike_distance_pct:strikeDistancePct},invalidation,data_points:clean.length,candle_age_seconds:Math.round(ageMs/1000),missing_intervals:gaps,candle_source_time:new Date(last.time).toISOString(),seconds_remaining:seconds,contract_value_status:"UNVALIDATED_NO_CALIBRATED_PROBABILITY_OR_VERIFIED_FEE_MODEL",trade_ev:null,executable:false,mode:"PAPER_ONLY"};
}
export {analyzeMarket};
