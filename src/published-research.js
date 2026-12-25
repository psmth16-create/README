// Independent shadow publisher. No execution or primary strategy access.
const MODEL="UP_AND_DOWN_SHADOW_12M",textEncoder=new TextEncoder();
const allowedKeys=["model","ticker","decision_ts","close_ts","sent_at","down_probability","down_eligible","up_eligible"].sort();
export function validResearchCandidate(p,now,requireFreshSignature=true){
 if(!p||typeof p!=="object"||Array.isArray(p)||Object.keys(p).sort().join(",")!==allowedKeys.join(","))return false;
 return p.model===MODEL&&typeof p.ticker==="string"&&/^KXBTC15M-[A-Z0-9-]{1,64}$/.test(p.ticker)
  &&Number.isInteger(p.decision_ts)&&Number.isInteger(p.close_ts)&&p.close_ts-p.decision_ts===720&&p.close_ts%900===0
  &&Number.isInteger(p.sent_at)&&p.sent_at>=p.decision_ts&&p.sent_at<p.close_ts&&p.sent_at<=now+5&&p.decision_ts<=now&&now<p.close_ts
  &&(!requireFreshSignature||Math.abs(now-p.sent_at)<=120)
  &&typeof p.down_probability==="number"&&Number.isFinite(p.down_probability)&&p.down_probability>=0&&p.down_probability<=1
  &&typeof p.down_eligible==="boolean"&&typeof p.up_eligible==="boolean"&&(!p.down_eligible||p.down_probability>=.65);
}
export async function verifyResearchSignature(raw,signature,secret){
 if(typeof secret!=="string"||!secret||typeof signature!=="string"||!/^sha256=[a-f0-9]{64}$/.test(signature))return false;
 const key=await crypto.subtle.importKey("raw",textEncoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const mac=Uint8Array.from(signature.slice(7).match(/../g),x=>parseInt(x,16));
 return crypto.subtle.verify("HMAC",key,mac,textEncoder.encode(raw));
}
function marketTiming(m){
 const close=Date.parse(m?.close_time||m?.expiration_time)/1000,open=Date.parse(m?.open_time)/1000;
 if(typeof m?.ticker!=="string"||!/^KXBTC15M-[A-Z0-9-]{1,64}$/.test(m.ticker)||!Number.isInteger(close)||close-open!==900||close%900!==0)return null;
 return {ticker:m.ticker,close_ts:close,decision_ts:close-720};
}
export function candidateMatchesMarket(p,m,now){
 const t=marketTiming(m);
 return Boolean(t&&["open","active"].includes(String(m.status).toLowerCase())&&t.ticker===p.ticker&&t.decision_ts===p.decision_ts&&t.close_ts===p.close_ts&&now>=t.decision_ts&&now<t.close_ts);
}
function status(s,reason,extra={}){return {status:s,mode:"SHADOW_ONLY",eligible:false,direction:"WAIT",reason,...extra}}
function present(p){
 const meta={ticker:p.ticker,decision_ts:p.decision_ts,model:MODEL,historical_quote_only:true,published_at:new Date(p.sent_at*1000).toISOString(),source:"Independent public-data research publisher",
  down:{eligible:p.down_eligible,probability_estimate:p.down_probability},up:{eligible:p.up_eligible}};
 if(p.down_eligible&&p.up_eligible)return status("SHADOW_CONFLICT","Independent paper models disagreed; no live entry authorized.",meta);
 if(p.down_eligible)return status("SHADOW_ENTRY","Frozen DOWN paper research qualified at the completed 12-minute decision; not a live BUY.",{...meta,model:"DOWN_LOGISTIC_12M_20261225_V1",direction:"DOWN",eligible:true,probability_estimate:p.down_probability});
 if(p.up_eligible)return status("SHADOW_ENTRY","Exploratory UP paper research qualified at the completed 12-minute decision; not a live BUY.",{...meta,model:"UP_FORECAST_MARKET_AGREE_12M_V1",direction:"UP",eligible:true});
 return status("SHADOW_WAIT","Independent paper research did not qualify UP or DOWN at the completed 12-minute decision.",meta);
}
export function createPublishedResearchStore({now=Date.now}={}){
 let cache=null,inFlight=null;
 return {
  async write(env,p,market){
   const t=Math.floor(now()/1000);
   if(!env?.DB||!validResearchCandidate(p,t)||!candidateMatchesMarket(p,market,t))return false;
   // Single slot, first signed candidate for the exact decision is immutable.
   await env.DB.prepare("INSERT INTO published_research(slot,ticker,decision_ts,close_ts,payload_json) VALUES(1,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET ticker=excluded.ticker,decision_ts=excluded.decision_ts,close_ts=excluded.close_ts,payload_json=excluded.payload_json WHERE excluded.decision_ts>published_research.decision_ts").bind(p.ticker,p.decision_ts,p.close_ts,JSON.stringify(p)).run();
   cache=null;return true;
  },
  async read(env,m){
   const timing=marketTiming(m),at=Math.floor(now()/1000);
   if(!timing)return status("UNAVAILABLE","Verified active 15-minute contract required.");
   if(at<timing.decision_ts)return status("WAIT_FOR_WINDOW","Paper research runs at 12 minutes remaining.",timing);
   if(at>=timing.close_ts)return status("EXPIRED","Research decision window closed.",timing);
   if(cache?.ticker===timing.ticker&&cache.until>at)return cache.result;
   if(inFlight?.ticker===timing.ticker)return inFlight.promise;
   const pending=(async()=>{
    let result;
    try{
     if(!env?.DB)throw Error("Unavailable");
     const row=await env.DB.prepare("SELECT payload_json FROM published_research WHERE slot=1 AND ticker=? AND decision_ts=? AND close_ts=?").bind(timing.ticker,timing.decision_ts,timing.close_ts).first();
     const p=row?JSON.parse(row.payload_json):null,checkAt=Math.floor(now()/1000);
     if(checkAt>=timing.close_ts)result=status("EXPIRED","Research decision window closed.",timing);
     else if(p&&validResearchCandidate(p,checkAt,false)&&p.ticker===timing.ticker&&p.decision_ts===timing.decision_ts)result=present(p);
     else result=status("COLLECTING","Waiting for an independently published exact-window paper candidate; scheduled runner may be delayed.",timing);
    }catch{result=status("COLLECTING","Independent research storage unavailable; no decision invented.",{...timing,source_error:"Research storage unavailable"});}
    cache={ticker:timing.ticker,until:Math.min(at+30,timing.close_ts),result};return result;
   })();
   inFlight={ticker:timing.ticker,promise:pending};
   try{return await pending;}finally{if(inFlight?.promise===pending)inFlight=null;}
  }
 };
}
export async function boundedResearchBody(request,maxBytes=2048){
 const declared=Number(request.headers.get("Content-Length")||0);if(declared>maxBytes)return null;
 if(!request.body)return null;
 const reader=request.body.getReader();let n=0,parts=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>maxBytes){await reader.cancel();return null;}parts.push(value);}}
 catch{return null;}
 const bytes=new Uint8Array(n);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 try{return new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{return null;}
}
