// Frozen historical research only. No network, real order, quote, or shared entry state.
export const PATTERN_SOURCE="api.binance.us";
const MIN=60000,finite=Number.isFinite,mean=a=>a.reduce((s,x)=>s+x,0)/a.length,safe=(a,b)=>a/Math.max(Math.abs(b),1e-12),logratio=(a,b)=>Math.log(Math.max(a,1e-12)/Math.max(b,1e-12)),clip=(x,a,b)=>Math.min(b,Math.max(a,x));
const std=a=>{const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1))};
const valid=(c,t)=>c?.time===t&&["open","high","low","close","volume","quoteVolume","takerQuoteVolume"].every(k=>typeof c[k]==="number"&&finite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0&&c.quoteVolume>=0&&c.takerQuoteVolume>=0&&c.takerQuoteVolume<=c.quoteVolume+1e-5;
function exactCandles(candles,decision,e){
 if(!Array.isArray(candles))return null;
 const n=61+e,start=decision-n*MIN,w=candles.filter(c=>finite(c?.time)&&c.time>=start&&c.time<decision).sort((a,b)=>a.time-b.time);
 return w.length===n&&w.every((c,i)=>valid(c,start+i*MIN))?w:null;
}
export function patternFeatures(w,e,strike,featureNames){
 if(!(Number.isInteger(e)&&e>=1&&e<=14)||!Array.isArray(w)||w.length!==61+e||!finite(strike)||strike<=0||!Array.isArray(featureNames))return null;
 const op=61,p=op-1,last=w.length-1,o=w.map(c=>c.open),h=w.map(c=>c.high),l=w.map(c=>c.low),c=w.map(c=>c.close),q=w.map(c=>c.quoteVolume),tq=w.map(c=>c.takerQuoteVolume),prior=arr=>arr.slice(0,op),recent=(arr,n)=>arr.slice(op-n,op);
 const logret=c.map((x,i)=>i?logratio(x,c[i-1]):NaN),range_=h.map((x,i)=>safe(x-l[i],o[i])),body=c.map((x,i)=>safe(x-o[i],h[i]-l[i])),wick=c.map((x,i)=>safe((Math.min(o[i],x)-l[i])-(h[i]-Math.max(o[i],x)),h[i]-l[i])),flow=q.map((x,i)=>x>0?safe(2*tq[i]-x,x):0),tr=h.map((x,i)=>i?Math.max(x-l[i],Math.abs(x-c[i-1]),Math.abs(l[i]-c[i-1])):NaN);
 const atr=mean(recent(tr,20)),ref=mean(recent(q,20)),vol=std(recent(logret,15)),openingHi=Math.max(...h.slice(op)),openingLo=Math.min(...l.slice(op)),qsum=q.slice(op).reduce((s,x)=>s+x,0),tsum=tq.slice(op).reduce((s,x)=>s+x,0);
 const X={opening_shift_atr:safe(c[last]-o[op],atr*Math.sqrt(e)),opening_ret:logratio(c[last],o[op]),opening_range_atr:safe(openingHi-openingLo,atr),opening_location:safe(c[last]-openingLo,openingHi-openingLo)-.5,opening_volume:Math.log1p(clip(safe(qsum,e*ref),0,1e4)),opening_flow:qsum>0?safe(2*tsum-qsum,qsum):0,opening_last_body:body[last]};
 X.opening_flow_price=X.opening_flow*X.opening_shift_atr;
 for(let j=0;j<3;j++){const z=last-j;X["return_"+j]=logret[z];X["body_"+j]=body[z];X["range_"+j]=range_[z];X["wick_"+j]=wick[z];X["volratio_"+j]=Math.log1p(clip(safe(q[z],ref),0,1e4));X["flow_"+j]=flow[z];}
 for(const n of [5,15,60]){
  const hi=Math.max(...recent(h,n)),lo=Math.min(...recent(l,n)),r=recent(logret,n);
  X["prior"+n+"_momentum"]=logratio(c[p],c[p-n]);X["prior"+n+"_volatility"]=std(r);X["prior"+n+"_range"]=safe(hi-lo,c[p]);X["prior"+n+"_positive"]=mean(r.map(x=>+(x>0)));X["prior"+n+"_volume"]=Math.log1p(clip(safe(mean(recent(q,n)),ref),0,1e4));
  X["breakout_up"+n]=safe(c[last]-hi,atr);X["breakout_down"+n]=safe(lo-c[last],atr);
  X["unconfirmed_up"+n]=safe(Math.max(openingHi-hi,0),atr)*+(c[last]<hi);X["unconfirmed_down"+n]=safe(Math.max(lo-openingLo,0),atr)*+(c[last]>lo);
  X["retest_up"+n]=+(openingHi>=hi&&openingLo<=hi&&c[last]>hi);X["retest_down"+n]=+(openingLo<=lo&&openingHi>=lo&&c[last]<lo);
 }
 X.momentum_regime=X.opening_shift_atr*safe(X.prior15_momentum,Math.max(vol,1e-7));X.flow_volume=X.opening_flow*X.opening_volume;X.wick_momentum=wick[last]*Math.sign(X.prior15_momentum);X.range_volatility=safe(X.opening_range_atr,Math.max(X.prior15_volatility,1e-7));X.known_strike_distance_atr=safe(c[last]-strike,atr*Math.sqrt(15-e));
 const values=featureNames.map(k=>X[k]);return values.length===64&&values.every(finite)?values:null;
}
export function predictPattern(model,features){
 if(!model||features?.length!==model.features?.length||!features.every(finite)||!finite(model.baseline_logit)||!Array.isArray(model.trees))return null;
 let logit=model.baseline_logit;
 for(const tree of model.trees){let i=0;let steps=0;while(true){const n=tree[i];if(!Array.isArray(n)||n.length!==7||++steps>tree.length)return null;const [feature,threshold,left,right,missing,isLeafValue,isLeaf]=n;if(isLeaf){if(!finite(isLeafValue))return null;logit+=isLeafValue;break;}const v=features[feature];if(!finite(v)||!finite(threshold))return null;i=v<=threshold?left:right;}}
 const p=1/(1+Math.exp(-logit));return finite(p)?p:null;
}
export function classifyPattern(model,p){
 if(!finite(p)||p<0||p>1)return {direction:"UNAVAILABLE",confidence_high:false,estimate:null};
 const direction=p>.5?"UP":p<.5?"DOWN":"NEUTRAL";
 return {direction,confidence_high:direction==="UP"?p>=model.up_high_threshold:direction==="DOWN"?1-p>=model.down_high_threshold:false,estimate:direction==="DOWN"?1-p:p};
}
export function evaluatePattern({artifact,elapsed,market,candles,source,asOfMs}={}){
 const unavailable=reason=>({model:artifact?.id??"BTC15M_PATTERN_HGB_PARTIAL_V1",mode:"FORECAST_RESEARCH_ONLY",available:false,executable:false,reason,direction:"UNAVAILABLE",confidence_high:false});
 const model=artifact?.models?.[String(elapsed)];
 if(!(Number.isInteger(elapsed)&&elapsed>=1&&elapsed<=14)||!model||artifact?.mode!=="FORECAST_RESEARCH_ONLY")return unavailable("Unknown frozen checkpoint model.");
 if(source!==PATTERN_SOURCE||artifact?.source!==source)return unavailable("Exact verified Binance.US source required.");
 if(!/^KXBTC15M-[A-Z0-9-]+$/.test(market?.ticker||"")||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.open_ts%900!==0||market.close_ts-market.open_ts!==900||!finite(market.strike)||market.strike<=0)return unavailable("Verified active quarter-hour contract and positive strike required.");
 const decision=market.open_ts*1000+elapsed*MIN,close=market.close_ts*1000;
 if(!finite(asOfMs)||asOfMs<decision||asOfMs>=close)return unavailable("Checkpoint not yet completed or contract expired.");
 const w=exactCandles(candles,decision,elapsed);
 if(!w)return unavailable("Exact completed Binance.US OHLCV, quote-volume and taker-buy-quote fields missing or invalid.");
 const features=patternFeatures(w,elapsed,market.strike,model.features),p=features?predictPattern(model,features):null;
 if(!finite(p))return unavailable("Frozen checkpoint features or inference unavailable.");
 return {model:artifact.id,mode:"FORECAST_RESEARCH_ONLY",available:true,executable:false,source,contract_ticker:market.ticker,elapsed_minutes:elapsed,remaining_minutes_at_checkpoint:15-elapsed,decision_ts:decision/1000,as_of_completed_at:decision,latest_checkpoint:asOfMs<decision+MIN,up_probability_estimate:p,...classifyPattern(model,p),reason:"Independent settlement estimate at newest completed minute; not an entry or current-to-the-second quote."};
}
