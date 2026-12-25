// Fast reversal confirmation for the current contract. This is an invalidation
// and watch signal, not a forecast of a guaranteed future reversal or a BUY.
const numeric=v=>v!==null&&v!==undefined&&v!==""&&Number.isFinite(Number(v));
const dollars=v=>numeric(v)?(Number(v)>1?Number(v)/100:Number(v)):null;
function midpoint(bid,ask){bid=dollars(bid);ask=dollars(ask);return bid!==null&&ask!==null&&bid>0&&ask<1&&bid<ask&&ask-bid<=.12+1e-9?(bid+ask)/2:null;}
const side=(p)=>p===null?null:p>=.55-1e-9?"UP":p<=.45+1e-9?"DOWN":null;
const result=(status,reason,extra={})=>({status,reason,confirmed_direction:null,watch_direction:null,...extra});
export function detectMarketFlip({market,candles=[],quoteCandles=[],now=Date.now(),healthySpotFeeds=0}={}){
 const open=Date.parse(market?.open_time),close=Date.parse(market?.close_time),end=Math.floor(now/60000)*60;
 if(!market?.ticker||!Number.isFinite(open)||!Number.isFinite(close)||now>=close||end*1000-open<180000)return result("NOT_READY","Need three completed minutes of the current contract.");
 if(healthySpotFeeds<2)return result("UNAVAILABLE","Two healthy independent spot feeds are required.");
 const exactly=t=>{const x=quoteCandles.find(c=>c.end_period_ts===t);return midpoint(x?.yes_bid?.close_dollars,x?.yes_ask?.close_dollars);};
 const current=exactly(end),prev1=exactly(end-60),prev2=exactly(end-120);
 if([prev2,prev1,current].some(x=>x===null))return result("UNAVAILABLE","Awaiting the exact completed Kalshi minute quotes.");
 const live=midpoint(market.yes_bid_dollars??market.yes_bid,market.yes_ask_dollars??market.yes_ask);
 function evidenceAt(event){
  const a=exactly(event-120),b=exactly(event-60),c=exactly(event);
  const old=side(a);
  if([a,b,c].some(x=>x===null)||!old||side(b)!==old)return null;
  const next=old==="UP"?"DOWN":"UP",sign=next==="UP"?1:-1;
  const h=candles.filter(x=>x.time>=event*1000-16*60000&&x.time<event*1000).sort((a,b)=>a.time-b.time);
  if(h.length!==16||h.some((x,i)=>x.time!==event*1000-(16-i)*60000||!["high","low","close"].every(k=>typeof x[k]==="number"&&Number.isFinite(x[k]))||x.high<x.close||x.low>x.close||x.low<=0))return null;
  const ranges=h.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-h[i].close),Math.abs(x.low-h[i].close)));
  const atr=ranges.reduce((sum,x)=>sum+x,0)/ranges.length;if(!(atr>0))return null;
  const btcMove=sign*(h.at(-1).close-h.at(-3).close)/atr;
  return {event,old,next,sign,a,b,c,btcMove};
 }
 // Maintain the invalidation for up to two additional completed minutes,
 // but only while both the completed and live quotes still favor the new side.
 for(const event of [end,end-60,end-120]){
  if(event*1000-open<180000)continue;
  const e=evidenceAt(event);if(!e)continue;
  if(side(e.c)===e.next&&e.btcMove>=.25&&side(current)===e.next&&side(live)===e.next)
   return result("CONFIRMED","Kalshi reversed from "+e.old+" to "+e.next+" on a completed minute; BTC movement and current quote agree. Opposite entries are invalidated. This is not an automatic BUY.",{from_direction:e.old,quote_midpoint:current,live_quote_midpoint:live,btc_move_atr:e.btcMove,confirmed_at:new Date(e.event*1000).toISOString(),confirmed_direction:e.next,watch_direction:e.next});
 }
 const e=evidenceAt(end);
 if(e&&e.btcMove>=.25&&e.sign*(e.c-e.b)>=.08)
  return result("WATCH","Potential "+e.next+" reversal: BTC is moving against the old "+e.old+" direction and the Kalshi quote is weakening. Wait for full confirmation.",{from_direction:e.old,quote_midpoint:current,live_quote_midpoint:live,btc_move_atr:e.btcMove,confirmed_at:null,watch_direction:e.next});
 if(side(prev2)&&side(prev2)===side(prev1)&&!e)return result("UNAVAILABLE","Completed BTC minute candles are missing or stale.");
 return result("NO_FLIP","No confirmed quote-and-BTC reversal.");
}
export function applyMarketFlipProtection(signal={},flip={}){
 const out={...signal,market_flip:flip};
 if(flip.status!=="CONFIRMED"||!["UP","DOWN"].includes(flip.confirmed_direction))return out;
 const direction=flip.confirmed_direction;
 if(out.forecast)out.forecast={...out.forecast,live_bias:direction,live_pressure:flip.reason};
 if(["UP","DOWN"].includes(out.direction)&&out.direction!==direction){
  out.direction="WAIT"; out.setup="NONE";out.confidence=null;out.bucko_signal="WAIT";out.invalidation=null;out.main_target=null;
  out.main={...(out.main||{}),direction:"WAIT",setup:"NONE",invalidation:null,decision:flip.reason};
  out.reasons=[flip.reason,...(out.reasons||[])];out.paper_executable=false;
 }
 if(["UP","DOWN"].includes(out.scalp?.direction)&&out.scalp.direction!==direction)out.scalp={...out.scalp,direction:"WAIT",setup:"NONE",target:null,trigger:null,invalidation:null,quality_score:null,contract_side:null,contract_entry_ask:null,contract_bid:null,estimated_fee:null,warning:flip.reason,confirmation:flip.reason};
 return out;
}
