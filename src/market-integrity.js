// Normalized dollar prices only. A listing and a book are separate observations.
import {evaluatePaperEntry} from "./trade-decision.js";
export function activeQuarter(m,now){
 const start=Date.parse(m?.open_time),end=Date.parse(m?.close_time);
 return /^KXBTC15M-[A-Z0-9-]+$/.test(m?.ticker||"")&&start%900000===0&&end-start===900000&&start<=now&&now<end;
}
export function finalResult(m,ticker){
 const result=String(m?.result||"").toLowerCase();
 return ticker&&m?.ticker===ticker&&m.status==="finalized"&&["yes","no","void"].includes(result)?result:null;
}
export function bookQuote(book,direction){
 if(!["UP","DOWN"].includes(direction))return null;
 function level(name,ask){
  const rows=book?.[name];if(!Array.isArray(rows)||!rows.length)return null;
  let best=null,size=0;
  for(const row of rows){
   if(!Array.isArray(row))return null;
   const [p,q]=row;
   if(!Number.isFinite(p)||p<=0||p>=1||!Number.isFinite(q)||q<=0)return null;
   if(best===null||(ask?p<best:p>best)){best=p;size=q;}
   else if(p===best)size+=q;
  }
  return {price:best,depth:Math.floor(size+1e-9)};
 }
 const side=direction==="UP"?"yes":"no",other=direction==="UP"?"no":"yes";
 const bid=level(side+"_bids_top",false),ask=level(side+"_asks_top",true);
 const opposite=level(other+"_bids_top",false),inverse=level(other+"_asks_top",true);
 if(!bid||!ask||!opposite||!inverse||bid.price>=ask.price||bid.depth<1||ask.depth<1||
    Math.abs(ask.price+opposite.price-1)>1e-7||Math.abs(bid.price+inverse.price-1)>1e-7||
    ask.depth!==opposite.depth||bid.depth!==inverse.depth)return null;
 return {bid:bid.price,ask:ask.price,bid_depth:bid.depth,ask_depth:ask.depth};
}
export function bookEntry({direction,market,orderbook,now,startedAt,blockedReason}){
 const q=bookQuote(orderbook,direction),secondsRemaining=Math.floor((Date.parse(market?.close_time)-now)/1000);
 const reason=!activeQuarter(market,now)?"Waiting for the current 15-minute contract.":
  !(Number(market.floor_strike??market.cap_strike)>0)?"The official target is not available.":
  !Number.isFinite(startedAt)||startedAt>now||now-startedAt>10000?"Snapshot too old for an entry.":
  !q?"Two-sided book missing, inconsistent or below one contract.":blockedReason;
 const prefix=direction==="UP"?"yes":"no";
 const priced=q?{ticker:market?.ticker,[prefix+"_bid_dollars"]:q.bid,[prefix+"_ask_dollars"]:q.ask}:market;
 const entry=evaluatePaperEntry({direction,market:priced,secondsRemaining,blockedReason:reason});
 // This is a mechanical cap on the current quote, never a fair-value estimate.
 const cap=entry.eligible?Math.min(.9899,Number((q.bid+entry.maximum_spread).toFixed(4))):null;
 return {...entry,decision_at:now,review_at:Math.min(Math.floor(now/60000)*60000+60000,Date.parse(market?.close_time)||Infinity),
  ...(q?{ask_depth:q.ask_depth,bid_depth:q.bid_depth,quote_source:"NORMALIZED_ORDER_BOOK"}:{}),max_ask:cap};
}
