// Cache only source-specific, completed 1m OHLCV. Never live ticks, books or quotes.
const MINUTE=60000;
const finite=v=>v!==null&&v!==undefined&&v!==""&&typeof v!=="boolean"&&Number.isFinite(Number(v));
const numeric=(row,indices)=>Array.isArray(row)&&indices.every(i=>finite(row[i]));
export const completedMinute=now=>Math.floor(now/MINUTE)*MINUTE;
export function binanceCompletedRow(row){
 if(!numeric(row,[0,1,2,3,4,5,6]))return null;
 const time=Number(row[0]);if(+row[6]!==time+MINUTE-1)return null;
 const candle={time,open:+row[1],high:+row[2],low:+row[3],close:+row[4],volume:+row[5]};
 // Same verified Binance.US response, optional research fields. Invalid/missing
 // extras never alter the original OHLCV acceptance or primary strategy.
 if(numeric(row,[7,10])&&[row[7],row[10]].every(v=>typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&+row[7]>=0&&+row[10]>=0&&+row[10]<=+row[7]+1e-5){candle.quoteVolume=+row[7];candle.takerQuoteVolume=+row[10];}
 return candle;
}
export function krakenCompletedRow(row){
 if(!numeric(row,[0,1,2,3,4,6]))return null;
 return {time:+row[0]*1000,open:+row[1],high:+row[2],low:+row[3],close:+row[4],volume:+row[6]};
}
export function coinbaseCompletedRow(row){
 if(!numeric(row,[0,1,2,3,4,5]))return null;
 return {time:+row[0]*1000,low:+row[1],high:+row[2],open:+row[3],close:+row[4],volume:+row[5]};
}
export function verifyCompletedCandles(rows,normalize,minute,minimum){
 if(!Array.isArray(rows)||!Number.isInteger(minimum)||minimum<1||minute%MINUTE!==0)throw Error("Completed candle input unavailable.");
 const candles=[];
 for(const row of rows){
  const c=normalize(row);
  if(!c||!Number.isInteger(c.time)||c.time%MINUTE!==0)throw Error("Malformed candle row.");
  // A request started before the boundary cannot certify a candle that was
  // still open at its start, even when the response arrives after it closes.
  if(c.time>=minute)continue;
  if(!["open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))||!(c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0))throw Error("Malformed completed candle.");
  candles.push(c);
 }
 candles.sort((a,b)=>a.time-b.time);
 if(candles.length<minimum||candles.at(-1)?.time!==minute-MINUTE||candles.some((c,i)=>i>0&&c.time!==candles[i-1].time+MINUTE))throw Error("Exact latest closed minute or contiguous candle history unavailable.");
 return Object.freeze(candles.map(c=>Object.freeze(c)));
}
export function createCompletedMinuteReader({clock=()=>Date.now()}={}){
 const slots=new Map();
 return async function read({source,limit,minimum,load,normalize}){
  if(typeof source!=="string"||!source||!Number.isInteger(limit)||limit<minimum||minimum<1)throw Error("Invalid completed candle request.");
  const key=source+"|"+limit+"|"+minimum,minute=completedMinute(clock());
  const prior=slots.get(key);
  if(prior?.minute===minute){
   if(prior.result)return prior.result;
   if(prior.promise)return prior.promise;
  }
  const slot={minute,result:null,promise:null};slots.set(key,slot);
  const task=Promise.resolve().then(load).then(rows=>{
   const candles=verifyCompletedCandles(rows,normalize,minute,minimum);
   if(completedMinute(clock())!==minute)throw Error("Completed candle minute advanced during source request; next read uses the new minute.");
   const result=Object.freeze({source,minute,latest_completed_at:minute,candles});
   if(slots.get(key)===slot)slot.result=result;
   return result;
  }).catch(error=>{
   // No negative or stale-cache success. A new call may retry the source or fall back.
   if(slots.get(key)===slot)slots.delete(key);
   throw error;
  }).finally(()=>{slot.promise=null;});
  slot.promise=task;return task;
 };
}
