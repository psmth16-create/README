import {evaluatePaperEntry} from "./trade-decision.js";
import {captureDecisionAttribution} from "./tape-attribution.js";
import {HORIZONS,HORIZON_RETENTION_DAYS,horizonStart,horizonDayKey,horizonRetentionKey,horizonCapture,newHorizonBucket,scoreHorizonContract,horizonSummary} from "./tape-horizons.js";

// Independent, bounded, paper-only record of the scheduled dashboard decision.
// This is NOT a position ledger; it observes the pre-D1 strategy/quote gate.
// No user data, orders, fills, balance or post-D1 learning/risk state are stored.
const MIN=60000, RETENTION=3*86400000, MAX_CONTRACTS=300, MAX_PENDING=4;
const dir=x=>["UP","DOWN"].includes(x)?x:null;
const bounded=(v,n=200)=>typeof v==="string"?v.slice(0,n):null;
const validTicker=t=>typeof t==="string"&&/^KXBTC15M-[A-Z0-9-]{8,64}$/.test(t);
const key=(close,ticker)=>"c:"+String(close).padStart(13,"0")+":"+ticker;
const pendingKey=(when,k)=>"p:"+String(when).padStart(13,"0")+":"+k;
const iso=t=>new Date(t).toISOString();
const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const HEALTH_GRACE=5*MIN, HEALTH_STALE=3*MIN;
const response=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});

export function tapeObservation(snapshot,now=Date.now(),scheduledAt=Math.floor(now/MIN)*MIN){
 const m=snapshot?.kalshi?.market,s=snapshot?.signal||{},f=s.forecast||{},e=s.paper_entry||{};
 const open=Date.parse(m?.open_time),close=Date.parse(m?.close_time),snapshotAt=Date.parse(snapshot?.timestamp);
 // Never assign a missing or expired market to an invented contract.
 if(!snapshot?.kalshi?.ok||!validTicker(m?.ticker)||!Number.isFinite(open)||!Number.isFinite(close)||close-open!==15*MIN||now<open||now>=close||!Number.isFinite(snapshotAt)||snapshotAt>now||now-snapshotAt>MIN)
  return null;
 const forecast=dir(f.bias),strategy=dir(s.direction),entry=dir(e.direction);
 const watch=strategy||(s.market_flip?.status==="CONFIRMED"?dir(s.market_flip.confirmed_direction):null)||(s.market_flip?.status==="WATCH"?dir(s.market_flip.watch_direction):null)||forecast||dir(f.short_term_bias)||dir(f.live_bias);
 // Preserve the actual dashboard eligibility, and independently fail closed when
 // recorded evidence cannot support a hypothetical one-unit quote at this time.
 const buy=Boolean(e.eligible===true&&entry&&entry===strategy);
 const verified=evaluatePaperEntry({direction:entry,market:m,secondsRemaining:(close-now)/1000});
 const quoteValid=buy&&verified.eligible===true&&[e.bid,e.ask,e.fee].every(Number.isFinite)&&e.bid===verified.bid&&e.ask===verified.ask&&e.fee===verified.fee;
 return {ticker:m.ticker,open,close,observed_at:now,snapshot_at:snapshotAt,scheduled_at:Number.isFinite(scheduledAt)?scheduledAt:null,minute:Math.floor(now/MIN)*MIN,
  forecast:forecast||"WAIT",strategy:strategy||"WAIT",decision:buy?"BUY "+entry:watch?"WATCH "+watch:"WAIT",
  eligible:buy,quote_eligible:quoteValid,quote:quoteValid?{bid:e.bid,ask:e.ask,estimated_fee:e.fee}:null,
  reason:bounded(e.reason),forecast_reason:bounded(f.reason),setup:bounded(s.setup,80),entry_status:bounded(e.status,60),
  reasons:(Array.isArray(s.reasons)?s.reasons:[]).slice(0,6).map(r=>bounded(r,140)).filter(Boolean),
  score:num(f.score),strike:num(m.floor_strike??m.cap_strike),spot:num(s.metrics?.price),
  candle_source:bounded(snapshot.candles?.source,100),flip:bounded(s.market_flip?.status,40),
  ...(HORIZONS.includes(Math.floor((scheduledAt-open)/MIN))?{attribution:captureDecisionAttribution(snapshot,quoteValid,now)}:{})};
}

function summarize(rows){
 const score=items=>{
  const called=items.filter(r=>dir(r.direction)),correct=called.filter(r=>r.correct===true).length,wrong=called.filter(r=>r.correct===false).length;
  return {observations:items.length,directional:called.length,coverage:items.length?called.length/items.length:null,correct,wrong,accuracy:correct+wrong?correct/(correct+wrong):null,
   by_direction:Object.fromEntries(["UP","DOWN"].map(d=>{const a=called.filter(r=>r.direction===d),c=a.filter(r=>r.correct===true).length,w=a.filter(r=>r.correct===false).length;return [d,{calls:a.length,correct:c,wrong:w,accuracy:c+w?c/(c+w):null}];}))};
 };
 const result=(r,d)=>dir(d)&&["UP","DOWN"].includes(r.result)?r.result===d:null;
 const forecasts=[],firstForecasts=[],buys=[],counts={WAIT:0,"WATCH UP":0,"WATCH DOWN":0,"BUY UP":0,"BUY DOWN":0};
 let eligible=0,priced=0,settled=0,voids=0;
 for(const r of rows){
  if(dir(r.result))settled++;if(r.result==="VOID")voids++;
  for(const o of r.observations){
   counts[o.decision]++;if(o.eligible)eligible++;if(o.quote_eligible)priced++;
   forecasts.push({direction:o.forecast,correct:result(r,o.forecast)});
  }
  const f=r.observations.find(o=>dir(o.forecast));firstForecasts.push({direction:f?.forecast||"WAIT",correct:result(r,f?.forecast)});
  // The first quote-eligible BUY per contract only; no repeated simulated profits.
  const b=r.observations.find(o=>o.quote_eligible);
  if(b){const direction=b.strategy,correct=result(r,direction);buys.push({direction,correct,net:correct===null?null:Number(((correct?1:0)-b.quote.ask-b.quote.estimated_fee).toFixed(4))});}
 }
 const pricedSettled=buys.filter(r=>r.net!==null);
 const net=a=>a.length?Number(a.reduce((n,r)=>n+r.net,0).toFixed(4)):null;
 return {contracts:rows.length,settled_contracts:settled,void_contracts:voids,pending_contracts:rows.length-settled-voids,decisions:counts,
  strategy_eligible_minutes:eligible,quote_eligible_minutes:priced,forecast_minutes:score(forecasts),first_forecast_per_contract:score(firstForecasts),
  first_quote_eligible_buy_per_contract:{...score(buys),coverage:rows.length?buys.length/rows.length:null,settled:pricedSettled.length,hypothetical_net:net(pricedSettled),net_by_direction:Object.fromEntries(["UP","DOWN"].map(d=>[d,net(pricedSettled.filter(r=>r.direction===d))]))}};
}

// Only a single compact row is read; no report scans or raw decision fields.
export function paperTapeHealth(meta,now=Date.now()){
 const first=num(meta?.first_attempt_at),attempt=num(meta?.latest_attempt_at),capture=num(meta?.latest_observation_at),gap=num(meta?.latest_gap_at);
 const status=capture===null?(first!==null&&now-first<HEALTH_GRACE?"COLLECTING":"EMPTY"):now-capture>=HEALTH_STALE?"STALE":gap!==null&&gap>capture?"GAP":"HEALTHY";
 return {ok:true,status,as_of:iso(now),first_attempt_at:first,latest_attempt_at:attempt,latest_observation_at:capture,latest_gap_at:gap,observations_recorded:Number.isSafeInteger(meta?.observations_recorded)?meta.observations_recorded:0,scope:"Since health tracking enabled",freshness_limit_ms:HEALTH_STALE,initial_grace_ms:HEALTH_GRACE};
}

export class PaperDecisionTape{
 constructor(state){this.storage=state.storage;}
 async fetch(request){
  const path=new URL(request.url).pathname,now=Date.now(),store=this.storage;
  try{
   if(path==="/health"&&request.method==="GET")return response(paperTapeHealth(await store.get("health"),now));
   if(path==="/report"&&request.method==="GET"){
    const rows=[...(await store.list({prefix:"c:",start:"c:"+String(now-RETENTION),reverse:true,limit:MAX_CONTRACTS})).values()];
    const gaps=await store.get("gaps")||[];
    const meta=await store.get("health");
    const buckets=[...(await store.list({prefix:"h:",start:horizonRetentionKey(now),limit:HORIZON_RETENTION_DAYS})).values()];
    return response({ok:true,as_of:iso(now),mode:"PAPER_OBSERVATION_ONLY",retention_days:3,scope:"Scheduled dashboard snapshot, pre-D1 learning/risk gate. No orders or fills. Estimated one-unit entry at verified ask, held to official settlement; excludes unverified quotes and voids. Minute observations are correlated; first-forecast-per-contract is the independent window view.",
      gap_minutes:gaps.filter(t=>t>=now-RETENTION).length,latest_observation_at:rows[0]?.observations.at(-1)?.observed_at??null,summary:summarize(rows),exact_horizon_summary:horizonSummary(buckets,meta?.horizons_start_at,now,meta?.attribution_start_at),
      recent_contracts:rows.slice(0,16).map(({pending_key,...r})=>({...r,observations:r.observations.map(o=>({...o,forecast_correct:dir(o.forecast)&&dir(r.result)?o.forecast===r.result:null})),first_quote_eligible_buy:r.observations.find(o=>o.quote_eligible)?(()=>{const o=r.observations.find(o=>o.quote_eligible),correct=dir(r.result)?o.strategy===r.result:null;return {observed_at:o.observed_at,direction:o.strategy,correct,hypothetical_net:correct===null?null:Number(((correct?1:0)-o.quote.ask-o.quote.estimated_fee).toFixed(4))};})():null}))});
   }
   if(request.method!=="POST")return response({ok:false},404);
   const body=await request.json();
   if(path==="/collect"){
    const o=body.observation;
    return await store.transaction(async tx=>{
     const meta=await tx.get("health")||{first_attempt_at:now,latest_attempt_at:now,latest_observation_at:null,latest_gap_at:null,observations_recorded:0};
     if(!Number.isFinite(meta.horizons_start_at))meta.horizons_start_at=horizonStart(now);
     if(!Number.isFinite(meta.attribution_start_at))meta.attribution_start_at=horizonStart(now);
     const oldBuckets=await tx.list({prefix:"h:",end:horizonRetentionKey(now),limit:4});
     for(const [k] of oldBuckets)await tx.delete(k);
     // A small expiry index prevents a ticker with revised close metadata from
     // contributing twice; markers expire alongside their aggregate day.
     const oldSeen=await tx.list({prefix:"hx:",end:"hx:"+horizonRetentionKey(now).slice(2),limit:16});
     for(const [k,marker] of oldSeen){if(await tx.get(marker)==="h:"+k.slice(3,13))await tx.delete(marker);await tx.delete(k);}
     // At most 3 days of raw rows; daily aggregates already preserve final results.
     const old=await tx.list({prefix:"c:",end:"c:"+String(now-RETENTION),limit:16});
     for(const [k,r] of old){
      if(r.open>=meta.horizons_start_at&&r.result===null&&horizonDayKey(r.close)>=horizonRetentionKey(now)){const day=horizonDayKey(r.close),bucket=await tx.get(day)||newHorizonBucket();bucket.expired_unsettled++;await tx.put(day,bucket);}
      if(r.pending_key)await tx.delete(r.pending_key);await tx.delete(k);
     }
     meta.latest_attempt_at=now;
     if(!o){
      meta.latest_gap_at=now;
      const gaps=(await tx.get("gaps")||[]).filter(t=>t>=now-RETENTION),minute=Math.floor(now/MIN)*MIN;
      if(!gaps.includes(minute))await tx.put("gaps",[...gaps,minute].slice(-4321));
     }else{
      if(!validTicker(o.ticker)||!Number.isFinite(o.close)||!Number.isFinite(o.observed_at)||o.close-o.open!==15*MIN||o.observed_at<o.open||o.observed_at>=o.close||Math.abs(now-o.observed_at)>2*MIN)return response({ok:false,error:"Invalid observation"},400);
      const k=key(o.close,o.ticker),r=await tx.get(k)||{ticker:o.ticker,open:o.open,close:o.close,observations:[],result:null,pending_key:pendingKey(o.close,k)};
      let horizonChanged=false;
      if(r.result===null&&r.open>=meta.horizons_start_at){
       const h=horizonCapture(o);
       if(h&&!r.horizon_observations?.[h.h]){r.horizon_observations??={};r.horizon_observations[h.h]=h;horizonChanged=true;}
      }
      if(r.result===null&&!r.observations.some(x=>x.minute===o.minute)&&r.observations.length<16){
       const fresh=!r.observations.length;
       r.observations.push(o);r.observations.sort((a,b)=>a.observed_at-b.observed_at);
       await tx.put(k,r);
       if(fresh)await tx.put(r.pending_key,k);
       meta.latest_observation_at=Math.max(meta.latest_observation_at??0,o.observed_at);
       meta.observations_recorded++;
      }else if(horizonChanged)await tx.put(k,r);
     }
     await tx.put("health",meta);
     const due=await tx.list({prefix:"p:",end:"p:"+String(now+1),limit:MAX_PENDING});
     return response({ok:true,due:[...due].map(([pending_key,k])=>({pending_key,key:k,ticker:k.split(":")[2]}))});
    });
   }
   if(path==="/resolve"){
    if(!Array.isArray(body.results)||body.results.length>MAX_PENDING)return response({ok:false},400);
    await store.transaction(async tx=>{
     const meta=await tx.get("health"),start=meta?.horizons_start_at,attributionStart=meta?.attribution_start_at;
     for(const item of body.results){
      const k=await tx.get(item.pending_key);
      if(k!==item.key)continue;
      const r=await tx.get(k);if(!r||r.result!==null||r.pending_key!==item.pending_key||now<r.close)continue;
      await tx.delete(item.pending_key);
      if(item.status==="finalized"&&["UP","DOWN","VOID"].includes(item.result)){
       r.result=item.result;r.official_status=item.status;r.settled_verified_at=now;r.official_settlement_time=bounded(item.settlement_time,80);r.pending_key=null;
       if(Number.isFinite(start)&&r.open>=start&&horizonDayKey(r.close)>=horizonRetentionKey(now)){
        const day=horizonDayKey(r.close),seen="hs:"+r.ticker;
        if(!await tx.get(seen)){
         const bucket=await tx.get(day)||newHorizonBucket();scoreHorizonContract(bucket,r,{attribute:Number.isFinite(attributionStart)&&r.open>=attributionStart});await tx.put(day,bucket);
         await tx.put(seen,day);await tx.put("hx:"+day.slice(2)+":"+r.ticker,seen);
        }
       }
      }else{
       // Retry unresolved official results later; stale/unavailable contracts
       // never block newer windows or acquire fabricated outcomes.
       r.pending_key=pendingKey(now+5*MIN,k);await tx.put(r.pending_key,k);
      }
      await tx.put(k,r);
     }
    });return response({ok:true});
   }
   return response({ok:false},404);
  }catch{return response({ok:false,error:"Independent paper tape unavailable; no observation assumed."},503);}
 }
}
async function call(env,path,body){
 const binding=env.PAPER_DECISION_TAPE;
 if(!binding)throw Error("Paper decision tape binding unavailable");
 const stub=binding.get(binding.idFromName("btc-paper-tape-v1"));
 const res=await stub.fetch("https://paper-tape.internal"+path,body===undefined?{method:"GET"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 const data=await res.json();
 if(!res.ok||data.ok!==true)throw Error(data.error||"Paper tape unavailable");
 return data;
}
export async function collectPaperTape(env,snapshot,lookup,now=Date.now(),scheduledAt=Math.floor(now/MIN)*MIN){
 if(!env.PAPER_DECISION_TAPE)return {ok:false,error:"Paper decision tape binding unavailable"};
 try{
  const data=await call(env,"/collect",{observation:tapeObservation(snapshot,now,scheduledAt)});
  if(data.due.length){
   const results=await Promise.all(data.due.map(async item=>{
    try{
     const m=(await lookup(item.ticker))?.market;
     const raw=String(m?.result||"").toLowerCase(),status=String(m?.status||"").toLowerCase();
     // REST finalized is terminal. The preceding determined, disputed and amended
     // statuses can expose a result before payout, and must remain pending.
     // https://docs.kalshi.com/getting_started/market_lifecycle
     return {...item,status,result:m?.ticker===item.ticker&&status==="finalized"?({yes:"UP",no:"DOWN",void:"VOID"}[raw]||null):null,settlement_time:m?.settlement_ts||m?.settled_time||null};
    }catch{return {...item,result:null};}
   }));
   await call(env,"/resolve",{results});
  }
  return {ok:true};
 }catch(e){return {ok:false,error:String(e.message||e)};}
}
export async function readPaperTape(env){
 try{return await call(env,"/report");}catch{return {ok:false,error:"Independent paper tape unavailable; no observation assumed."};}
}

// The external health API forwards only validated coarse fields. Never return
// raw DO payloads or provider error strings to the monitor.
export async function readPaperTapeHealth(env){
 try{
  const data=await call(env,"/health");
  if(!["COLLECTING","EMPTY","STALE","GAP","HEALTHY"].includes(data.status))throw Error("Tape status unavailable");
  return paperTapeHealth(data);
 }catch{return {ok:false,status:"UNAVAILABLE",latest_observation_at:null,observations_recorded:null};}
}
