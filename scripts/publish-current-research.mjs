// Scheduled independent paper research. Only direct, permitted public endpoints;
// never proxy, change region, or substitute a different market when denied.
import {createHmac} from "node:crypto";
import {evaluateLiveResearch} from "../src/live-research.js";
import {validResearchCandidate} from "../src/published-research.js";
const base="https://external-api.kalshi.com/trade-api/v2";
const dashboard="https://autumn-dawn-7169.psmth16.workers.dev";
const credential=process.env.CLOUDFLARE_API_TOKEN;
if(!credential)throw Error("Research publisher credential not configured.");
const secret=createHmac("sha256",credential).update("btc-dashboard-research-writer-v1").digest("hex");
async function publicJson(url,label){
 const r=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(15_000)});
 if(!r.ok)throw Error(label+" HTTP "+r.status);
 return r.json();
}
async function publish(){
 const list=await publicJson(base+"/markets?series_ticker=KXBTC15M&status=open&limit=100","Kalshi active markets");
 const now=Date.now(),market=(list.markets||[]).filter(m=>["active","open"].includes(String(m.status).toLowerCase())&&Date.parse(m.open_time)<=now&&Date.parse(m.close_time)>now&&Date.parse(m.close_time)-Date.parse(m.open_time)===900000).sort((a,b)=>Date.parse(a.close_time)-Date.parse(b.close_time))[0];
 if(!market){console.log("No current market; skipped.");return;}
 const close=Date.parse(market.close_time)/1000,d=close-720;
 if(now<d*1000){console.log("Scheduled runner arrived before completed decision; skipped.");return;}
 const k=new URL("https://data-api.binance.vision/api/v3/klines");
 for(const [name,value] of Object.entries({symbol:"BTCUSDT",interval:"1m",startTime:(d-360*60)*1000,endTime:d*1000-1,limit:360}))k.searchParams.set(name,value);
 const q=new URL(base+"/series/KXBTC15M/markets/"+encodeURIComponent(market.ticker)+"/candlesticks");
 for(const [name,value] of Object.entries({start_ts:d-60,end_ts:d,period_interval:1}))q.searchParams.set(name,value);
 const [raw,quotes]=await Promise.all([publicJson(k,"Global Binance"),publicJson(q,"Kalshi quotes")]);
 const candles=Array.isArray(raw)?raw.map(x=>({time:+x[0],open:+x[1],high:+x[2],low:+x[3],close:+x[4],volume:+x[5]})):[];
 const evaluatedAt=Date.now();
 const candidate=evaluateLiveResearch({market,candles,quoteCandles:quotes?.candlesticks||[],now:evaluatedAt});
 if(!["SHADOW_ENTRY","SHADOW_WAIT","SHADOW_CONFLICT"].includes(candidate.status)){console.log("Exact decision inputs unavailable or contract expired; skipped.");return;}
 const payload={model:"UP_AND_DOWN_SHADOW_12M",ticker:market.ticker,decision_ts:d,close_ts:close,sent_at:Math.floor(Date.now()/1000),down_probability:candidate.down.probability_estimate,down_eligible:candidate.down.eligible,up_eligible:candidate.up.eligible};
 if(!validResearchCandidate(payload,Math.floor(Date.now()/1000))){console.log("Candidate expired or incomplete; skipped.");return;}
 const rawBody=JSON.stringify(payload),signature="sha256="+createHmac("sha256",secret).update(rawBody).digest("hex");
 const result=await fetch(dashboard+"/api/research/publish",{method:"POST",headers:{"Content-Type":"application/json","X-Research-Signature":signature},body:rawBody,signal:AbortSignal.timeout(25_000)});
 if(!result.ok){console.log("Publisher endpoint HTTP "+result.status+"; no candidate confirmed.");process.exitCode=1;return;}
 console.log("Current-window paper candidate accepted; no live order.");
}
try{await publish();}
catch(error){
 const safe=String(error?.message||"").match(/^(?:Global Binance|Kalshi active markets|Kalshi quotes) HTTP \d{3}$/);
 console.error(safe?safe[0]:"Independent research input or publishing request unavailable.");
 process.exitCode=1;
}
