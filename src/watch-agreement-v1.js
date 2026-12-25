// Pre-registered directional WATCH only. Never imported by the production entry engine.
// This module requires already-retrieved, source-matched public history; no network calls.
import {predictiveRead} from "./strategy.js";
export const ID="WATCH_MARKET_CANDLE_STRIKE_12M_20261225_V1";
export const LOCKED_START=Date.parse("2026-12-25T20:45:00Z")/1000;
export const SOURCE="Binance.US BTCUSDT";
const dir=x=>["UP","DOWN"].includes(x)?x:null;
const fail=reason=>({model:ID,mode:"WATCH_ONLY_RESEARCH",available:false,watch:null,executable:false,reason});
const finite=x=>x!==null&&x!==undefined&&x!==""&&Number.isFinite(Number(x));
export function classifyWatch({strict,score,midpointUp,spot,strike}={}){
 const neutral=strict==="NEUTRAL",midpoint=finite(midpointUp)&&Number(midpointUp)>0&&Number(midpointUp)<1?(Number(midpointUp)>=.5?"UP":"DOWN"):null;
 const strong=midpoint&&Math.max(Number(midpointUp),1-Number(midpointUp))>=.65;
 const candle=typeof score==="number"&&Number.isFinite(score)?score>0?"UP":score<0?"DOWN":null:null;
 const strikeSide=finite(spot)&&finite(strike)&&Number(strike)>0?Number(spot)>Number(strike)?"UP":Number(spot)<Number(strike)?"DOWN":null:null;
 const watch=neutral&&strong&&candle&&candle===midpoint&&strikeSide===midpoint?midpoint:null;
 return {model:ID,mode:"WATCH_ONLY_RESEARCH",watch,executable:false,strict:dir(strict),midpoint,strong_quote:neutral&&strong?midpoint:null,strict_conflicts_quote:!!dir(strict)&&!!midpoint&&strict!==midpoint,candle,strike_side:strikeSide};
}
function quote(q){const b=q?.yes_bid?.close_dollars,a=q?.yes_ask?.close_dollars;if(!finite(b)||!finite(a)||!(0<+b&&+b<+a&&+a<1))return null;return (+a + +b)/2;}
function valid(c,t){return c.time===t&&["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0;}
export function evaluateWatch({market,candles=[],quoteCandles=[],source,developmentOnly=false}={}){
 if(source!==SOURCE)return fail("Exact Binance.US source required.");
 if(!market||!Number.isInteger(market.open_ts)||!Number.isInteger(market.close_ts)||market.close_ts-market.open_ts!==900||!finite(market.strike)||Number(market.strike)<=0)return fail("Verified 15-minute contract and strike required.");
 if(!developmentOnly&&market.open_ts<LOCKED_START)return fail("Contract opened before prospective lock.");
 const t=market.close_ts-720,now=t*1000,q=quote(quoteCandles.find(x=>x.end_period_ts===t));
 if(q===null)return fail("Exact completed Kalshi quote missing.");
 const history=candles.filter(c=>c.time>=now-359*60000&&c.time<now).sort((a,b)=>a.time-b.time);
 if(history.length!==359||history.some((c,i)=>!valid(c,now-(359-i)*60000)))return fail("Exact 359 completed source candles missing.");
 const forecast=predictiveRead(history,now,market.close_ts*1000,Number(market.strike),market.open_ts*1000);
 return {...classifyWatch({strict:forecast.bias,score:forecast.score,midpointUp:q,spot:history.at(-1).close,strike:Number(market.strike)}),available:true,decision_ts:t,history_kind:developmentOnly?"DEVELOPMENT_ONLY":"FROZEN_FORWARD_REPLAY",source:SOURCE};
}
export function scoreWatch(reading,settlement){if(!dir(settlement))throw Error("Official UP/DOWN settlement required");return {...reading,settlement,watch_correct:reading.watch?reading.watch===settlement:null,midpoint_correct:reading.midpoint?reading.midpoint===settlement:null,strong_quote_correct:reading.strong_quote?reading.strong_quote===settlement:null,strict_correct:reading.strict?reading.strict===settlement:null,net:null};}
export function summarizeWatch(records){const total=records.length,available=records.filter(r=>r.available);function stat(key){const calls=available.filter(r=>dir(r[key])),wins=calls.filter(r=>r[key]===r.settlement).length;return {calls:calls.length,correct:wins,wrong:calls.length-wins,accuracy:calls.length?wins/calls.length:null,coverage:total?calls.length/total:null,by_direction:Object.fromEntries(["UP","DOWN"].map(side=>{const s=calls.filter(r=>r[key]===side),w=s.filter(r=>r[key]===r.settlement).length;return [side,{calls:s.length,correct:w,wrong:s.length-w,accuracy:s.length?w/s.length:null}]}))}}return {total,available:available.length,unavailable:total-available.length,strict:stat("strict"),market_midpoint:stat("midpoint"),strong_quote_neutral:stat("strong_quote"),watch:stat("watch"),strict_quote_disagreements:available.filter(r=>r.strict_conflicts_quote).length,net:null};}

/** Preserve the old 35-bar input request even if market pagination spans gaps. */
export function boundedForwardLookback(spanMinutes){
 if(!Number.isFinite(spanMinutes)||spanMinutes<0||spanMinutes+35>1000)throw Error("Replay window too large for bounded provider requests.");
 return Math.min(359,Math.floor(1000-spanMinutes));
}
