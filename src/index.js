import {ownerPatternScanner,publicPatternCandles,evaluateSnapshotPatternCheckpoint} from "./owner-pattern-scanner.js";
import {ownerIndicatorView} from "./owner-indicator-view.js";
import {ownerVolatilityResearch} from "./owner-volatility-research.js";
import {ownerExperimentalPriceForecast} from "./owner-experimental-forecast.js";
import {OWNER_LATE_PREVIEW,captureOwnerLatePreview,ownerLatePreview} from "./owner-late-preview.js";
import { analyzeMarket, backtest15m } from "./strategy.js";
import {createCompletedMinuteReader,binanceCompletedRow,krakenCompletedRow,coinbaseCompletedRow} from "./completed-minute-candles.js";
import {createSnapshotReader,within,coherentSnapshot,staleSnapshot} from "./snapshot-cache.js";
import {createOwnerBrtiReader} from "./owner-brti.js";
import {createOwnerKalshiReferenceReader} from "./owner-kalshi-reference.js";
import { VisitorAdmissions, visitorTicket, digestVisitorTicket, stableVisitorId, visitorPasswordIsValid, visitorClientKey, admissionCall, visitorStatus, sameOriginPost, boundedForm, visitorAllowed, accessLogin, visitorLogin, waitingPage, logoutPage, revokeRedirectScript, ownerAdmissionPanel, ownerAdmissionScript } from "./visitor-admission.js";
import { PaperDecisionTape, collectPaperTape, readPaperTape, readPaperTapeIndicatorOutcomes, readPaperTapeHealth } from "./paper-tape.js";
export { VisitorAdmissions, PaperDecisionTape };
import { detectMarketFlip, applyMarketFlipProtection } from "./market-flip.js";
import { createUsLiveShadowReader,US_RESEARCH_ID,US_RESEARCH_SOURCE } from "./us-research.js";
import {bookEntry,bookQuote,activeQuarter,finalResult} from "./market-integrity.js";
import { paperDirectionFromStrategy } from "./trade-decision.js";
import { buildLearningReport, learningEntryGate } from "./learning.js";
import { buildExitAdvisor } from "./exit-advisor.js";
import {retryTracking,isDailyD1QuotaError} from "./tracking-retry.js";
import { snapshotSourceChecks, buildTrackingHealth } from "./tracking.js";
import { createDashboardReportReader, refreshDashboardReport, isReportRefreshSlot, isBacktestRefreshSlot, isMaintenanceSlot, validVisitorId, ACTIVE_VISITOR_MS } from "./dashboard-reporting.js";

const BASE="https://external-api.kalshi.com/trade-api/v2";
const TRACKING_START = "1970-01-01T00:00:00.000Z";
// Source-matched exploratory research only; the global frozen model remains historical.
const readLiveResearch=createUsLiveShadowReader();
const readOwnerBrti=createOwnerBrtiReader();
const readOwnerKalshiReference=createOwnerKalshiReferenceReader();
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Cache-Control":"no-store"};
// Reuse the latest exchange snapshot between rapid browser polls.
const getCachedSnapshot=createSnapshotReader({read:()=>snapshot()});
const readCompletedMinute=createCompletedMinuteReader();
let settlementCheckAt=0,settlementCheckInFlight=null;
// Dashboard reads are cached; the scheduled collector is the single persistence writer.
const dashboardReports=createDashboardReportReader({edge:globalThis.caches?.default||null});
let partialBacktestCache=null,partialBacktestAt=0,partialBacktestInFlight=null;
let ownerStatsCache=null,ownerStatsAt=0,ownerStatsInFlight=null,ownerStatsTotals=null,ownerStatsTotalsAt=0;
let exitAdvisorCache=null,exitAdvisorCacheAt=0,exitAdvisorInFlight=null,exitAdvisorFailureAt=0,exitAdvisorFailure="";
let healthCache=null,healthCacheAt=0;
let flipQuoteKey=null,flipQuoteData=null,flipQuoteAt=0,flipQuoteInFlight=null;
let trackingSchemaCheckAt=0,trackingSchemaReady=false;
// Only the non-secret serving version ID. Never serialize the metadata binding or tags.
function releaseVersion(env){const id=env.CF_VERSION_METADATA?.id;return typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)?id.toLowerCase():null;}
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...CORS,"Content-Type":"application/json"}});


const enc=new TextEncoder();
const b64u=s=>btoa(s).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const unb64u=s=>atob(s.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((s.length+3)%4));
async function digest(value){return new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value)));}
function safeEqual(a,b){if(a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a[i]^b[i];return n===0;}
async function passwordMatches(input,expected){if(!expected||!input)return false;return safeEqual(await digest(input),await digest(expected));}
async function signSession(payload,secret){const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const body=b64u(JSON.stringify(payload));const sig=new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(body)));return body+"."+b64u(String.fromCharCode(...sig));}
async function readSession(request,secret){try{if(!secret)return null;const cookie=request.headers.get("Cookie")||"",raw=cookie.split(";").map(x=>x.trim()).find(x=>x.startsWith("__Host-kalshi_session="))?.split("=").slice(1).join("=");if(!raw)return null;const [body,sig]=raw.split(".");if(!body||!sig)return null;const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);const bytes=Uint8Array.from(unb64u(sig),c=>c.charCodeAt(0));if(!await crypto.subtle.verify("HMAC",key,bytes,enc.encode(body)))return null;const p=JSON.parse(unb64u(body));return p.exp>Date.now()?p:null;}catch{return null;}}
const cookie=(token,maxAge)=>"__Host-kalshi_session="+token+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+maxAge;
const ownerAttempts=new Map();
const ownerSession=s=>s?.role==="admin"&&s?.owner_v===2;
function ownerAttemptAllowed(k){
 const now=Date.now(),old=ownerAttempts.get(k);
 if(old&&old.until>now&&old.count>=8)return false;
 if(ownerAttempts.size>=512){for(const [key,item] of ownerAttempts)if(item.until<=now)ownerAttempts.delete(key);if(ownerAttempts.size>=512&&!ownerAttempts.has(k))ownerAttempts.delete(ownerAttempts.keys().next().value);}
 ownerAttempts.set(k,{count:old&&old.until>now?old.count+1:1,until:old&&old.until>now?old.until:now+60000});
 return true;
}
const endVisitorResponse=()=>new Response(JSON.stringify({ok:false,error:"Visitor access ended."}),{status:401,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Visitor-Ended":"1"}});
const authRedirect=(path,token="",lifetime=0)=>new Response(null,{status:303,headers:{Location:path,"Set-Cookie":cookie(token,lifetime),"Cache-Control":"no-store","Referrer-Policy":"same-origin"}});


async function getJson(url,init={}){
  let lastError=null;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const r=await fetch(url,{...init,signal:AbortSignal.timeout(8000),headers:{"Accept":"application/json",...(init.headers||{})}});
      if(!r.ok){
        const error=new Error("HTTP "+r.status+" from "+new URL(url).hostname);
        if(r.status<500)throw Object.assign(error,{permanent:true});
        lastError=error;
      }else return await r.json();
    }catch(e){lastError=e;if(e?.permanent)throw e;}
  }
  throw lastError||new Error("Request failed after 3 attempts.");
}
function firstKrakenResult(result){return result?.result?Object.entries(result.result).find(([key])=>key!=="last")?.[1]:null;}
function priceDollars(value){const n=Number(value);return Number.isFinite(n)?(n>1?n/100:n):null;}
function bestBid(levels){if(!Array.isArray(levels)||!levels.length)return null;return levels.reduce((best,row)=>priceDollars(row[0])>(priceDollars(best?.[0])??-Infinity)?row:best,levels[0])?priceDollars(levels.reduce((best,row)=>priceDollars(row[0])>priceDollars(best[0])?row:best,levels[0])[0]):null;}
function topSize(levels){if(!Array.isArray(levels)||!levels.length)return null;return Number(levels.reduce((a,b)=>priceDollars(b[0])>priceDollars(a[0])?b:a,levels[0])[1]);}
function depthSize(levels,n=5){if(!Array.isArray(levels))return 0;return levels.slice().sort((a,b)=>priceDollars(b[0])-priceDollars(a[0])).slice(0,n).reduce((sum,row)=>sum+Number(row[1]||0),0);}
function topLevels(levels,side="bid",n=5){if(!Array.isArray(levels))return[];return levels.map(row=>[priceDollars(row[0]),Number(row[1]||0)]).filter(row=>row[0]!==null&&row[0]>=0&&row[0]<=1).sort((a,b)=>side==="ask"?a[0]-b[0]:b[0]-a[0]).slice(0,n);}
function asksFromBids(levels,n=5){return topLevels(levels,"bid",100).map(([p,q])=>[Number((1-p).toFixed(4)),q]).sort((a,b)=>a[0]-b[0]).slice(0,n);}
async function getBinanceJson(path){
  const hosts=["https://api.binance.us"];
  const attempts=hosts.map(async host=>{
    const response=await fetch(host+path,{headers:{"Accept":"application/json","User-Agent":"BTC-Kalshi-PaperBot/1.1"},signal:AbortSignal.timeout(6500),cache:"no-store"});
    if(!response.ok)throw new Error(host+" returned HTTP "+response.status);
    const data=await response.json();
    if(!data||typeof data!=="object"||(Array.isArray(data)&&!data.length))throw new Error(host+" returned empty data");
    return {data,source:new URL(host).hostname};
  });
  try{return await Promise.any(attempts);}
  catch(error){const messages=(error.errors||[]).map(x=>String(x?.message||x));throw new Error("All Binance public endpoints failed: "+messages.join(" | "));}
}
async function getBinanceKlines(limit,minimum=330){
  const hosts=["https://api.binance.us"];
  let best=null;const errors=[];
  for(const host of hosts){
    try{
      const response=await fetch(host+"/api/v3/klines?symbol=BTCUSDT&interval=1m&limit="+limit,{headers:{"Accept":"application/json","User-Agent":"BTC-Kalshi-PaperBot/1.1"},signal:AbortSignal.timeout(6500),cache:"no-store"});
      if(!response.ok)throw new Error(host+" returned HTTP "+response.status);
      const data=await response.json();
      if(!Array.isArray(data)||!data.length)throw new Error(host+" returned no candles");
      if(!best||data.length>best.data.length)best={data,source:new URL(host).hostname};
      if(data.length>=minimum)return best;
    }catch(e){errors.push(String(e.message||e));}
  }
  if(best&&best.data.length>=330)return best;
  throw new Error("No Binance source returned the required candle history. Best available: "+(best?.data?.length||0)+"; "+errors.join(" | "));
}
// Dedicated completed-candle cache; spot and book still use their original live fetches.
function verifiedBinanceCandles(limit,minimum){
 return readCompletedMinute({source:"api.binance.us",limit,minimum:330,normalize:binanceCompletedRow,load:async()=>{
  const r=await getBinanceKlines(limit,minimum);if(r.source!=="api.binance.us")throw Error("Unexpected Binance candle source.");return r.data;
 }});
}
function verifiedKrakenCandles(){
 return readCompletedMinute({source:"Kraken XBT/USD 1-minute OHLC",limit:720,minimum:35,normalize:krakenCompletedRow,load:async()=>{
  const r=await getJson("https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1");return firstKrakenResult(r);
 }});
}
function verifiedCoinbaseCandles(){
 return readCompletedMinute({source:"Coinbase Exchange BTC-USD 1-minute candles (fallback)",limit:300,minimum:35,normalize:coinbaseCompletedRow,load:()=>getJson("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60",{headers:{"User-Agent":"BTC-Kalshi-PaperBot/1.0"}})});
}
function candleMetadata(r,source){
 return {ok:r.candles.length>=35,forecast_ready:r.candles.length>=330,count:r.candles.length,source,error:null,latest_completed_at:new Date(r.latest_completed_at).toISOString()};
}
async function readFlipQuotes(market,now){
 const end=Math.floor(now/60000)*60,open=Date.parse(market?.open_time);
 if(!market?.ticker||!Number.isFinite(open)||end*1000-open<180000)return [];
 const key=market.ticker+"|"+end;
 if(flipQuoteKey===key&&flipQuoteData&&Date.now()-flipQuoteAt<60000)return flipQuoteData;
 if(flipQuoteKey===key&&flipQuoteInFlight)return flipQuoteInFlight;
 if(flipQuoteKey===key&&Date.now()-flipQuoteAt<10000)return [];
 flipQuoteKey=key;flipQuoteData=null;flipQuoteAt=Date.now();
 const request=(async()=>{try{
  const url=BASE+"/series/KXBTC15M/markets/"+encodeURIComponent(market.ticker)+"/candlesticks?start_ts="+Math.max(Math.floor(open/1000)+60,end-240)+"&end_ts="+end+"&period_interval=1";
  const response=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(1500)});
  if(!response.ok)return [];
  const data=await response.json(),rows=Array.isArray(data.candlesticks)?data.candlesticks:[];
  if(flipQuoteKey===key&&[end-120,end-60,end].every(t=>rows.some(r=>r.end_period_ts===t)))flipQuoteData=rows;
  return rows;
 }catch{return [];}finally{if(flipQuoteKey===key){flipQuoteAt=Date.now();flipQuoteInFlight=null;}}})();
 flipQuoteInFlight=request;return request;
}
function observedSpot(promise){return promise.then(payload=>({payload,observed_at:new Date().toISOString()}));}
async function snapshot(includeHistory=false){
  const snapshotStartedAt=new Date(Date.now()).toISOString();
  let flipQuotesPromise=null,researchPromise=null;
  const results=await Promise.allSettled([
    getJson(BASE+"/markets?series_ticker=KXBTC15M&status=open&limit=100"),
    observedSpot(getJson("https://api.coinbase.com/v2/prices/BTC-USD/spot")),
    observedSpot(getBinanceJson("/api/v3/ticker/price?symbol=BTCUSDT")),
    verifiedBinanceCandles(includeHistory?1000:360,includeHistory?900:330),
    observedSpot(getJson("https://api.kraken.com/0/public/Ticker?pair=XBTUSD")),
    verifiedKrakenCandles()
  ]);
  const out={timestamp:new Date(Date.now()).toISOString(),snapshot_started_at:snapshotStartedAt,kalshi:{ok:false,error:null,market:null,orderbook:null},coinbase:{ok:false,price:null,error:null},binance:{ok:false,price:null,error:null},kraken:{ok:false,price:null,error:null},candles:{ok:false,count:0,source:null,error:null},signal:{direction:"WAIT",setup:"NONE",confidence:null,reasons:["Signal not evaluated."],executable:false,mode:"PAPER_ONLY"}};
  if(results[0].status==="fulfilled"){
    try{
      const markets=results[0].value.markets||[],now=Date.now();
      // Kalshi's status filter is "open", but returned market.status is normally "active".
      const market=markets.filter(m=>m&&["active","open"].includes(String(m.status||"").toLowerCase()))
        .map(m=>({...m,_close:Date.parse(m.close_time||m.expiration_time||m.latest_expiration_time||"")}))
        .filter(m=>activeQuarter(m,now))
        .sort((a,b)=>a._close-b._close)[0];
      if(!market)out.kalshi.error="No future active KXBTC15M contract returned. Verify the series ticker and market listing.";
      else{
        if(!includeHistory){
          flipQuotesPromise=readFlipQuotes({ticker:market.ticker,open_time:market.open_time},Date.now());
          researchPromise=readLiveResearch({ticker:market.ticker,open_ts:Date.parse(market.open_time)/1000,close_ts:Date.parse(market.close_time||market.expiration_time)/1000,strike:market.floor_strike??market.cap_strike});
        }
        const bookData=await getJson(BASE+"/markets/"+encodeURIComponent(market.ticker)+"/orderbook");
        const book=bookData.orderbook_fp||bookData.orderbook||{};
        const bookAt=Date.now();
        const yes=book.yes_dollars||book.yes||[],no=book.no_dollars||book.no||[];
        const yb=bestBid(yes),nb=bestBid(no);
        const orderbook={observed_at:bookAt,yes_bids:yes,no_bids:no,yes_bids_top:topLevels(yes),yes_asks_top:asksFromBids(no),no_bids_top:topLevels(no),no_asks_top:asksFromBids(yes),yes_bid_size:depthSize(yes),no_bid_size:depthSize(no),yes_ask_size:depthSize(no),no_ask_size:depthSize(yes),yes_best_size:topSize(yes),no_best_size:topSize(no),yes_ask:nb===null?null:1-nb,no_ask:yb===null?null:1-yb};
        out.kalshi={ok:true,market:{
          ticker:market.ticker,title:market.title||market.subtitle||market.ticker,
          close_time:market.close_time||market.expiration_time||market.latest_expiration_time||null,open_time:market.open_time||null,
          floor_strike:market.floor_strike??null,cap_strike:market.cap_strike??null,
          yes_bid:market.yes_bid_dollars??market.yes_bid??yb,yes_ask:market.yes_ask_dollars??market.yes_ask??orderbook.yes_ask,
          no_bid:market.no_bid_dollars??market.no_bid??nb,no_ask:market.no_ask_dollars??market.no_ask??orderbook.no_ask,
          last_price:market.last_price_dollars??market.last_price??null,volume:market.volume_fp??market.volume??null,
          open_interest:market.open_interest_fp??market.open_interest??null,rules_primary:market.rules_primary||null,
          rules_secondary:market.rules_secondary||null,reference_price:market.reference_price||null
        },orderbook};
        // A market-list snapshot can lag a separately fetched book.
        const q=bookQuote(orderbook,"UP");
        const m=out.kalshi.market;
        m.listing={yes_bid:m.yes_bid,no_bid:m.no_bid,yes_ask:m.yes_ask,no_ask:m.no_ask};
        Object.assign(m,{yes_bid:q?.bid??null,yes_ask:q?.ask??null,no_bid:q?Number((1-q.ask).toFixed(4)):null,no_ask:q?Number((1-q.bid).toFixed(4)):null});
      }
    }catch(e){out.kalshi.error=String(e.message||e);}
  }else out.kalshi.error=String(results[0].reason);
  if(results[1].status==="fulfilled"){out.coinbase.ok=true;out.coinbase.price=Number(results[1].value.payload.data?.amount);out.coinbase.observed_at=results[1].value.observed_at;}else out.coinbase.error=String(results[1].reason);
  if(results[2].status==="fulfilled"){out.binance.ok=true;out.binance.price=Number(results[2].value.payload.data.price);out.binance.source=results[2].value.payload.source;out.binance.observed_at=results[2].value.observed_at;}else out.binance.error=String(results[2].reason);
  if(results[4].status==="fulfilled"){const ticker=firstKrakenResult(results[4].value.payload);out.kraken.observed_at=results[4].value.observed_at;out.kraken.ok=!!ticker;out.kraken.price=ticker?Number(ticker.c?.[0]):null;if(!ticker||!Number.isFinite(out.kraken.price))out.kraken.error="Kraken returned no usable BTC/USD ticker";}else out.kraken.error=String(results[4].reason);
  let candles=[];
  if(results[3].status==="fulfilled"){
    const r=results[3].value;candles=r.candles;
    out.candles=candleMetadata(r,"Binance BTCUSDT 1-minute klines via "+r.source);
  }else{
    out.candles.error=String(results[3].reason);
    try{
      if(results[5].status!=="fulfilled")throw new Error(String(results[5].reason));
      const r=results[5].value;candles=r.candles;
      out.candles=candleMetadata(r,r.source);
    }catch(krakenError){
      try{
        const r=await verifiedCoinbaseCandles();candles=r.candles;
        out.candles=candleMetadata(r,r.source);
      }catch(e){out.candles={ok:false,count:0,source:null,error:"Kraken: "+String(krakenError.message||krakenError)+"; Coinbase: "+String(e.message||e)};}
    }
  }
  if(!out.kraken.ok&&candles.length&&String(out.candles.source||"").startsWith("Kraken")){out.kraken.ok=true;out.kraken.price=candles[candles.length-1].close;out.kraken.source="Kraken latest completed 1-minute candle (ticker fallback)";out.kraken.error=null;}
  out.candles.series=candles.slice(includeHistory?-1000:-360);
  out.signal=analyzeMarket({candles,market:out.kalshi.market,orderbook:out.kalshi.orderbook,spotFeeds:{coinbase:out.coinbase,kraken:out.kraken,binance:out.binance},now:Date.now()});
  if(!includeHistory){
    const quoteCandles=await (flipQuotesPromise||Promise.resolve([])),evaluatedAt=Date.now();
    // Reuse existing market-flip quote candles; no additional provider call or entry dependency.
    out[OWNER_LATE_PREVIEW]=captureOwnerLatePreview(out,quoteCandles,evaluatedAt);
    const healthySpotFeeds=[out.coinbase,out.kraken,out.binance].filter(x=>x?.ok&&Number.isFinite(x.price)).length;
    const flip=detectMarketFlip({market:out.kalshi.market,candles,quoteCandles,now:evaluatedAt,healthySpotFeeds});
    out.signal=applyMarketFlipProtection(out.signal,flip);
    out.signal.research_candidate=await (researchPromise||Promise.resolve({model:US_RESEARCH_ID,source:US_RESEARCH_SOURCE,exploratory:true,status:"UNAVAILABLE",mode:"SHADOW_ONLY",direction:"WAIT",eligible:false,reason:"Verified live contract unavailable."}));
    if(out.kalshi.market?.close_time&&Date.now()>=Date.parse(out.kalshi.market.close_time))out.signal.research_candidate={model:US_RESEARCH_ID,source:US_RESEARCH_SOURCE,exploratory:true,status:"EXPIRED",mode:"SHADOW_ONLY",direction:"WAIT",eligible:false,available:false,reason:"Research decision window expired."};
  }
  // Paper entries must follow the actual strategy decision, never a watch-only forecast bias.

  const riskBlock=(out.signal.reasons||[]).find(reason=>/spot feeds disagree|order-book pressure strongly conflicts|No verified active Kalshi contract window/i.test(reason))||null;
  const decisionAt=Date.now();
  if(out.kalshi.ok&&!activeQuarter(out.kalshi.market,decisionAt)){
    out.kalshi={ok:false,market:null,orderbook:null,error:"Contract rolled over during capture."};
    out.signal={direction:"WAIT",forecast:{bias:"NEUTRAL"},reasons:["Waiting for the new contract."],mode:"PAPER_ONLY",executable:false};
  }
  const liveEntryDirection=paperDirectionFromStrategy(out.signal);
  out.signal.paper_entry=bookEntry({direction:liveEntryDirection,market:out.kalshi.market,orderbook:out.kalshi.orderbook,startedAt:Date.parse(snapshotStartedAt),now:decisionAt,blockedReason:riskBlock});
  out.signal.paper_executable=out.signal.paper_entry.eligible;
  return out;
}

async function persistObservation(env,d,{backfill=false}={}){
 if(!env.DB)return;
 const m=d?.kalshi?.market,s=d?.signal||{},ticker=m?.ticker;
 const now=new Date(s.paper_entry?.decision_at??Date.now()),minute=new Date(Math.floor(now.getTime()/60000)*60000).toISOString(),metrics=s.metrics||{};
 if(ticker){
  const key=ticker+"|"+minute;
  await env.DB.prepare("INSERT INTO market_observations(observation_key,ticker,observed_at,direction,setup,confidence,spot_price,strike,seconds_remaining,diagnostic_json) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(observation_key) DO NOTHING")
   .bind(key,ticker,minute,["UP","DOWN"].includes(s.direction)?s.direction:(["UP","DOWN"].includes(s.forecast?.bias)?s.forecast.bias:"WAIT"),s.setup||"15M_HOLD_BIAS",s.confidence??s.forecast?.score??null,metrics.price??null,m.floor_strike??m.cap_strike??null,s.seconds_remaining??null,JSON.stringify({decision_at:now.toISOString(),technical_direction:s.direction||"WAIT",reasons:s.reasons||[],metrics,market_flip:s.market_flip||null,research_candidate:s.research_candidate||null,forecast:s.forecast||null,paper_entry:s.paper_entry||null,paper_executable:!!s.paper_executable,kalshi:{yes_bid:m.yes_bid??null,yes_ask:m.yes_ask??null,no_bid:m.no_bid??null,no_ask:m.no_ask??null,close_time:m.close_time||null,open_time:m.open_time||null},orderbook:d.kalshi?.orderbook||null,spot:{coinbase:d.coinbase?.price??null,kraken:d.kraken?.price??null,binance:d.binance?.price??null},cf_benchmarks_reference:m.reference_price??null,candle_source:d.candles?.source||null})).run();
 }
 await persistCandles(env,d,{backfill});
}
async function persistCandles(env,d,{backfill=false,knownShort=false}={}){
 if(!env.DB)return;
 // Only the collector persists candles, even when generating historical reports.
 const candleBatch=d?.candles?.series||[];
 let candleRows=candleBatch.slice(-1);
 if(backfill&&candleBatch.length>200){
  const historyReady=knownShort?null:await env.DB.prepare("SELECT time FROM market_candles ORDER BY time DESC LIMIT 1 OFFSET 999").first();
  if(!historyReady)candleRows=candleBatch;
 }
 const statement="INSERT OR IGNORE INTO market_candles(time,open,high,low,close,volume,source) VALUES(?,?,?,?,?,?,?)";
 for(let i=0;i<candleRows.length;i+=100){
  const batch=candleRows.slice(i,i+100).filter(x=>[x.time,x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)).map(x=>env.DB.prepare(statement).bind(x.time,x.open,x.high,x.low,x.close,x.volume,d.candles?.source||"unknown"));
  if(batch.length)await env.DB.batch(batch);
 }
}
async function persistSignalLifecycle(env,d){
 if(!env.DB)return;
 const m=d?.kalshi?.market,s=d?.signal||{},ticker=m?.ticker;
 const now=new Date().toISOString();
 await env.DB.prepare("UPDATE signal_lifecycle SET status='EXPIRED',invalidated_at=?,invalidation_reason=COALESCE(invalidation_reason,'Contract window closed') WHERE status='ACTIVE' AND close_time IS NOT NULL AND close_time<=?")
  .bind(now,now).run();
 if(!ticker)return;
 const {results=[]}=await env.DB.prepare("SELECT signal_id,direction,setup FROM signal_lifecycle WHERE ticker=? AND status='ACTIVE'").bind(ticker).all();
 const direction=["UP","DOWN"].includes(s.direction)?s.direction:null;
 const setup=String(s.setup||"NONE");
 const same=results.find(x=>x.direction===direction&&x.setup===setup);
 for(const row of results){
  if(!direction||row.signal_id!==same?.signal_id){
   const reason=direction?"Signal changed to "+direction+" / "+setup+".":(s.reasons||[]).find(x=>/expired|stale|invalid|blocked|no setup|no confirmed/i.test(x))||(s.reasons||[])[0]||"No directional setup remains valid.";
   await env.DB.prepare("UPDATE signal_lifecycle SET status='INVALIDATED',invalidated_at=?,invalidation_reason=?,diagnostic_json=? WHERE signal_id=? AND status='ACTIVE'")
    .bind(now,reason,JSON.stringify({reasons:s.reasons||[],metrics:s.metrics||{},forecast:s.forecast||null}),row.signal_id).run();
  }
 }
 if(direction){
  if(same){
   await env.DB.prepare("UPDATE signal_lifecycle SET last_seen_at=?,diagnostic_json=? WHERE signal_id=? AND status='ACTIVE'")
    .bind(now,JSON.stringify({reasons:s.reasons||[],metrics:s.metrics||{},forecast:s.forecast||null}),same.signal_id).run();
  }else{
   await env.DB.prepare("INSERT INTO signal_lifecycle(signal_id,ticker,direction,setup,started_at,last_seen_at,close_time,status,diagnostic_json) VALUES(?,?,?,?,?,?,?,'ACTIVE',?)")
    .bind(crypto.randomUUID(),ticker,direction,setup,now,now,m.close_time||null,JSON.stringify({reasons:s.reasons||[],metrics:s.metrics||{},forecast:s.forecast||null})).run();
  }
 }
}
async function persistSessionForecast(env,d){
 const m=d?.kalshi?.market,s=d?.signal||{},f=s.forecast||{};
 if(!env.DB||!m?.ticker)return null;
 if(["UP","DOWN"].includes(f.bias)){
  const now=new Date(s.paper_entry?.decision_at??Date.now()).toISOString(),metrics=s.metrics||{};
  await env.DB.prepare("INSERT OR IGNORE INTO session_forecasts(ticker,direction,locked_at,reference_price,strike,close_time,forecast_score,diagnostic_json,status) VALUES(?,?,?,?,?,?,?,?, 'PENDING')")
   .bind(m.ticker,f.bias,now,metrics.price??null,m.floor_strike??m.cap_strike??null,m.close_time||null,f.score??null,JSON.stringify({forecast:f,metrics,reasons:s.reasons||[],candle_source:d.candles?.source||null,locked_policy:"FIRST_NON_NEUTRAL_FORECAST_FOR_THIS_15M_TICKER"})).run();
 }
 const row=await env.DB.prepare("SELECT ticker,direction,locked_at,reference_price,strike,close_time,forecast_score,status,result,won,settled_at FROM session_forecasts WHERE ticker=?").bind(m.ticker).first();
 if(row){
  // The session forecast is locked for settlement tracking only. Keep the live entry signal independent.
  s.locked_forecast=row;
 }
 return row||null;
}
async function resolveSessionForecasts(env,schemaReady,lookup){
 if(!env.DB)return {checked:0,settled:0,errors:0};
 const {results=[]}=await env.DB.prepare("SELECT ticker,direction,close_time FROM session_forecasts WHERE status='PENDING' ORDER BY locked_at LIMIT 100").all();
 let checked=0,settled=0,errors=0;
 for(const x of results){try{
  if(Number.isFinite(Date.parse(x.close_time))&&Date.parse(x.close_time)>Date.now())continue;
  const data=await lookup(x.ticker),m=data.market||{},result=finalResult(m,x.ticker);
  checked++;
  if(!["yes","no","void"].includes(result))continue;
  const won=result==="void"?null:(x.direction==="UP"?result==="yes":result==="no"),settledAt=m.settlement_ts||m.settled_time||new Date().toISOString();
  await env.DB.prepare("UPDATE session_forecasts SET status=?,result=?,won=?,settled_at=? WHERE ticker=? AND status='PENDING'")
   .bind(result==="void"?"VOID":"RESOLVED",result,won===null?null:(won?1:0),settledAt,x.ticker).run();
  if(schemaReady)await settleSignalLifecycle(env,x.ticker,result,settledAt);
  settled++;
 }catch(e){if(isDailyD1QuotaError(e))throw e;errors++;console.error("session forecast settlement check failed",x.ticker,String(e));}}
 return {checked,settled,errors};
}
async function persistSignal(env,d){
 if(!env.DB)return;
 const m=d?.kalshi?.market,s=d?.signal||{},f=s.forecast||{};
 if(!m?.ticker)return;
 const decision=s.paper_entry;
 const direction=decision?.eligible?decision.direction:null;
 if(!direction)return;
 // Do not repeat expensive learning and sizing reads for an already-recorded ticker.
 const existing=await env.DB.prepare("SELECT 1 AS recorded FROM trade_calls WHERE call_key=?").bind(m.ticker+"|15M_HOLD").first();
 if(existing)return;
 const learningRows=(await env.DB.prepare("SELECT direction,status,won,net_pnl_per_contract,diagnostic_json FROM trade_calls WHERE status='RESOLVED' ORDER BY settled_at DESC LIMIT 300").all()).results||[];
 const gate=learningEntryGate(learningRows,{direction:decision.direction,metrics:s.metrics||{}});
 s.learning_gate=gate;
 if(gate.blocked){s.paper_entry={...decision,status:"LEARNING_BLOCKED",eligible:false,reason:gate.reason,learning_gate:gate};s.paper_executable=false;return;}
 const ask=Number(decision.ask);
 if(!Number.isFinite(ask)||ask<=0||ask>=1)return;
 const fee=Number(decision.fee),unitCost=ask+fee,createdAt=new Date(decision.decision_at).toISOString(),setup="15M_HOLD";
 // Adaptive risk is based only on completed, settlement-verified paper outcomes.
 const history=(await env.DB.prepare("SELECT won FROM trade_calls WHERE status='RESOLVED' AND won IS NOT NULL AND created_at>=? ORDER BY settled_at DESC LIMIT 20").bind(TRACKING_START).all()).results||[];
 const wins=history.filter(x=>Number(x.won)===1).length,winRate=history.length?wins/history.length:null;
 const riskPct=history.length<20?.05:(winRate<.40?.025:winRate>=.60?.06:.04);
 // Use a bounded rolling settlement window for paper sizing; the performance
 // ledger still retains and reports the full settlement history.
 const settled=(await env.DB.prepare("SELECT net_pnl_per_contract,diagnostic_json FROM trade_calls WHERE status IN ('RESOLVED','VOID') AND created_at>=? ORDER BY settled_at DESC LIMIT 1000").bind(TRACKING_START).all()).results||[];
 const realized=settled.reduce((sum,x)=>{let q=1;try{q=Math.max(1,Number(JSON.parse(x.diagnostic_json||"{}").contracts)||1)}catch{}return sum+(Number(x.net_pnl_per_contract)||0)*q;},0);
 const equity=Math.max(0,2000+realized);
 const pending=(await env.DB.prepare("SELECT entry_ask,fee_per_contract,diagnostic_json FROM trade_calls WHERE status='PENDING' AND created_at>=?").bind(TRACKING_START).all()).results||[];
 const committed=pending.reduce((sum,x)=>{let q=1;try{q=Math.max(1,Number(JSON.parse(x.diagnostic_json||"{}").contracts)||1)}catch{}return sum+((Number(x.entry_ask)||0)+(Number(x.fee_per_contract)||0))*q;},0);
 const maxNewSpend=Math.min(equity*riskPct,Math.max(0,equity*.20-committed),Math.max(0,equity-committed));
 const contracts=Math.min(decision.ask_depth,Math.floor(maxNewSpend/unitCost));
 if(contracts<1)return;
 const diagnostic={snapshot_time:d.timestamp||createdAt,learning_gate:gate,position_policy:"RISK_LIMITED_PAPER_POSITION_HELD_TO_OFFICIAL_KALSHI_SETTLEMENT",contracts,unit_cost:unitCost,risk_budget_pct:riskPct,adaptive_review:{settled_sample:history.length,rolling_win_rate:winRate,policy:"5% base; 2.5% after <40% rolling win rate; 6% after >=60% with 20 outcomes; total open exposure capped at 20% of equity"},direction_source:"TECHNICAL_SETUP_VERIFIED_BOOK",paper_entry:decision,window_direction:s.locked_forecast?.direction||f.bias||direction,window_score:f.score??null,locked_forecast:s.locked_forecast||null,metrics:s.metrics||{},reasons:s.reasons||[],bullish_evidence:s.bullish_evidence||[],bearish_evidence:s.bearish_evidence||[],forecast:f,scalp:s.scalp||null,main:s.main||null,bucko_signal:s.bucko_signal||null,settlement_forecast:s.settlement_forecast||null,cf_benchmarks_reference:m.reference_price??null,kalshi:{ticker:m.ticker,yes_bid:m.yes_bid??null,yes_ask:m.yes_ask??null,no_bid:m.no_bid??null,no_ask:m.no_ask??null,close_time:m.close_time||null,open_time:m.open_time||null,strike:m.floor_strike??m.cap_strike??null,orderbook:d.kalshi?.orderbook||null},candle_source:d.candles?.source||null,candle_source_time:s.candle_source_time||null,fee_per_contract:fee};
 await env.DB.prepare("INSERT OR IGNORE INTO trade_calls(call_key,ticker,direction,setup,created_at,entry_ask,confidence,diagnostic_json,status,fee_per_contract) VALUES(?,?,?,?,?,?,?,?, 'PENDING',?)")
 .bind(m.ticker+"|15M_HOLD",m.ticker,direction,setup,createdAt,ask,f.score??s.confidence??null,JSON.stringify(diagnostic),fee).run();
}
async function resolvePending(env,schemaReady,lookup){
 if(!env.DB)return {checked:0,settled:0,errors:0};
 const {results=[]}=await env.DB.prepare("SELECT ticker,direction,setup,entry_ask,diagnostic_json FROM trade_calls WHERE status='PENDING' AND created_at>=? ORDER BY created_at LIMIT 100").bind(TRACKING_START).all();
 let checked=0,settled=0,errors=0;
 for(const x of results){try{
  const diag=JSON.parse(x.diagnostic_json||"{}"),close=Date.parse(diag.kalshi?.close_time);
  if(Number.isFinite(close)&&close>Date.now())continue;
  const data=await lookup(x.ticker),m=data.market||{},result=finalResult(m,x.ticker);checked++;
  if(!["yes","no","void"].includes(result))continue;
  const won=result==="void"?null:(x.direction==="UP"?result==="yes":result==="no"),q=diag.metrics||{},r=Number(q.rsi_1m),r5=Number(q.rsi_5m),vol=Number(q.volume_ratio),mac=Number(q.macd_1m?.histogram??q.macd_1m),why=[];
  if(x.direction==="UP"&&r>=68)why.push("UP entered overbought");if(x.direction==="DOWN"&&r<=32)why.push("DOWN entered oversold");if(x.direction==="UP"&&mac<0)why.push("MACD bearish at entry");if(x.direction==="DOWN"&&mac>0)why.push("MACD bullish at entry");if(x.direction==="UP"&&r5<45)why.push("5m momentum did not confirm");if(x.direction==="DOWN"&&r5>55)why.push("5m momentum did not confirm");if(vol<.8)why.push("weak volume");
  const settledAt=m.settlement_ts||m.settled_time||new Date().toISOString(),ask=x.entry_ask==null?null:Number(x.entry_ask),fee=Number(diag.fee_per_contract),gross=ask==null?null:(result==="void"?0:(won?1-ask:-ask)),net=gross==null||!Number.isFinite(fee)?null:gross-fee;
  await env.DB.prepare("UPDATE trade_calls SET status=?,result=?,won=?,settled_at=?,settlement_value=?,fee_per_contract=?,gross_pnl_per_contract=?,net_pnl_per_contract=?,miss_reason=? WHERE call_key=? AND status='PENDING'")
   .bind(result==="void"?"VOID":"RESOLVED",result,won==null?null:(won?1:0),settledAt,m.settlement_value_dollars??null,Number.isFinite(fee)?fee:null,gross,net,won===false?(why.slice(0,3).join("; ")||"No single entry indicator explains the miss; review the full candle path."):"",x.ticker+"|15M_HOLD").run();
  if(schemaReady)await settleSignalLifecycle(env,x.ticker,result,settledAt);
  settled++;
 }catch(e){if(isDailyD1QuotaError(e))throw e;errors++;console.error("settlement check failed",x.ticker,String(e));}}
 return {checked,settled,errors};
}
async function settleSignalLifecycle(env,ticker,result,settledAt){
 // Every reversal is evaluated against its own direction, never against a
 // potentially opposite paper entry or first forecast for the same ticker.
 await env.DB.prepare("UPDATE signal_lifecycle SET status='SETTLED',settled_result=?,won=CASE WHEN ?='void' THEN NULL WHEN direction='UP' THEN CASE WHEN ?='yes' THEN 1 ELSE 0 END ELSE CASE WHEN ?='no' THEN 1 ELSE 0 END END,settled_at=? WHERE ticker=? AND status IN ('ACTIVE','INVALIDATED','EXPIRED')")
  .bind(result,result,result,result,settledAt,ticker).run();
}
async function ensureSettlementFresh(env,schemaReady,lookup){
 if(!env.DB)return {ok:false,checked:0,settled:0,errors:1,error:"D1 database is unavailable."};
 if(settlementCheckInFlight)return settlementCheckInFlight;
 if(Date.now()-settlementCheckAt<3000)return {ok:true,checked:0,settled:0,errors:0,skipped:true};
 settlementCheckInFlight=(async()=>{
  try{
   const [trades,forecasts]=await Promise.all([resolvePending(env,schemaReady,lookup),resolveSessionForecasts(env,schemaReady,lookup)]);
   settlementCheckAt=Date.now();
   const checked=trades.checked+forecasts.checked,settled=trades.settled+forecasts.settled,errors=trades.errors+forecasts.errors;
   if(errors===0)settlementCheckAt=Date.now();else settlementCheckAt=0;
   return {ok:errors===0,checked,settled,errors,error:errors?"One or more settlement lookups failed.":null};
  }finally{settlementCheckInFlight=null;}
 })();
 return settlementCheckInFlight;
}
async function hasTrackingSchema(env){
 if(!env.DB)return false;
 if(Date.now()-trackingSchemaCheckAt<60000)return trackingSchemaReady;
 trackingSchemaCheckAt=Date.now();
 try{
  const row=await env.DB.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('tracking_runs','source_health','signal_lifecycle','database_usage_snapshots')").first();
  trackingSchemaReady=Number(row?.n||0)===4;
 }catch(e){trackingSchemaReady=false;}
 return trackingSchemaReady;
}
async function refreshDatabaseUsageSnapshot(env,scheduledAt){
 if(!env.DB||!isMaintenanceSlot(scheduledAt))return;
 try{
  const latest=await env.DB.prepare("SELECT snapshot_at FROM database_usage_snapshots ORDER BY snapshot_at DESC LIMIT 1").first();
  // Use a persistent UTC-day guard, independent of cold Worker starts.
  const day=new Date(scheduledAt).toISOString().slice(0,10);
  if(latest?.snapshot_at?.slice(0,10)===day)return;
  await pruneTrackingHistory(env);
  const counts=await env.DB.prepare("SELECT (SELECT COUNT(*) FROM trade_calls) AS trade_calls,(SELECT COUNT(*) FROM market_observations) AS market_observations,(SELECT COUNT(*) FROM market_candles) AS market_candles,(SELECT COUNT(*) FROM session_forecasts) AS session_forecasts,(SELECT COUNT(*) FROM signal_lifecycle) AS signal_lifecycle,(SELECT COUNT(*) FROM tracking_runs) AS tracking_runs,(SELECT COUNT(*) FROM source_health) AS source_health,(SELECT COUNT(*) FROM site_visitors) AS site_visitors").first();
  const total=Object.values(counts||{}).reduce((sum,value)=>sum+(Number(value)||0),0),at=new Date().toISOString();
  await env.DB.prepare("INSERT OR REPLACE INTO database_usage_snapshots(snapshot_at,trade_calls,market_observations,market_candles,session_forecasts,signal_lifecycle,tracking_runs,source_health,site_visitors,total_rows) VALUES(?,?,?,?,?,?,?,?,?,?)")
   .bind(at,counts?.trade_calls||0,counts?.market_observations||0,counts?.market_candles||0,counts?.session_forecasts||0,counts?.signal_lifecycle||0,counts?.tracking_runs||0,counts?.source_health||0,counts?.site_visitors||0,total).run();
 }catch(e){console.error("daily D1 usage snapshot unavailable",String(e.message||e));}
}
async function pruneTrackingHistory(env){
 if(!env.DB)return;
 await env.DB.batch([
  env.DB.prepare("DELETE FROM market_observations WHERE observed_at < (SELECT observed_at FROM market_observations ORDER BY observed_at DESC LIMIT 1 OFFSET 49999)"),
  env.DB.prepare("DELETE FROM market_candles WHERE time < (SELECT time FROM market_candles ORDER BY time DESC LIMIT 1 OFFSET 9999)"),
  env.DB.prepare("DELETE FROM tracking_runs WHERE completed_at < (SELECT completed_at FROM tracking_runs ORDER BY completed_at DESC LIMIT 1 OFFSET 9999)"),
  env.DB.prepare("DELETE FROM signal_lifecycle WHERE status<>'ACTIVE' AND started_at < (SELECT started_at FROM signal_lifecycle ORDER BY started_at DESC LIMIT 1 OFFSET 19999)")
 ]);
}
async function recordTrackingRun(env,d,{runId=crypto.randomUUID(),startedAt=new Date().toISOString(),trackingErrors=[],settlement={ok:false,error:"Settlement check not completed"},attempts=1}={}){
 if(!env.DB)return {ok:false,error:"D1 database binding DB is unavailable."};
 let databaseOk=false,databaseError=null;
 try{await env.DB.prepare("SELECT 1 AS ok").first();databaseOk=true;}catch(e){databaseError=String(e.message||e);}
 const trackingOk=databaseOk&&trackingErrors.length===0;
 const checks=snapshotSourceChecks(d,{databaseOk,settlementOk:settlement?.ok===true,trackingOk,databaseError,settlementError:settlement?.error,trackingError:trackingErrors.join("; ")||null});
 const critical=["kalshi","orderbook","candles","database","settlement","tracking"];
 const coreOk=critical.every(name=>checks.find(x=>x.source===name)?.ok===true);
 const spotOk=["coinbase","binance","kraken"].filter(name=>checks.find(x=>x.source===name)?.ok===true).length>=2;
 const status=coreOk&&spotOk?"HEALTHY":(d?"DEGRADED":"FAILED");
 const completedAt=new Date().toISOString(),ticker=d?.kalshi?.market?.ticker||null;
 const statements=checks.map(item=>env.DB.prepare("INSERT INTO source_health(source,last_success_at,last_failure_at,consecutive_failures,last_error,last_latency_ms,last_status,updated_at) VALUES(?,?,?, ?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET last_success_at=CASE WHEN excluded.last_status='OK' THEN excluded.updated_at ELSE source_health.last_success_at END,last_failure_at=CASE WHEN excluded.last_status='ERROR' THEN excluded.updated_at ELSE source_health.last_failure_at END,consecutive_failures=CASE WHEN excluded.last_status='OK' THEN 0 ELSE source_health.consecutive_failures+1 END,last_error=CASE WHEN excluded.last_status='OK' THEN NULL ELSE excluded.last_error END,last_latency_ms=excluded.last_latency_ms,last_status=excluded.last_status,updated_at=excluded.updated_at")
  .bind(item.source,item.ok?completedAt:null,item.ok?null:completedAt,item.ok?0:1,item.error,null,item.ok?"OK":"ERROR",completedAt));
 statements.push(env.DB.prepare("INSERT INTO tracking_runs(run_id,started_at,completed_at,status,ticker,attempt_count,source_health_json,error) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(run_id) DO UPDATE SET completed_at=excluded.completed_at,status=excluded.status,ticker=excluded.ticker,attempt_count=excluded.attempt_count,source_health_json=excluded.source_health_json,error=excluded.error")
  .bind(runId,startedAt,completedAt,status,ticker,attempts,JSON.stringify(checks),trackingErrors.length?trackingErrors.join("; "):null));
 await env.DB.batch(statements);
 return {ok:true,status,run_id:runId,completed_at:completedAt,checks};
}
async function runTrackingCycle(env,d,{lookup,runId=crypto.randomUUID(),startedAt=new Date().toISOString(),scheduledAt=Date.now()}={}){
 const trackingErrors=[];let attempts=1;
 if(!env.DB)trackingErrors.push("D1 database binding DB is unavailable.");
 const schemaReady=await hasTrackingSchema(env);
 const tasks=[
  ["session forecasts",()=>persistSessionForecast(env,d)],
  ["paper signals",()=>persistSignal(env,d)],
  ["market observations and candles",()=>persistObservation(env,d)]
 ];
 if(schemaReady)tasks.push(["signal lifecycle",()=>persistSignalLifecycle(env,d)]);
 else trackingErrors.push("Tracking-health schema migration is pending; core market and paper ledgers continue collecting.");
 for(const [name,task] of tasks){
  const result=await retryTracking(task);attempts+=result.attempts-1;
  if(!result.ok){trackingErrors.push(name+": "+result.error);console.error("tracking task failed",name,"attempts",result.attempts,result.error);}
 }
 const settlementResult=await retryTracking(async()=>{const result=await ensureSettlementFresh(env,schemaReady,lookup);if(!result?.ok)throw new Error(result?.error||"Settlement verification is incomplete.");return result;});attempts+=settlementResult.attempts-1;
 const settlement=settlementResult.ok?settlementResult.value:{ok:false,error:settlementResult.error};
 if(!settlementResult.ok)trackingErrors.push("settlement verification: "+settlementResult.error);
 if(!schemaReady)return {ok:false,status:"SCHEMA_PENDING",attempts,trackingErrors,settlement};
 try{
  const healthResult=await retryTracking(()=>recordTrackingRun(env,d,{runId,startedAt,trackingErrors,settlement,attempts}));
  if(!healthResult.ok)throw new Error(healthResult.error);
  return {ok:trackingErrors.length===0,status:healthResult.value.status,attempts,trackingErrors,settlement};
 }catch(e){console.error("tracking health record failed",String(e));return {ok:false,status:"UNRECORDED",attempts,trackingErrors:[...trackingErrors,String(e.message||e)],settlement};}
}
async function readExitAdvisor(env,d){
 if(!env.DB)throw new Error("Persistent paper-position database is unavailable.");
 if(Date.now()-exitAdvisorFailureAt<60000&&exitAdvisorFailure)throw new Error(exitAdvisorFailure);
 if(!exitAdvisorCache||Date.now()-exitAdvisorCacheAt>=30000){
  if(!exitAdvisorInFlight)exitAdvisorInFlight=(async()=>{
   try{
    const {results=[]}=await env.DB.prepare("SELECT ticker,direction,status,entry_ask,fee_per_contract,diagnostic_json FROM trade_calls WHERE status='PENDING' AND created_at>=? ORDER BY created_at DESC LIMIT 50").bind(TRACKING_START).all();
    exitAdvisorCache=results;exitAdvisorCacheAt=Date.now();exitAdvisorFailure="";
   }catch(e){exitAdvisorFailureAt=Date.now();exitAdvisorFailure=String(e.message||e);throw e;}
   finally{exitAdvisorInFlight=null;}
  })();
  await exitAdvisorInFlight;
 }
 // Only positions are cached. Recompute the advisory using the fresh market.
 return {ok:true,...buildExitAdvisor({positions:exitAdvisorCache||[],market:d?.kalshi?.market,signal:d?.signal})};
}
async function persistentBacktest(env,current){
 let {results:rows=[]}=await env.DB.prepare("SELECT time,open,high,low,close,volume FROM market_candles ORDER BY time DESC LIMIT 10000").all();
 let recent=current?.candles?.series||[],source=current?.candles?.source||null;
 if(rows.length<1000){
  const history=await snapshot(true);
  recent=history.candles?.series||recent;source=history.candles?.source||source;
  await persistCandles(env,history,{backfill:true,knownShort:true});
 }
 const combined=new Map(rows.map(c=>[c.time,c]));for(const c of recent)if(Number.isFinite(c.time))combined.set(c.time,c);
 const candles=[...combined.values()].sort((x,y)=>x.time-y.time).slice(-10000);
 if(!candles.length)throw new Error("No completed historical candles are available.");
 return {ok:true,backtest:backtest15m(candles),candle_source:source,candle_count:candles.length,history_source:"scheduled persistent minute-candle history",history_warning:null};
}
async function exchangeOnlyBacktest(reportError){
 if(partialBacktestCache&&Date.now()-partialBacktestAt<1800000)return {...partialBacktestCache,cache_age_ms:Date.now()-partialBacktestAt,history_warning:"Scheduled persistent history unavailable: "+reportError};
 if(!partialBacktestInFlight)partialBacktestInFlight=(async()=>{
  try{
   const d=await snapshot(true),candles=d.candles?.series||[];
   if(!candles.length)throw new Error("No exchange candle history is available.");
   partialBacktestAt=Date.now();
   partialBacktestCache={ok:true,backtest:backtest15m(candles),candle_source:d.candles?.source||null,candle_count:candles.length,history_source:"live exchange history only (scheduled persistent report unavailable)",partial:true,stale:false,generated_at:new Date(partialBacktestAt).toISOString()};
   return partialBacktestCache;
  }finally{partialBacktestInFlight=null;}
 })();
 const data=await partialBacktestInFlight;
 return {...data,history_warning:"Scheduled persistent history unavailable: "+reportError};
}
async function performance(env){
 if(!env.DB)return {ok:false,error:"Persistent database is not configured.",calls:[],summary:{}};
 const {results=[]}=await env.DB.prepare("SELECT call_key,ticker,direction,setup,created_at AS time,entry_ask,confidence,status,result,won,settled_at,settlement_value,fee_per_contract,gross_pnl_per_contract,net_pnl_per_contract,miss_reason,diagnostic_json FROM trade_calls WHERE created_at>=? ORDER BY created_at DESC LIMIT 300").bind(TRACKING_START).all();
 const schemaReady=await hasTrackingSchema(env);
 const usageSnapshot=schemaReady?await env.DB.prepare("SELECT market_observations FROM database_usage_snapshots ORDER BY snapshot_at DESC LIMIT 1").first():null;
 const observationCount=usageSnapshot?Number(usageSnapshot.market_observations):null;
 const observedSample=await env.DB.prepare("SELECT COUNT(*) AS sample_size, SUM(CASE WHEN json_valid(diagnostic_json) THEN CASE WHEN json_extract(diagnostic_json,'$.paper_executable')=1 THEN 1 ELSE 0 END ELSE 0 END) AS eligible FROM (SELECT diagnostic_json FROM market_observations WHERE observed_at>=? ORDER BY observed_at DESC LIMIT 500)").bind(TRACKING_START).first();
 const observationSampleSize=Number(observedSample?.sample_size||0),eligibleScans=Number(observedSample?.eligible||0);
 const {results:forecasts=[]}=await env.DB.prepare("SELECT ticker,direction,locked_at,reference_price,strike,close_time,forecast_score,status,result,won,settled_at FROM session_forecasts WHERE locked_at>=? ORDER BY locked_at DESC LIMIT 300").bind(TRACKING_START).all();
 const validWon=x=>x.won!==null&&x.won!==undefined&&[0,1].includes(Number(x.won));
 const done=results.filter(x=>x.status==="RESOLVED"&&validWon(x)),wins=done.filter(x=>Number(x.won)===1).length,losses=done.filter(x=>Number(x.won)===0).length;
 const forecastDone=forecasts.filter(x=>x.status==="RESOLVED"&&validWon(x)),forecastWins=forecastDone.filter(x=>Number(x.won)===1).length;
 const qtyOf=x=>{try{return Math.max(1,Number(JSON.parse(x.diagnostic_json||"{}").contracts)||1)}catch{return 1}};
 const pnlRows=done.filter(x=>x.net_pnl_per_contract!==null&&x.net_pnl_per_contract!==undefined&&Number.isFinite(Number(x.net_pnl_per_contract))).map(x=>({time:x.settled_at||x.time,direction:x.direction,pnl:Number(x.net_pnl_per_contract)*qtyOf(x)})).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
 const netValues=pnlRows.map(x=>x.pnl),grossProfit=netValues.filter(x=>x>0).reduce((a,x)=>a+x,0),grossLoss=Math.abs(netValues.filter(x=>x<0).reduce((a,x)=>a+x,0));
 let equity=2000,peak=2000,maxDrawdown=0;for(const value of netValues){equity+=value;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);}
 const netPnl=netValues.reduce((a,x)=>a+x,0);
 let lifecycleCounts=[],lifecycleRows=[];
 if(schemaReady){
  lifecycleCounts=(await env.DB.prepare("SELECT status,COUNT(*) AS n FROM (SELECT status FROM signal_lifecycle ORDER BY started_at DESC LIMIT 500) GROUP BY status").all()).results||[];
  lifecycleRows=(await env.DB.prepare("SELECT signal_id,ticker,direction,setup,started_at,last_seen_at,status,invalidated_at,invalidation_reason,settled_result,CASE WHEN settled_result='void' THEN NULL WHEN settled_result='yes' THEN CASE WHEN direction='UP' THEN 1 ELSE 0 END WHEN settled_result='no' THEN CASE WHEN direction='DOWN' THEN 1 ELSE 0 END ELSE won END AS won,settled_at FROM signal_lifecycle ORDER BY started_at DESC LIMIT 50").all()).results||[];
 }
 const lifecycleSummary={total:lifecycleCounts.reduce((sum,x)=>sum+Number(x.n||0),0),active:0,invalidated:0,expired:0,settled:0};
 for(const row of lifecycleCounts){const key=String(row.status||"").toLowerCase();if(key in lifecycleSummary)lifecycleSummary[key]=Number(row.n||0);}
 const latestRow=await env.DB.prepare("SELECT observed_at,direction,setup,diagnostic_json FROM market_observations ORDER BY observed_at DESC LIMIT 1").first();
 let latestObservation=null;
 if(latestRow){let detail={};try{detail=JSON.parse(latestRow.diagnostic_json||"{}")}catch{}latestObservation={observed_at:latestRow.observed_at,direction:latestRow.direction,setup:latestRow.setup,paper_entry:detail.paper_entry||null,paper_executable:!!detail.paper_executable,reasons:detail.reasons||[]};}
 const byDirection=direction=>{const rows=done.filter(x=>x.direction===direction),pnl=pnlRows.filter(x=>x.direction===direction).map(x=>x.pnl),profit=pnl.filter(x=>x>0).reduce((a,x)=>a+x,0),loss=Math.abs(pnl.filter(x=>x<0).reduce((a,x)=>a+x,0)),w=rows.filter(x=>Number(x.won)===1).length;return {settled:rows.length,wins:w,losses:rows.filter(x=>Number(x.won)===0).length,accuracy:rows.length?w/rows.length:null,net_pnl:pnl.length?pnl.reduce((a,x)=>a+x,0):null,profit_factor:loss>0?profit/loss:null,priced_trades:pnl.length};};
 // Most rows fit without modification. If verbose diagnostics would exceed a
 // D1 row's safe cache limit, keep the complete ledger intact and project only
 // the diagnostic fields used by the public chart and paper sizing display.
 const detailedSize=new TextEncoder().encode(JSON.stringify(results)).length;
 const compact=detailedSize>1100000;
 const publicCalls=compact?results.map(x=>{let d={};try{d=JSON.parse(x.diagnostic_json||"{}")}catch{}return {...x,diagnostic_json:JSON.stringify({contracts:d.contracts,metrics:d.metrics,forecast:d.forecast,paper_entry:d.paper_entry,market_flip:d.market_flip,reasons:d.reasons,fee_per_contract:d.fee_per_contract})};}):results;
 return {ok:true,calls:publicCalls,diagnostic_detail:compact?"SUMMARY":"FULL",sample_scope:"Latest 300 paper calls and 300 session forecasts; not lifetime totals.",forecasts,signal_lifecycle:lifecycleRows,signal_lifecycle_summary:{...lifecycleSummary,sample_size:lifecycleSummary.total},signal_lifecycle_schema_ready:schemaReady,learning:buildLearningReport(results),summary:{total:results.length,observations:observationCount,eligible_scans:eligibleScans,eligible_scans_sample_size:observationSampleSize,blocked_scans:Math.max(0,observationSampleSize-eligibleScans),settled:done.length,wins,losses,pending:results.filter(x=>x.status==="PENDING").length,accuracy:done.length?wins/done.length:null,net_pnl:pnlRows.length?netPnl:null,profit_factor:grossLoss>0?grossProfit/grossLoss:null,max_drawdown:maxDrawdown,average_net_per_trade:pnlRows.length?netPnl/pnlRows.length:null,by_direction:{UP:byDirection("UP"),DOWN:byDirection("DOWN")},session_forecasts:forecasts.length,forecast_settled:forecastDone.length,forecast_wins:forecastWins,forecast_losses:forecastDone.length-forecastWins,forecast_accuracy:forecastDone.length?forecastWins/forecastDone.length:null,tracking_start:TRACKING_START,latest_observation:latestObservation}};
}

export default {async fetch(request,env,ctx){
  const request_received_ms=Date.now();
  const url=new URL(request.url);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
  const session=await readSession(request,env.AUTH_SECRET)||{role:"public"};
  const isOwner=ownerSession(session),hasVisitor=session.role==="visitor"&&typeof session.ticket==="string";
  if((url.pathname==="/auth/login"||url.pathname==="/auth/admin")&&request.method==="POST"){
    if(!env.ADMIN_PASSWORD||!env.AUTH_SECRET)return new Response("Owner credentials are not configured. Contact the site administrator.",{status:503,headers:{"Cache-Control":"no-store"}});
    const ownerRoute=url.pathname==="/auth/admin";
    let form;try{form=await boundedForm(request);}catch{return accessLogin(ownerRoute,"Invalid or cross-origin sign-in request.",403);}
    const password=String(form.get("password")||"");
    if(ownerRoute){
      const key=await visitorClientKey(request,env.AUTH_SECRET);
      if(password.length>256||!ownerAttemptAllowed(key))return accessLogin(true,"Too many owner sign-in attempts. Try again in a minute.",429);
      if(!await passwordMatches(password,env.ADMIN_PASSWORD))return accessLogin(true,"Incorrect owner password.",403);
      ownerAttempts.delete(key);
      const token=await signSession({role:"admin",owner_v:2,exp:Date.now()+4*60*60*1000},env.AUTH_SECRET);
      return authRedirect("/admin",token,4*60*60);
    }
    if(isOwner)return new Response(null,{status:303,headers:{Location:"/admin","Cache-Control":"no-store"}});
    if(!visitorPasswordIsValid(password))return accessLogin(false,"Incorrect visitor password.",403);
    const ticket=visitorTicket(),label=String(form.get("label")||"").slice(0,48);
    const result=await admissionCall(env,"/request",{ticketHash:await digestVisitorTicket(ticket),clientKey:await visitorClientKey(request,env.AUTH_SECRET),password,label});
    if(!result.data.ok)return await visitorLogin(env,result.data.error||"Visitor requests unavailable.",result.status);
    const token=await signSession({role:"visitor",ticket,exp:Date.now()+7*24*60*60*1000},env.AUTH_SECRET);
    return authRedirect("/",token,7*24*60*60);
  }
  if(url.pathname==="/auth/logout"){
    if(request.method==="GET")return logoutPage();
    if(request.method!=="POST"||!sameOriginPost(request))return accessLogin(false,"Invalid sign-out request.",403);
    if(hasVisitor)await admissionCall(env,"/end",{ticketHash:await digestVisitorTicket(session.ticket)});
    return authRedirect("/login");
  }
  // The owner chart reference is independent of snapshot/D1/strategy work.
  // It has its own existing rate-limited readers and never enters the shared cache.
  if(url.pathname==="/api/chart-reference"){
    const privateJson=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","Vary":"Cookie"}});
    if(!isOwner)return privateJson({ok:false,error:"Owner sign-in required."},401);
    if(request.method!=="GET")return privateJson({ok:false,error:"Read-only reference."},405);
    const fields=await within((async()=>{
      const official_index=await readOwnerBrti(env,true);
      const kalshi_reference=official_index?.status==="DISABLED"?await readOwnerKalshiReference(env,true):null;
      return {official_index,kalshi_reference};
    })(),1800,{official_index:{ok:false,status:"UNAVAILABLE"},kalshi_reference:null},ctx);
    return privateJson({ok:true,...fields,request_received_ms,server_time_ms:Date.now()});
  }
  if(url.pathname==="/api/paper-tape"){
    if(!isOwner)return json({ok:false,error:"Owner sign-in required."},401);
    if(request.method!=="GET")return json({ok:false,error:"Read-only report."},405);
    const report=url.searchParams.get("section")==="indicator-outcomes"?await readPaperTapeIndicatorOutcomes(env):await readPaperTape(env);return new Response(JSON.stringify(report),{status:report.ok?200:503,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","Vary":"Cookie"}});
  }
  if(url.pathname==="/api/admission/owner"){
    if(!isOwner)return json({ok:false,error:"Owner sign-in required."},401);
    if(request.method==="GET"){
      const result=await admissionCall(env,"/state");return json(result.data,result.status);
    }
    let form;try{form=await boundedForm(request);}catch{return json({ok:false,error:"Invalid or cross-origin access-control request."},403);}
    const action=String(form.get("action")||"");
    if(action==="configure"){
      const password=String(form.get("visitorPassword")||""),ownerPassword=String(form.get("ownerPassword")||"");
      if(!visitorPasswordIsValid(password))return json({ok:false,error:"Visitor password must be 12–128 characters."},400);
      const key=await visitorClientKey(request,env.AUTH_SECRET);
      if(ownerPassword.length>256||!ownerAttemptAllowed(key))return json({ok:false,error:"Too many owner password attempts. Try again in a minute."},429);
      if(!await passwordMatches(ownerPassword,env.ADMIN_PASSWORD))return json({ok:false,error:"Current owner password is incorrect."},403);
      ownerAttempts.delete(key);
      if(await passwordMatches(password,env.ADMIN_PASSWORD))return json({ok:false,error:"Choose a visitor password different from the owner password."},400);
      const result=await admissionCall(env,"/configure",{password});return json(result.data,result.status);
    }
    const result=await admissionCall(env,"/action",{action,id:String(form.get("id")||"")});return json(result.data,result.status);
  }
  // For visitors, the authenticated heartbeat itself verifies and updates the
  // admission record, avoiding a second DO lookup or depending on D1 quota.
  if(hasVisitor&&url.pathname==="/api/visitors/heartbeat"&&request.method==="POST"){
    if(!sameOriginPost(request))return json({ok:false,error:"Cross-origin request."},403);
    const ticketHash=await digestVisitorTicket(session.ticket),result=await admissionCall(env,"/heartbeat",{ticketHash});
    if(!result.data.ok)return endVisitorResponse();
    if(!result.data.skip&&env.DB){
      try{
        const id=stableVisitorId(ticketHash),now=new Date().toISOString(),minUpdate=new Date(Date.now()-45000).toISOString();
        await env.DB.prepare("INSERT INTO site_visitors(visitor_id,first_seen,last_seen) VALUES(?,?,?) ON CONFLICT(visitor_id) DO UPDATE SET last_seen=excluded.last_seen WHERE site_visitors.last_seen<=?").bind(id.toLowerCase(),now,now,minUpdate).run();
      }catch{/* Visitor presence is already recorded independently in the DO. */}
    }
    return json({ok:true});
  }
  // A visitor password alone only creates a pending device. Strongly consistent
  // admission state is checked on EVERY protected visitor request; no approval cache.
  // Owner access and scoped automation remain independent of the Durable Object.
  const monitorPaths=new Set(["/api/health","/api/snapshot","/api/performance"]);
  const monitorAuth=monitorPaths.has(url.pathname)&&request.method==="GET"&&await passwordMatches(request.headers.get("Authorization")?.replace(/^Bearer /,""),env.MONITOR_TOKEN);
  let approvedVisitor=false;
  if(!isOwner&&!monitorAuth){
    if(hasVisitor&&url.pathname!=="/admin"){
      const state=await visitorStatus(env,session.ticket);
      if(state==="approved"&&visitorAllowed(request))approvedVisitor=true;
      else if(url.pathname==="/login"||url.pathname==="/"){
        if(state==="pending")return waitingPage();
        if(state==="approved"&&url.pathname==="/login")return new Response(null,{status:303,headers:{Location:"/","Cache-Control":"no-store"}});
        return await visitorLogin(env,"Visitor access ended. Request entry again if the owner allows it.");
      }else if(url.pathname.startsWith("/api/"))return state==="approved"?json({ok:false,error:"Owner-only route."},403):endVisitorResponse();
      else return accessLogin(false,"Visitor access is not approved.");
    }else{
      if(url.pathname.startsWith("/api/"))return json({ok:false,error:"Owner login required."},401);
      return url.pathname==="/admin"?accessLogin(true):await visitorLogin(env);
    }
  }
  async function refreshApprovedCookie(response){
    if(approvedVisitor&&Number(session.exp)-Date.now()<3*24*60*60*1000){
      // The cookie identifies a device only. DO approval is always checked before renewal and remains authoritative for its exact expiration.
      const token=await signSession({role:"visitor",ticket:session.ticket,exp:Date.now()+7*24*60*60*1000},env.AUTH_SECRET);
      response.headers.set("Set-Cookie",cookie(token,7*24*60*60));
    }
    return response;
  }
  if(url.pathname==="/admin"){
    if(!isOwner)return accessLogin(true);
    return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0b0e13"><title>Owner Console · BTC Dashboard</title><style>
:root{color-scheme:dark;--bg:#090d12;--surface:#11171e;--line:#29323c;--text:#eef2f6;--muted:#a2adba;--accent:#d8e2ed;--green:#74e3ab}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);min-height:100vh;font:14px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-feature-settings:"tnum";-webkit-font-smoothing:antialiased;padding:26px 24px 70px}main{max-width:1120px;margin:auto}header{display:flex;justify-content:space-between;align-items:center;gap:20px;margin:0 0 22px;padding:0 0 18px;border-bottom:1px solid var(--line)}header p{margin:6px 0 0}.eyebrow{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9caab8;font-weight:700}h1{font-size:clamp(25px,3vw,34px);line-height:1.2;letter-spacing:-.035em;font-weight:660;margin:5px 0}h2{font-size:18px;letter-spacing:-.02em;font-weight:650;margin:0 0 8px}h3{font-size:16px}.muted{color:var(--muted)}.panel{border:1px solid var(--line);background:var(--surface);padding:20px;border-radius:14px;margin:0 0 14px;box-shadow:0 6px 20px #0002}.metric{border:1px solid #26313d;background:#0b1118;padding:16px;border-radius:10px;min-width:0}.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:14px 0}.metric small{display:block;color:#a2adba;font-size:12px}.metric strong{display:block;font-size:clamp(25px,3vw,36px);line-height:1.15;margin:8px 0 2px;font-weight:650;letter-spacing:-.025em;font-variant-numeric:tabular-nums}.live{color:var(--green)}a{color:#bcd2ea;text-decoration:none}a:hover{text-decoration:underline}button,.nav-btn{color:#d4e0ec;border:1px solid #344151;border-radius:8px;background:#19232d;padding:8px 13px;font:inherit;font-weight:600;cursor:pointer;white-space:normal}button:hover,.nav-btn:hover{background:#253341;text-decoration:none}button:focus-visible,a:focus-visible{outline:2px solid #adc7e2;outline-offset:2px}.toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.status{font-size:13px}.warn{color:#f4c27f}.foot{font-size:12px}.links{display:flex;gap:12px;flex-wrap:wrap;align-items:center}.section-label{font-size:11px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#8595a7;margin:16px 0 7px}.runtime{padding:16px;color:var(--muted)}.runtime h2{color:var(--text)}#audienceStatus{border-top:1px solid var(--line);padding-top:10px}#horizonResults p{margin:0;padding:9px 0;border-bottom:1px solid #23313d}#horizonResults p:last-child{border:0}@media(max-width:720px){body{padding:18px 12px 42px}header{align-items:flex-start;flex-direction:column;gap:12px}.panel{padding:15px}.metric{padding:12px}.metrics{gap:7px}.metric small{font-size:11px}.metric strong{font-size:25px}}@media(max-width:440px){.metrics{grid-template-columns:1fr}.metric strong{font-size:28px}.toolbar button{padding:8px 10px}}/* Graphite glass owner console — visual-only styling, existing geometry preserved. */
:root{--bg:#090b0e;--surface:#181c20;--line:#3b4147;--text:#f0f2f4;--muted:#b0b8c1;--accent:#dfe5eb}
body{background:radial-gradient(ellipse at 50% -12%,#30353b,transparent 56%),radial-gradient(ellipse at 87% 36%,#48382725,transparent 45%),linear-gradient(180deg,#111418,#090b0d 76%,#0d1012);background-attachment:fixed;color:var(--text)}
header{border-bottom-color:#41484f}.eyebrow,.section-label{color:#b1bac4}.panel{background:linear-gradient(150deg,#23272c,#181c20 58%,#131619);border-color:#3c4249;box-shadow:inset 0 1px 0 #ffffff0d,0 10px 30px #0005}
.metric{background:linear-gradient(150deg,#1d2126,#111418);border-color:#3b4149;box-shadow:inset 0 1px 0 #ffffff0a}.metric small{color:#afb8c2}.metric strong{color:#f1f3f6}.metric strong.live{color:var(--green)}
button,.nav-btn{background:linear-gradient(145deg,#30363c,#202429);border-color:#4c535b;color:#e0e5eb;box-shadow:inset 0 1px 0 #ffffff10}button:hover,.nav-btn:hover{background:linear-gradient(145deg,#3a4148,#2b3036);color:#fff}
button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid #d0dce8;outline-offset:2px}a{color:#d2dce7}
#admissionPanel input{background:#101316!important;border-color:#49515a!important;box-shadow:inset 0 1px 3px #0004}
#admissionPanel .primary{background:linear-gradient(150deg,#eef1f4,#bdc6ce)!important;color:#11171c!important;border-color:#dce3e9!important}
#admissionPanel .device,#admissionPanel .feedback{background:linear-gradient(145deg,#202429,#14171b)!important;border-color:#3b424a!important}
#admissionPanel .device .danger{background:linear-gradient(150deg,#352028,#26171c)!important;color:#f5b4bb!important;border-color:#75414a!important}
#admissionPanel input:focus{outline:2px solid #cad6e2!important;outline-offset:2px}
.panel{background:linear-gradient(148deg,#20252b,#14181d 60%,#101318);box-shadow:inset 0 1px #ffffff12,0 14px 36px #0006;border-color:#ffffff21}
.metric{box-shadow:inset 0 1px #ffffff10;min-width:0;font-variant-numeric:tabular-nums}
.eyebrow,.section-label{letter-spacing:.14em}header h1{letter-spacing:-.045em}
#tapeDetails{border:1px solid #ffffff24;border-radius:12px;background:#0e1216;padding:12px 15px;margin:14px 0;min-width:0}
#tapeDetails summary{cursor:pointer;font-weight:650;color:#dde4ed}
#tapeDetails p{margin:8px 0;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
#tapeDetails table{width:100%;border-collapse:collapse;font-size:12px;text-align:right;font-variant-numeric:tabular-nums;table-layout:fixed}
#tapeDetails th,#tapeDetails td{padding:7px 2px;border-bottom:1px solid #ffffff16;overflow-wrap:anywhere;white-space:normal}
#tapeDetails :is(th,td):first-child{text-align:left;width:34%}
#tapeDetails td:nth-child(2){color:#66dfb4}#tapeDetails td:nth-child(3){color:#ff93a1}
@media(max-width:500px){#tapeDetails{padding:10px}#tapeDetails table{font-size:11px}}
</style></head><body><main><header><div><div class="eyebrow">BTC / Kalshi Intelligence · Private</div><h1>Owner console</h1><p class="muted">Owner-only audience analytics, access control and paper research.</p></div><nav class="links"><a class="nav-btn" href="/">Dashboard</a><a class="nav-btn" href="/auth/logout">Sign out</a></nav></header><div class="section-label">Audience</div><section class="panel" aria-labelledby="audience"><div class="toolbar"><h2 id="audience" style="margin:0;flex:1">Live audience</h2><button id="admissionRefreshTop" type="button">Refresh</button></div><div class="metrics"><div class="metric"><small>Online visitors / capacity</small><strong id="visitorOnline" class="live">— / 200</strong></div><div class="metric"><small>Approved slots used</small><strong id="visitorSlots">— / 200</strong></div><div class="metric"><small>Pending requests</small><strong id="visitorPending">—</strong></div></div><div id="visitorCapacityStatus" class="status muted" aria-live="polite">Checking visitor heartbeat counts…</div><p class="muted foot">Distinct approved visitor devices only, excluding the owner. Online means a recent heartbeat, not a count of unique people. 200 is the approval-slot limit, not a guaranteed simultaneous service capacity.</p><details id="legacyAudience"><summary class="muted">Additional browser history (D1)</summary><div class="toolbar"><button id="refreshAudience" type="button">Refresh history</button></div><div class="metrics"><div class="metric"><small>Recorded browsers active · last 2 min</small><strong id="activeVisitors">—</strong></div><div class="metric"><small>New browser IDs today · UTC</small><strong id="todayVisitors">—</strong></div><div class="metric"><small>Recorded browser IDs · total</small><strong id="totalVisitors">—</strong></div></div><div id="audienceStatus" class="status muted" aria-live="polite">Expand to load historical browser counts.</div></details></section><div class="section-label">Visitor access control</div>${ownerAdmissionPanel}<div class="section-label">Paper research</div><section class="panel" aria-labelledby="tapeHeading"><div class="toolbar"><h2 id="tapeHeading" style="margin:0;flex:1">Independent paper decisions</h2><button type="button" id="refreshTape">Refresh results</button></div><p class="foot muted">Last 3 days · FRESH_BOOK_V1 verified-snapshot cohort shown separately from historical mixed policy. First directional forecast per contract and first eligible hypothetical one-unit BUY at the recorded book quote. Pre-D1 learning/risk gate; no actual trades, orders or fills.</p><div class="metrics"><div class="metric"><small>Forecast correct / wrong</small><strong id="tapeScore">—</strong><small id="tapeAccuracy">Awaiting finalized results</small></div><div class="metric"><small>Directional coverage</small><strong id="tapeCoverage">—</strong><small id="tapeWindows">Observed contracts only</small></div><div class="metric"><small>Hypothetical net</small><strong id="tapeNet">—</strong><small id="tapeBuys">No real fills</small></div></div><p id="tapeStatus" class="status muted" aria-live="polite">Loading independent observations…</p><details id="tapeDetails"><summary>Results by side and live indicator counts</summary><div id="sideSummary"></div><h3>Live indicator activity</h3><p id="indicatorStatus" class="muted">Collecting samples…</p><table><thead><tr><th>Indicator</th><th>UP</th><th>DOWN</th><th>Flat</th><th>Both</th><th>N/A</th></tr></thead><tbody id="indicatorRows"></tbody></table><p class="muted">Volume and ATR measure availability. Flat includes their valid inputs. Divergence and retest are research only. A zero flag prompts review after 200 valid observations.</p><h3>Official +3-minute indicator outcomes</h3><p id="indicatorOutcomeStatus" class="muted">Awaiting finalized forward samples…</p><div style="overflow-x:auto;max-width:100%"><table><thead><tr><th>Indicator</th><th>UP correct/total · rate</th><th>DOWN correct/total · rate</th><th>Accuracy / coverage</th><th>Flat / both / N/A</th><th>Paired right: indicator / midpoint</th></tr></thead><tbody id="indicatorOutcomeRows"></tbody></table></div><p class="muted">Each indicator is measured independently against official settlement at 12 minutes nominal remaining. Per-side rates are historical hit rates, not current probabilities or profit. Small n means fewer than 30 directional calls. Missing, late and unverified windows reduce coverage, not accuracy. Midpoint comparisons use only matched directional samples; no fees, no real fills, no proof of future results.</p></details><h3>Recent pattern checkpoint forecasts · forward only</h3><p id="checkpointForecastStatus" class="foot muted" aria-live="polite">Awaiting new finalized checkpoint predictions…</p><div id="checkpointForecastResults" class="foot" aria-live="polite"></div><p class="foot muted">12m, 9m and 6m remaining: current immutable model, not the historical backtest. High-confidence subset shown separately. Missing, late and unavailable count against coverage, not correctness. Forecast only; no entry or real trade outcome.</p><details class="foot"><summary>Checkpoint quote quality and hypothetical cost · no actual fills</summary><p id="checkpointQuoteStatus" class="muted" aria-live="polite">Awaiting fresh exact checkpoint quotes…</p><div id="checkpointQuoteResults" aria-live="polite"></div><p class="muted">One unit at the directly observed ask plus estimated fee, valued only at official settlement. Not a fill, entry rule or guaranteed return. Aggregate net ROI is total hypothetical net divided by total estimated cost; never add overlapping horizons. Repricing compares the earlier forecast side at two exact book samples, not a guaranteed entry between samples.</p></details><h3>Fixed one-entry paper research hypothesis</h3><p id="checkpointPolicyStatus" class="foot muted" aria-live="polite">Awaiting new finalized strategy-cohort windows…</p><div id="checkpointPolicyResults" class="foot" aria-live="polite"></div><p class="foot muted">First high-confidence exact 12m or 9m checkpoint with a verified same-time one-unit quote costing at most $0.80 including estimated fee. One choice per contract, held to settlement; no later re-selection. This is a fixed prospective hypothesis, not a live entry rule, confirmed fill or guaranteed return. No tuning or promotion until separate adequate validation.</p><h3>Exact-minute research · rolling 30 days</h3><p id="horizonStatus" class="foot muted" aria-live="polite">Awaiting finalized observations…</p><div id="horizonResults" class="foot" aria-live="polite"></div><p class="foot muted">Each decision minute is scored independently, with missing and late samples excluded from accuracy but included in coverage. No interpolated prices or actual trade results.</p><details class="foot"><summary>Decision reason associations (forward research)</summary><p id="reasonStatus" class="muted" aria-live="polite">Awaiting forward reason samples.</p><div id="reasonResults"></div><p class="muted">Counts are associations with the recorded decision context, not proof a reason caused the result. Missing/late samples have no inferred reason. Do not add counts across dimensions or treat hypothetical outcomes as real trades.</p></details><p class="foot"><a href="/api/paper-tape">View owner-only decision details</a></p></section><section class="panel runtime"><h2>System &amp; recovery</h2><p class="muted">Cloudflare Worker, static assets and D1 persistent storage. Trading remains paper-only. Dashboard viewing requires either the owner login or the owner's explicit visitor approval. Audience counts and access controls are owner-only.</p><div class="links"><a href="/">Open dashboard</a><a href="/api/health">View collector health</a><a href="/api/paper-tape">Independent paper decision tape (JSON)</a><a href="/auth/logout">Sign out</a></div></section></main><script>
const el=id=>document.getElementById(id);let reading=false,hasCounts=false;const fmt=n=>Number.isFinite(n)?n.toLocaleString():"—";
async function refreshAudience(){if(reading)return;reading=true;try{
const response=await fetch("/api/visitors/stats",{cache:"no-store",credentials:"same-origin"}),d=await response.json();
if(!response.ok||d.ok!==true)throw Error(d.error||"Stats unavailable.");
el("activeVisitors").textContent=fmt(d.active);el("todayVisitors").textContent=fmt(d.today);el("totalVisitors").textContent=fmt(d.total);hasCounts=true;
el("audienceStatus").className="status muted";el("audienceStatus").textContent="Active as of "+new Date(d.as_of).toLocaleTimeString()+" · totals as of "+new Date(d.totals_as_of||d.as_of).toLocaleTimeString()+".";
}catch(e){el("audienceStatus").className="status warn";el("audienceStatus").textContent=hasCounts?"Last verified D1 counts retained. New browser history temporarily unavailable.":"Browser history temporarily unavailable (database). Live approved-visitor counts use separate admission storage.";}finally{reading=false;}}
el("refreshAudience").addEventListener("click",refreshAudience);el("legacyAudience").addEventListener("toggle",()=>{if(el("legacyAudience").open)refreshAudience()});setInterval(()=>{if(el("legacyAudience").open&&document.visibilityState!=="hidden")refreshAudience()},45000);document.addEventListener("visibilitychange",()=>{if(el("legacyAudience").open&&document.visibilityState!=="hidden")refreshAudience()});
let tapeBusy=false;
async function refreshTape(){
 if(tapeBusy)return;tapeBusy=true;
 try{
  const response=await fetch("/api/paper-tape",{cache:"no-store",credentials:"same-origin"}),d=await response.json();
  if(!response.ok||d.ok!==true)throw Error("Independent tape unavailable.");
  const current=d.fresh_book_summary||{},history=d.summary||{};
  const f=current.first_forecast_per_contract||{},b=current.first_quote_eligible_buy_per_contract||{};
  const pct=n=>Number.isFinite(n)?(100*n).toFixed(1)+"%":"—";
  el("tapeScore").textContent=Number.isFinite(f.correct)&&Number.isFinite(f.wrong)?f.correct+" / "+f.wrong:"—";
  el("tapeAccuracy").textContent="Finalized accuracy: "+pct(f.accuracy);
  el("tapeCoverage").textContent=pct(f.coverage);
  el("tapeWindows").textContent=(f.directional??0)+" directional / "+(current.contracts??0)+" verified observed windows";
  el("tapeNet").textContent=Number.isFinite(b.hypothetical_net)?(b.hypothetical_net>=0?"+":"-")+"$"+Math.abs(b.hypothetical_net).toFixed(2):"—";
  el("tapeBuys").textContent=(b.settled??0)+" finalized hypothetical buys";
  const fmt=v=>Number.isFinite(v)?(v<0?"−":"")+"$"+Math.abs(v).toFixed(3):"—";
  const panel=el("sideSummary"),summary=current,book=summary.first_buy_economics?.book_only;
  panel.replaceChildren();
  function add(text){const p=document.createElement("p");p.textContent=text;panel.append(p);}
  add("FRESH_BOOK_V1 · Rolling 3 days · "+(d.scoring_policy?.start_at?"Started "+new Date(d.scoring_policy.start_at).toLocaleString()+" · ":"Awaiting forward start · ")+summary.settled_contracts+" settled · "+summary.pending_contracts+" pending · "+summary.void_contracts+" void · "+summary.no_entry+" with no entry so far · "+d.gap_minutes+" recorded gaps");
  for(const [name,metric] of [["First forecast",f],["First technical signal",summary.first_technical_per_contract],["First quoted entry",b]]){
   if(!metric?.by_direction)continue;
   add(name+" · "+["UP","DOWN"].map(side=>{const x=metric.by_direction[side];return side+" "+x.correct+"/"+(x.correct+x.wrong)+" correct ("+pct(x.accuracy)+")";}).join(" · "));
  }
  add(summary.technical_withdrawals+" technical signals withdrawn · "+summary.technical_reversals+" later flipped · "+summary.blocked_correct+" of "+summary.blocked_contracts+" unentered setups were directionally correct");
  if(book)for(const [name,x] of [["Depth-verified entries",book],...Object.entries(book.by_direction)]){
   add(name+" · "+x.wins+"/"+x.settled+" wins · cost "+fmt(x.cost)+" · gross "+fmt(x.gross)+" · fees "+fmt(x.fees)+" · net "+fmt(x.net)+" · ROI "+pct(x.roi)+" · drawdown "+fmt(x.max_drawdown));
  }
  add("One hypothetical contract per first eligible entry. Older mixed-policy history remains separate: "+(history.settled_contracts??0)+" settled, "+(history.first_forecast_per_contract?.correct??0)+"/"+((history.first_forecast_per_contract?.correct??0)+(history.first_forecast_per_contract?.wrong??0))+" forecast correct, hypothetical net "+fmt(history.first_quote_eligible_buy_per_contract?.hypothetical_net)+". Includes older listing/book observations; not directly comparable.");
  const attempts=d.scoring_policy?.scheduled_attempts;
  if(attempts)add("Scheduled first attempts · "+attempts.accepted+" verified / "+attempts.unavailable+" unavailable (not scored) · "+Object.entries(attempts.failures||{}).map(([key,value])=>key.replaceAll("_"," ")+" "+value).join(", "));
  const audit=d.indicator_health;
  el("indicatorRows").replaceChildren();
  el("indicatorStatus").textContent=audit?audit.samples+" scheduled minutes · "+(audit.flags.length?"Review "+audit.flags.join(", ").replaceAll("_"," "):audit.samples<200?"Building sample":"No current alerts"):"Waiting for new indicator observations.";
  for(const [name,x] of Object.entries(audit?.counts||{})){
   const tr=document.createElement("tr");
   for(const value of [name.replaceAll("_"," "),x.up,x.down,x.neutral,x.conflict,x.unavailable]){
    const td=document.createElement("td");td.textContent=String(value);tr.append(td);
   }
   el("indicatorRows").append(tr);
  }
  const outcomes=d.indicator_outcomes_v1;
  el("indicatorOutcomeRows").replaceChildren();
  el("indicatorOutcomeStatus").textContent=outcomes?.start_at?"Forward only since "+new Date(outcomes.start_at).toLocaleString()+" · "+outcomes.finalized+" finalized observed windows · "+outcomes.captured+" captured / "+outcomes.missing+" missing / "+outcomes.late+" late / "+outcomes.unverified+" unverified":"New exact-minute indicator outcome cohort has not started.";
  const sideRate=x=>{const c=x?.correct,w=x?.wrong,n=x?.calls;if(![c,w,n].every(v=>Number.isSafeInteger(v)&&v>=0)||n!==c+w||!n)return "— (no sample)";return c+"/"+n+" · "+(100*c/n).toFixed(1)+"%"+(n<30?" · small n":"");};
  for(const [name,x] of Object.entries(outcomes?.indicators||{})){
   const tr=document.createElement("tr"),pair=x.paired_midpoint;
   for(const value of [name.replaceAll("_"," ")+(x.input_only?" (input only)":""),x.input_only?"Input only":sideRate(x.by_direction?.UP),x.input_only?"Input only":sideRate(x.by_direction?.DOWN),pct(x.accuracy)+" / "+pct(x.coverage),x.neutral+" / "+x.conflict+" / "+x.unavailable,pair.indicator_correct+" / "+pair.midpoint_correct+" ("+pair.calls+" matched)"]){
    const td=document.createElement("td");td.textContent=String(value);tr.append(td);
   }
   el("indicatorOutcomeRows").append(tr);
  }
  const t=d.latest_observation_at;
  el("tapeStatus").className=Number.isFinite(t)&&Date.now()-t<180000?"status muted":"status warn";
  const checkpoints=d.checkpoint_forecasts_v1;
  el("checkpointForecastResults").replaceChildren();
  el("checkpointForecastStatus").textContent=checkpoints?.start_at?("Current model "+checkpoints.model+" · forward only since "+new Date(checkpoints.start_at).toLocaleString()+" · rolling 30 days, separate from historical testing."):"Recent checkpoint forecast cohort has not started.";
  const checkpointLine=(name,m)=>{
   const p=document.createElement("p"),u=m?.by_direction?.UP||{},dn=m?.by_direction?.DOWN||{};
   p.textContent=name+": "+(m?.correct??0)+" right / "+(m?.wrong??0)+" wrong ("+pct(m?.accuracy)+") · "+pct(m?.coverage)+" coverage"+((m?.calls??0)<30?" · small n":"")+" · UP "+(u.correct??0)+"/"+(u.wrong??0)+" ("+pct(u.accuracy)+") · DOWN "+(dn.correct??0)+"/"+(dn.wrong??0)+" ("+pct(dn.accuracy)+")";
   return p;
  };
  for(const h of checkpoints?.horizons||[]){
   const heading=document.createElement("h4");heading.textContent=h.remaining_minutes+"m remaining · "+h.finalized+" finalized observed windows";el("checkpointForecastResults").append(heading,checkpointLine("All directional forecasts",h.all),checkpointLine("High-confidence selected",h.selected));
   const p=document.createElement("p"),reasonLabels={CONTRACT_UNAVAILABLE:"contract",SNAPSHOT_TIMESTAMPS:"snapshot timestamps",CHECKPOINT_NOT_READY:"not ready",CHECKPOINT_BOUNDARY:"checkpoint boundary",CANDLE_SOURCE_UNAVAILABLE:"candle source unavailable",NON_BINANCE_SOURCE:"non-Binance fallback",LATEST_CLOSED_MINUTE_UNVERIFIED:"latest closed minute",CANDLE_HISTORY_UNAVAILABLE:"exact history missing",CANDLE_FLOW_FIELDS_UNAVAILABLE:"quote/taker fields missing",CANDLE_INPUT_INVALID:"invalid candle fields",STRIKE_UNAVAILABLE:"strike",INFERENCE_UNAVAILABLE:"inference unavailable",INFERENCE_EXCEPTION:"inference exception",EVALUATOR_MISSING:"evaluator missing",EVALUATOR_EXCEPTION:"evaluator exception",UNKNOWN:"unknown / legacy"},why=Object.entries(reasonLabels).filter(([k])=>Number.isSafeInteger(h.unavailable_by_reason?.[k])&&h.unavailable_by_reason[k]>0).map(([k,label])=>label+" "+h.unavailable_by_reason[k]);p.textContent=h.captured+" captured · "+h.neutral+" neutral · "+h.missing+" missing / "+h.late+" late / "+h.unavailable+" unavailable / "+h.unverified+" unverified"+(why.length?" · unavailable causes: "+why.join(", "):"");el("checkpointForecastResults").append(p);
  }
  const quotes=d.checkpoint_quote_attribution_v1;
  el("checkpointQuoteResults").replaceChildren();
  el("checkpointQuoteStatus").textContent=quotes?.start_at?"Forward quote cohort since "+new Date(quotes.start_at).toLocaleString()+" · separate from forecast accuracy and actual trades.":"Prospective checkpoint quote cohort has not started.";
  const quoteMoney=n=>Number.isFinite(n)?(n<0?"−":"")+"$"+Math.abs(n).toFixed(3):"—";
  for(const h of quotes?.horizons||[]){
   const title=document.createElement("h4");title.textContent=h.remaining_minutes+"m remaining · "+h.captured+"/"+h.finalized+" verified quote samples · "+h.missing+" missing / "+h.late+" late / "+h.unavailable+" unavailable / "+h.unverified+" unverified";el("checkpointQuoteResults").append(title);
   for(const [name,x] of [["All directional forecasts",h.all],["High-confidence subset",h.selected]]){
    const p=document.createElement("p");p.textContent=name+": "+x.quoted+"/"+x.forecast_calls+" observed one-unit quotes · mean ask "+quoteMoney(x.mean_ask)+" · mean estimated cost "+quoteMoney(x.mean_estimated_unit_cost)+" · total estimated cost "+quoteMoney(x.total_estimated_cost)+" · fees "+quoteMoney(x.estimated_fees)+" · hypothetical net "+quoteMoney(x.hypothetical_net)+" · net ROI "+pct(x.net_roi)+" · ≤1.1× payout: "+x.gross_at_most_1_1+" before fees / "+x.after_fee_at_most_1_1+" after estimated fees";el("checkpointQuoteResults").append(p);
   }
  }
  for(const h of quotes?.repricing||[]){
   const title=document.createElement("h4");title.textContent=(15-h.earlier_elapsed_minutes)+"m → "+(15-h.later_elapsed_minutes)+"m remaining · same earlier side";el("checkpointQuoteResults").append(title);
   for(const [name,x] of [["All earlier forecasts",h.all],["High-confidence earlier subset",h.selected]]){
    const p=document.createElement("p");p.textContent=name+": "+x.paired+"/"+x.forecast_calls+" paired quotes · "+x.earlier_cheaper+" earlier cheaper / "+x.equal+" equal / "+x.earlier_more_expensive+" earlier dearer · mean ask "+quoteMoney(x.mean_earlier_ask)+" → "+quoteMoney(x.mean_later_ask)+" · later minus earlier "+quoteMoney(x.mean_later_minus_earlier_ask);el("checkpointQuoteResults").append(p);
   }
  }
  const policy=d.checkpoint_policy_v1;
  el("checkpointPolicyResults").replaceChildren();
  el("checkpointPolicyStatus").textContent=policy?.start_at?"Fixed forward cohort "+policy.policy+" · since "+new Date(policy.start_at).toLocaleString()+" · not promoted.":"Fixed prospective one-entry cohort has not started.";
  if(policy?.start_at){
   const panel=el("checkpointPolicyResults"),line=(text)=>{const p=document.createElement("p");p.textContent=text;panel.append(p);};
   const stats=(name,x)=>name+": "+x.entries+" entries · "+x.correct+" right / "+x.wrong+" wrong ("+pct(x.accuracy)+") · "+pct(x.coverage)+" coverage · total estimated cost "+quoteMoney(x.total_estimated_cost)+" · fees "+quoteMoney(x.estimated_fees)+" · hypothetical net "+quoteMoney(x.hypothetical_net)+" · aggregate net ROI "+pct(x.net_roi);
   line(policy.finalized+" finalized observed windows · "+policy.entries+" hypothetical one-unit choices · "+policy.no_entry+" no entry");
   line(stats("Fixed hypothesis",policy));for(const d of ["UP","DOWN"])if(policy.by_direction?.[d])line(stats(d,policy.by_direction[d]));
   const stress=policy.slippage_1c_same_sample;if(stress)line("1¢ extra cost on the same choices: "+quoteMoney(stress.hypothetical_net)+" hypothetical net · "+pct(stress.net_roi)+" net ROI · no re-selection.");
   for(const h of policy.considered_by_checkpoint||[])line(h.remaining_minutes+"m remaining · "+h.considered+" considered / "+h.selected+" chosen · "+Object.entries(h.counts||{}).filter(([,n])=>n>0).map(([k,n])=>k.replaceAll("_"," ").toLowerCase()+" "+n).join(" · "));
   const benchmark=policy.observed_pre_d1_benchmark;
   if(benchmark){line(stats("Separate observed pre-D1 quote benchmark (not fills)",benchmark));if(benchmark.statuses)line("Benchmark status: "+Object.entries(benchmark.statuses).map(([k,n])=>k.replaceAll("_"," ").toLowerCase()+" "+n).join(" · "));}
  }
  const exact=d.fresh_book_horizons;
  el("horizonResults").replaceChildren();
  el("horizonStatus").textContent=exact?.start_at?"FRESH_BOOK_V1 forward-only since "+new Date(exact.start_at).toLocaleString()+" · "+exact.finalized_binary_contracts+" finalized observed binary contracts.":"Exact-minute tracking not started yet.";
  for(const h of exact?.horizons||[]){const row=document.createElement("p"),forecast=h.forecast||{},entry=h.hypothetical_entry||{},net=entry.net_after_estimated_cost;row.textContent="+"+h.elapsed_minute+" min ("+h.nominal_minutes_remaining+"m nominal left): strict forecast "+(forecast.correct??0)+" correct / "+(forecast.incorrect??0)+" wrong ("+pct(forecast.accuracy)+") · "+pct(forecast.coverage)+" coverage · "+h.abstain+" abstain / "+h.missing+" missing / "+h.late+" late · "+(entry.calls??0)+" hypothetical buys · "+(entry.correct??0)+" right / "+(entry.incorrect??0)+" wrong ("+pct(entry.accuracy)+") · net "+(Number.isFinite(net)?(net>=0?"+":"-")+"$"+Math.abs(net).toFixed(2):"—");row.textContent+=" · "+h.finalized_binary_contracts+" finalized in cohort"+(h.start_at?" since "+new Date(h.start_at).toLocaleString():"");el("horizonResults").append(row);}
  const attribution=d.exact_horizon_summary?.reason_attribution;
  el("reasonResults").replaceChildren();
  el("reasonStatus").textContent=attribution?.start_at?"Historical mixed-policy reason associations since "+new Date(attribution.start_at).toLocaleString()+" · "+attribution.attributed_finalized_contracts+" finalized observed windows · "+attribution.prior_unattributed_finalized_contracts+" older without reason attribution.":"Reason tracking has not started.";
  for(const h of attribution?.horizons||[]){
   const heading=document.createElement("h4");heading.textContent="+"+h.elapsed_minute+" min ("+h.nominal_minutes_remaining+"m nominal remaining)";el("reasonResults").append(heading);
   for(const [title,metric] of [["Pre-D1 strategy direction vs settlement",h.strategy_vs_settlement],["Underlying market pressure vs settlement (descriptive, not a forecast)",h.displayed_pressure_vs_settlement]]){
    const p=document.createElement("p"),m=metric||{},u=m.by_direction?.UP||{},dn=m.by_direction?.DOWN||{};
    p.textContent=title+": "+(m.correct??0)+" right / "+(m.incorrect??0)+" wrong ("+pct(m.accuracy)+") · "+pct(m.coverage)+" coverage · "+(m.abstain??0)+" abstain / "+(m.missing??0)+" missing / "+(m.late??0)+" late / "+(m.unknown??0)+" unknown · UP "+(u.correct??0)+" / "+(u.incorrect??0)+" · DOWN "+(dn.correct??0)+" / "+(dn.incorrect??0);
    el("reasonResults").append(p);
   }
   for(const [dimension,groups] of Object.entries(h.dimensions||{})){
    if(!Object.keys(groups).length)continue;
    const label=document.createElement("strong");label.textContent=dimension.replaceAll("_"," ");el("reasonResults").append(label);
    for(const [code,row] of Object.entries(groups)){
     const p=document.createElement("p"),f=row.forecast?.by_direction||{},e=row.eligible_hypothetical_entry||{},ab=row.abstention_by_outcome||{},mi=row.missing_by_outcome||{},la=row.late_by_outcome||{};
     const sum=x=>(x.UP??0)+(x.DOWN??0);
     p.textContent=code.replaceAll("_"," ").toLowerCase()+" · "+row.observations+" samples · forecast UP "+(f.UP?.correct??0)+" right / "+(f.UP?.incorrect??0)+" wrong, DOWN "+(f.DOWN?.correct??0)+" right / "+(f.DOWN?.incorrect??0)+" wrong · "+sum(ab)+" abstain, "+sum(mi)+" missing, "+sum(la)+" late · eligible hypothetical entries "+(e.correct??0)+" right / "+(e.incorrect??0)+" wrong.";
     el("reasonResults").append(p);
    }
   }
  }
  el("tapeStatus").textContent=(Number.isFinite(t)?"Latest observation: "+new Date(t).toLocaleString()+(Date.now()-t>=180000?" · stale":""):"No recorded observations yet")+". Recorded gap minutes: "+(d.gap_minutes??0)+".";
 }catch{
  el("indicatorStatus").textContent="Current counters unavailable. Prior values may be stale.";el("indicatorOutcomeStatus").textContent="No new finalized indicator outcomes confirmed.";el("checkpointForecastStatus").textContent="No new finalized checkpoint forecasts confirmed.";el("checkpointQuoteStatus").textContent="No new finalized checkpoint quote estimates confirmed.";el("checkpointPolicyStatus").textContent="No new finalized strategy-cohort results confirmed.";el("tapeStatus").className="status warn";el("tapeStatus").textContent="Independent tape unavailable. No new results confirmed.";el("horizonStatus").textContent="No new exact-minute research results confirmed.";el("reasonStatus").textContent="No new reason research results confirmed.";
 }finally{tapeBusy=false;}
}
el("refreshTape").addEventListener("click",refreshTape);refreshTape();
${ownerAdmissionScript}
el("admissionRefreshTop").addEventListener("click",()=>el("admissionRefresh").click());
</script></body></html>`,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"same-origin"}});
  }
  if(url.pathname==="/login")return new Response(null,{status:303,headers:{Location:isOwner?"/admin":"/","Cache-Control":"no-store"}});
  if(url.pathname==="/api/visitors/heartbeat"&&request.method==="POST"){
    if(!env.DB)return json({ok:false,error:"Visitor database is not configured."},503);
    try{
      const body=await request.json(),id=String(body?.visitor_id||"");
      if(!validVisitorId(id))return json({ok:false,error:"Invalid anonymous visitor ID."},400);
      const now=new Date().toISOString(),minUpdate=new Date(Date.now()-45000).toISOString();
      await env.DB.prepare("INSERT INTO site_visitors(visitor_id,first_seen,last_seen) VALUES(?,?,?) ON CONFLICT(visitor_id) DO UPDATE SET last_seen=excluded.last_seen WHERE site_visitors.last_seen<=?").bind(id.toLowerCase(),now,now,minUpdate).run();
      return json({ok:true});
    }catch(e){return json({ok:false,error:String(e.message||e)},400);}
  }
  if(url.pathname==="/api/visitors/stats"){
    if(!isOwner)return json({ok:false,error:"Administrator access required."},403);
    if(!env.DB)return json({ok:false,error:"Visitor database is not configured."},503);
    try{
      if(ownerStatsCache&&Date.now()-ownerStatsAt<45000)return json(ownerStatsCache);
      if(!ownerStatsInFlight)ownerStatsInFlight=(async()=>{
        try{
          const now=new Date(),activeSince=new Date(now.getTime()-ACTIVE_VISITOR_MS).toISOString();
          const dayStart=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())).toISOString();
          const active=await env.DB.prepare("SELECT COUNT(*) AS n FROM site_visitors WHERE last_seen>=?").bind(activeSince).first();
          // Active is recalculated frequently; the expensive lifetime COUNT
          // is cached separately for 15 minutes and labelled with its own date.
          if(!ownerStatsTotals||Date.now()-ownerStatsTotalsAt>=900000||ownerStatsTotals.dayStart!==dayStart){
            const [total,today]=await Promise.all([
             env.DB.prepare("SELECT COUNT(*) AS n FROM site_visitors").first(),
             env.DB.prepare("SELECT COUNT(*) AS n FROM site_visitors WHERE first_seen>=?").bind(dayStart).first()
            ]);
            if(!total||!today)throw new Error("Visitor totals unavailable.");
            ownerStatsTotals={total:Number(total.n),today:Number(today.n),dayStart,as_of:now.toISOString()};ownerStatsTotalsAt=Date.now();
          }
          if(!active)throw new Error("Active visitor count unavailable.");
          ownerStatsCache={ok:true,active:Number(active.n),total:ownerStatsTotals.total,today:ownerStatsTotals.today,active_window_seconds:ACTIVE_VISITOR_MS/1000,as_of:now.toISOString(),totals_as_of:ownerStatsTotals.as_of,unit:"anonymous browser IDs"};ownerStatsAt=Date.now();return ownerStatsCache;
        }finally{ownerStatsInFlight=null;}
      })();
      return json(await ownerStatsInFlight);
    }catch(e){return json({ok:false,error:String(e.message||e)},502);}
  }
  if(url.pathname==="/api/health"){
    // Private monitor/owner report only, including cached aggregates. Never serve a visitor.
    if(!isOwner&&!monitorAuth)return json({ok:false,error:"Owner or scoped monitor sign-in required."},403);
    if(healthCache&&Date.now()-healthCacheAt<60000)return json({...healthCache,cached:true});
    const tapeHealth=await readPaperTapeHealth(env);
    let database=false,database_error=null,tracking=null,database_usage=null,latestRun=null,tracking_schema_ready=false;
    try{
      if(!env.DB)throw new Error("D1 database binding DB is unavailable.");
      await env.DB.prepare("SELECT 1 AS ok").first();database=true;
      const schema=await hasTrackingSchema(env);tracking_schema_ready=schema;
      if(schema){
        const [sourceResult,run,usage]=await Promise.all([
          env.DB.prepare("SELECT source,last_success_at,last_failure_at,consecutive_failures,last_error,last_latency_ms,last_status,updated_at FROM source_health ORDER BY source").all(),
          env.DB.prepare("SELECT run_id,started_at,completed_at,status,ticker,attempt_count,error FROM tracking_runs ORDER BY completed_at DESC LIMIT 1").first(),
          env.DB.prepare("SELECT snapshot_at,trade_calls,market_observations,market_candles,session_forecasts,signal_lifecycle,tracking_runs,source_health,site_visitors,total_rows FROM database_usage_snapshots ORDER BY snapshot_at DESC LIMIT 1").first()
        ]);
        latestRun=run||null;
        tracking=buildTrackingHealth(sourceResult.results||[],latestRun,Date.now());
        const tables=usage?{trade_calls:Number(usage.trade_calls||0),market_observations:Number(usage.market_observations||0),market_candles:Number(usage.market_candles||0),session_forecasts:Number(usage.session_forecasts||0),signal_lifecycle:Number(usage.signal_lifecycle||0),tracking_runs:Number(usage.tracking_runs||0),source_health:Number(usage.source_health||0),site_visitors:Number(usage.site_visitors||0)}:{};
        database_usage={snapshot_at:usage?.snapshot_at||null,tables,total_rows:Number(usage?.total_rows||0),storage_bytes:null,quota_usage:"Row counts are sampled daily. Exact D1 storage and daily read/write quota consumption are Cloudflare account metrics, not exposed by D1 SQL."};
      }else database_error="Tracking-health schema migration is pending; core paper tracking remains available.";
    }catch(e){database_error=String(e.message||e);database=false;}
    const admissions=await admissionCall(env,"/availability");
    healthCache={ok:true,visitor_admission_available:admissions.data.ok===true,system_status:database&&tracking?.status==="HEALTHY"?"HEALTHY":"DEGRADED",service:"btc-kalshi-auto-analysis-bot",time:new Date().toISOString(),mode:"TRACKING_ONLY",database,tracking_schema_ready,database_error,tracking,database_usage,latest_run:latestRun};
    healthCache.paper_tape=tapeHealth;
    if(tapeHealth.status!=="HEALTHY")healthCache.system_status="DEGRADED";
    healthCacheAt=Date.now();
    return json(healthCache);
  }
  if(url.pathname==="/api/performance"){
    const report=await dashboardReports.read(env,"performance");
    // Never synthesize wins or losses from candles when official settlement
    // history is unavailable; an older genuine report may be shown as stale.
    return json(report,report.ok?200:502);
  }
  if(url.pathname==="/api/backtest"){
    const report=await dashboardReports.read(env,"backtest");
    if(report.ok)return json(report);
    try{return json(await exchangeOnlyBacktest(report.error));}
    catch(e){return json({ok:false,error:String(e.message||e),history_warning:report.error},502);}
  }
  if(url.pathname==="/api/market-result"){
    const ticker=url.searchParams.get("ticker")||"";
    if(!/^KXBTC15M-[A-Z0-9-]+$/i.test(ticker))return json({ok:false,error:"Invalid BTC 15-minute market ticker."},400);
    try{const data=await getJson(BASE+"/markets/"+encodeURIComponent(ticker));const m=data.market||{};
      if(m.ticker!==ticker)return json({ok:false,error:"Settlement ticker mismatch."},502);
      const result=finalResult(m,ticker);
      return json({ok:true,ticker,status:m.status||null,result,settlement_value_dollars:result?m.settlement_value_dollars??null:null,settlement_ts:result?m.settlement_ts||m.settled_time||null:null});}
    catch(e){return json({ok:false,ticker,error:String(e.message||e)},502);}
  }
  if(url.pathname==="/api/snapshot"||url.pathname==="/api/signal"){
    try{
      const core=await getCachedSnapshot(ctx);
      const noExit={ok:false,reason:"Exit history temporarily unavailable; wait for a verified quote.",positions:[],advisory_only:true,automatic_exit:false};
      // Optional history is bounded; owner reference has its own independent path.
      // Don't do D1 advisory reads on stale/unavailable data.
      const advisory=core.snapshot_status==="LIVE"?within(Promise.resolve().then(()=>readExitAdvisor(env,core)),650,noExit,ctx):Promise.resolve(noExit);
      const exit_advisor=await advisory;
      // The optional read delay can cross expiry or freshness limits. Never
      // label a now-expired core as executable (next poll retries normally).
      const live=core.snapshot_status==="LIVE"&&coherentSnapshot(core,Date.now());
      const freshCore=live||core.snapshot_status!=="LIVE"?core:staleSnapshot(core,Date.now());
      const d={...freshCore,candles:publicPatternCandles(freshCore.candles),exit_advisor:live?exit_advisor:noExit,...(!exit_advisor.ok?{database_status:"DEGRADED",database_warning:noExit.reason}:{})};
      // Owner-only descriptive model; reads the already-verified core snapshot.
      // Never pass it to analyzeMarket, entry eligibility, tracking or paper tape.
      const ownerExperiment=isOwner&&!monitorAuth&&request.method==="GET"&&url.pathname==="/api/snapshot";
      const experimental=ownerExperiment?{experimental_price_forecast:ownerExperimentalPriceForecast(freshCore,Date.now())}:{};
      const volatility=ownerExperiment&&env.OWNER_VOLATILITY_RESEARCH_ENABLED!=="false"?{experimental_volatility_research:ownerVolatilityResearch(freshCore,Date.now())}:{};
      const late=ownerExperiment&&env.OWNER_LATE_PREVIEW_ENABLED!=="false"?{experimental_late_preview:ownerLatePreview(freshCore,Date.now())}:{};
      const indicatorView=ownerExperiment?{owner_indicator_states:ownerIndicatorView(freshCore,Date.now())}:{};
      const patternScanner=ownerExperiment?{owner_pattern_scanner:ownerPatternScanner(freshCore,Date.now())}:{};
      return await refreshApprovedCookie(json({...d,...experimental,...volatility,...late,...indicatorView,...patternScanner,release_version:releaseVersion(env),request_received_ms,server_time_ms:Date.now()}));
    }catch(e){return json({ok:false,error:String(e.message||e),timestamp:new Date().toISOString(),release_version:releaseVersion(env),request_received_ms,server_time_ms:Date.now()},502);}
  }
  if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
  const asset=await env.ASSETS.fetch(request);
  const headers=new Headers(asset.headers);headers.set("Cache-Control","private, no-store");headers.set("Vary","Cookie");
  const version=releaseVersion(env),ownerChart=isOwner&&(env.KALSHI_CF_BRTI_ENABLED==="true"||env.KALSHI_PUBLIC_REFERENCE_ENABLED==="true");
  if(request.method==="GET"&&asset.status===200&&headers.get("Content-Type")?.includes("text/html")&&(isOwner||approvedVisitor||version||ownerChart)){
    // Stamp the version that served the HTML, not the first market snapshot.
    // Existing visitor revocation remains active; only authenticated HTML is reached.
    const meta=(version?'<meta name="btc-release-version" content="'+version+'">':"")+(ownerChart?'<meta name="btc-owner-chart-reference" content="enabled">':"");
    let page=(await asset.text()).replace(/<head([^>]*)>/i,(_m,attrs)=>"<head"+attrs+">"+meta+(approvedVisitor?revokeRedirectScript:""));
    // The static asset defaults hidden; only an authenticated owner receives the visible shortcut.
    if(isOwner)page=page.replace('id="ownerAdminLink" hidden','id="ownerAdminLink"');
    headers.delete("Content-Length");headers.delete("ETag");
    return await refreshApprovedCookie(new Response(page,{status:asset.status,headers}));
  }
  return new Response(asset.body,{status:asset.status,headers});
},async scheduled(controller,env,ctx){ctx.waitUntil((async()=>{
 const startedAt=new Date().toISOString(),runId="cron-"+crypto.randomUUID();
 try{
  const d=await snapshot(),scheduledAt=controller?.scheduledTime??Date.now();
  // Start independent capture immediately, before D1 mutations or quota errors.
  const pending=new Map(),lookup=ticker=>{
   if(!pending.has(ticker))pending.set(ticker,getJson(BASE+"/markets/"+encodeURIComponent(ticker)));
   return pending.get(ticker);
  };
  const tapeTask=collectPaperTape(env,d,lookup,Date.now(),scheduledAt,evaluateSnapshotPatternCheckpoint,env.COINBASE_FLOW_TRIAL_ENABLED==="true").then(result=>{if(!result.ok)console.error("independent paper tape:",result.error);});
  ctx.waitUntil(tapeTask);
  await runTrackingCycle(env,d,{lookup,runId,startedAt,scheduledAt});
  // Complete the core paper/settlement/health ledger before maintenance or
  // report generation. Only scheduled invocations may compute large reports.
  if(env.DB&&isMaintenanceSlot(scheduledAt)&&await hasTrackingSchema(env))await refreshDatabaseUsageSnapshot(env,scheduledAt);
  if(env.DB&&isReportRefreshSlot(scheduledAt)){
   try{await refreshDashboardReport(env,"performance",()=>performance(env));}catch(e){console.error("scheduled performance report unavailable",String(e.message||e));}
  }
  if(env.DB&&isBacktestRefreshSlot(scheduledAt)){
   try{await refreshDashboardReport(env,"backtest",()=>persistentBacktest(env,d));}catch(e){console.error("scheduled backtest report unavailable",String(e.message||e));}
  }
 }
 catch(e){
  console.error("scheduled tracking failed",String(e));
  try{await retryTracking(()=>recordTrackingRun(env,null,{runId,startedAt,trackingErrors:[String(e.message||e)],settlement:{ok:false,error:"Snapshot collection failed"},attempts:1}));}
  catch(recordError){console.error("failed to record scheduled failure",String(recordError));}
 }
})());}};
