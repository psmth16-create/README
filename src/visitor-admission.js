// Visitor admissions live in a SQLite-backed Durable Object, independent of D1.
// The Worker alone invokes this binding; public clients never contact it directly.
const enc=new TextEncoder();
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const randomHex=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
export const visitorTicket=()=>randomHex(32);
const isHex=(value,length)=>typeof value==="string"&&new RegExp("^[0-9a-f]{"+length+"}$").test(value);
async function hash(value){return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value))));}
export const digestVisitorTicket=ticket=>isHex(ticket,64)?hash(ticket):Promise.resolve("");
export const PENDING_MS=15*60*1000, APPROVED_MS=12*60*60*1000;
const ITERATIONS=100000, RATE_MS=10*60*1000, MAX_RECORDS=64, MAX_APPROVED=10;
const initial=()=>({enabled:false,password:null,records:[],attempts:{},totalAttempts:0,attemptWindow:0});
const response=(payload,status=200)=>new Response(JSON.stringify(payload),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const equal=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
const validPassword=p=>typeof p==="string"&&p.length>=12&&p.length<=128;
export const visitorPasswordIsValid=validPassword;
// Pepper keeps the stored verifier unusable with access to only the DO database.
// Cloudflare WebCrypto limits PBKDF2 to 100k iterations. Store the version and
// work factor explicitly and require a separate, long visitor password.
async function derive(password,salt,secret){
 if(!secret||!validPassword(password)||!isHex(salt,32))throw Error("Admission password unavailable.");
 let key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const peppered=await crypto.subtle.sign("HMAC",key,enc.encode("bucko-visitor-password-v1:"+password));
 key=await crypto.subtle.importKey("raw",peppered,"PBKDF2",false,["deriveBits"]);
 const saltBytes=new Uint8Array(salt.match(/../g).map(v=>parseInt(v,16)));
 return hex(new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:saltBytes,iterations:ITERATIONS},key,256)));
}
function expire(state,now){
 state.records=state.records.filter(r=>r.expiresAt>now);
 for(const k of Object.keys(state.attempts))if(state.attempts[k].until<=now)delete state.attempts[k];
 if(state.attemptWindow<=now){state.attemptWindow=now+RATE_MS;state.totalAttempts=0;}
}
function publicRecord(r){return {id:r.id,label:r.label,status:r.status,requestedAt:r.requestedAt,expiresAt:r.expiresAt};}
export class VisitorAdmissions{
 constructor(state,env){this.state=state;this.env=env;}
 async fetch(request){
  const path=new URL(request.url).pathname;
  const now=Date.now(),storage=this.state.storage;
  try{
   if(path==="/state"&&request.method==="GET"){
    const s=await storage.get("admissions")||initial();
    return response({ok:true,enabled:s.enabled,configured:!!s.password,records:s.records.filter(r=>r.expiresAt>now).map(publicRecord)});
   }
   if(request.method!=="POST")return response({ok:false,error:"Not found."},404);
   // Internal JSON comes only from Worker code, not the public request stream.
   const body=await request.json();
   if(path==="/status"){
    if(!isHex(body.ticketHash,64))return response({ok:true,status:"ended"});
    const s=await storage.get("admissions")||initial();
    const r=s.enabled&&s.records.find(row=>equal(row.ticketHash,body.ticketHash)&&row.expiresAt>now);
    return response({ok:true,status:r?r.status:"ended"});
   }
   if(path==="/configure"){
    if(!validPassword(body.password))return response({ok:false,error:"Visitor password must be 12–128 characters."},400);
    const salt=randomHex(16),verifier=await derive(body.password,salt,this.env.AUTH_SECRET);
    return await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();
     s.enabled=false;s.password={version:1,iterations:ITERATIONS,salt,verifier};s.records=[];s.attempts={};s.totalAttempts=0;s.attemptWindow=0;
     await tx.put("admissions",s);
     return response({ok:true,message:"Visitor password saved. All prior admissions ended. Enable requests when ready."});
    });
   }
   if(path==="/request"){
    if(!validPassword(body.password)||!isHex(body.clientKey,64)||!isHex(body.ticketHash,64))return response({ok:false,error:"Unable to request access."},403);
    const work=await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();expire(s,now);
     if(!s.enabled||!s.password)return {error:"Visitor requests are closed.",status:403};
     const attempt=s.attempts[body.clientKey]||{count:0,until:now+RATE_MS};
     if(attempt.count>=5||s.totalAttempts>=30)return {error:"Too many access attempts. Try again in 10 minutes.",status:429};
     attempt.count++;s.attempts[body.clientKey]=attempt;s.totalAttempts++;
     await tx.put("admissions",s);
     return {password:s.password};
    });
    if(work.error)return response({ok:false,error:work.error},work.status);
    const saved=work.password;
    if(saved.version!==1||saved.iterations!==ITERATIONS||!equal(saved.verifier,await derive(body.password,saved.salt,this.env.AUTH_SECRET)))return response({ok:false,error:"Incorrect visitor password."},403);
    return await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();expire(s,now);
     // Recheck after async KDF: concurrent owner rotation/disable must win.
     if(!s.enabled||!s.password||!equal(s.password.verifier,saved.verifier))return response({ok:false,error:"Visitor requests changed. Try again."},403);
     if(s.records.length>=MAX_RECORDS)return response({ok:false,error:"Visitor request list is full. Contact the owner."},429);
     const r={id:randomHex(16),ticketHash:body.ticketHash,label:String(body.label||"Unnamed device").trim().slice(0,48)||"Unnamed device",status:"pending",requestedAt:now,expiresAt:now+PENDING_MS};
     s.records.push(r);await tx.put("admissions",s);
     return response({ok:true,status:"pending"});
    });
   }
   if(path==="/action"){
    if(!["enable","disable","revoke-all","approve","deny","revoke"].includes(body.action))return response({ok:false,error:"Unknown action."},400);
    return await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();expire(s,now);
     if(body.action==="enable"){
      if(!s.password)return response({ok:false,error:"Set a visitor password first."},400);
      s.enabled=true;
     }else if(body.action==="disable"){s.enabled=false;s.records=[];}
     else if(body.action==="revoke-all"){s.records=[];}
     else{
      if(!isHex(body.id,32))return response({ok:false,error:"Invalid request."},400);
      const i=s.records.findIndex(r=>r.id===body.id);
      if(i<0)return response({ok:false,error:"Request expired or already ended."},404);
      const r=s.records[i];
      if(body.action==="approve"){
       if(!s.enabled||r.status!=="pending")return response({ok:false,error:"This request cannot be approved."},409);
       if(s.records.filter(row=>row.status==="approved").length>=MAX_APPROVED)return response({ok:false,error:"Maximum of 10 approved devices reached."},409);
       r.status="approved";r.expiresAt=now+APPROVED_MS;
      }else{
       if((body.action==="deny"&&r.status!=="pending")||(body.action==="revoke"&&r.status!=="approved"))return response({ok:false,error:"Request status changed."},409);
       s.records.splice(i,1);
      }
     }
     await tx.put("admissions",s);return response({ok:true});
    });
   }
   if(path==="/heartbeat"){
    if(!isHex(body.ticketHash,64))return response({ok:false,error:"Visitor access ended."},401);
    return await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();
     const r=s.enabled&&s.records.find(row=>equal(row.ticketHash,body.ticketHash)&&row.expiresAt>now&&row.status==="approved");
     if(!r)return response({ok:false,error:"Visitor access ended."},401);
     if(r.heartbeatAt&&now-r.heartbeatAt<45000)return response({ok:true,skip:true});
     r.heartbeatAt=now;await tx.put("admissions",s);return response({ok:true,skip:false});
    });
   }
   if(path==="/end"){
    if(!isHex(body.ticketHash,64))return response({ok:true});
    return await storage.transaction(async tx=>{
     const s=await tx.get("admissions")||initial();
     s.records=s.records.filter(r=>!equal(r.ticketHash,body.ticketHash));
     await tx.put("admissions",s);return response({ok:true});
    });
   }
   return response({ok:false,error:"Not found."},404);
  }catch{ return response({ok:false,error:"Visitor admission unavailable. Owner access is unchanged."},503); }
 }
}
export async function admissionCall(env,path,body){
 try{
  if(!env.VISITOR_ADMISSIONS||!env.AUTH_SECRET)throw Error("Unavailable");
  const id=env.VISITOR_ADMISSIONS.idFromName("bucko-visitor-admissions-v1");
  const r=await env.VISITOR_ADMISSIONS.get(id).fetch("https://admission.internal"+path,body===undefined?{method:"GET"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await r.json();
  if(!data||typeof data!=="object"||typeof data.ok!=="boolean")throw Error("Invalid response");
  return {status:r.status,data};
 }catch{return {status:503,data:{ok:false,error:"Visitor admission unavailable. Owner access is unchanged."}};}
}
export async function visitorStatus(env,ticket){
 const ticketHash=await digestVisitorTicket(ticket);
 if(!ticketHash)return "ended";
 const result=await admissionCall(env,"/status",{ticketHash});
 return result.data.ok&&["pending","approved"].includes(result.data.status)?result.data.status:"ended";
}
export async function visitorClientKey(request,secret){
 // Store no IP addresses; the secret pepper prevents an offline IP lookup.
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const ip=(request.headers.get("CF-Connecting-IP")||"unknown").slice(0,100);
 return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode("visitor-client-v1:"+ip))));
}
export function stableVisitorId(ticketHash){
 if(!isHex(ticketHash,64))return null;
 return ticketHash.slice(0,8)+"-"+ticketHash.slice(8,12)+"-4"+ticketHash.slice(13,16)+"-8"+ticketHash.slice(17,20)+"-"+ticketHash.slice(20,32);
}
export function sameOriginPost(request){
 return request.method==="POST"&&request.headers.get("Origin")===new URL(request.url).origin&&request.headers.get("Sec-Fetch-Site")!=="cross-site";
}
export async function boundedForm(request,max=4096){
 if(!sameOriginPost(request))throw Error("Cross-origin request rejected.");
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("Content-Type")||""))throw Error("Invalid form type.");
 const length=Number(request.headers.get("Content-Length")||0);
 if(!Number.isFinite(length)||length>max)throw Error("Form too large.");
 const reader=request.body?.getReader();
 if(!reader)throw Error("Missing form.");
 const chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>max){await reader.cancel();throw Error("Form too large.");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 return new URLSearchParams(new TextDecoder().decode(bytes));
}
const safeVisitorRoutes=new Set(["/api/snapshot","/api/signal","/api/performance","/api/backtest","/api/market-result"]);
export function visitorAllowed(request){
 const {pathname}=new URL(request.url),method=request.method;
 if(safeVisitorRoutes.has(pathname))return method==="GET";
 if(pathname==="/api/visitors/heartbeat")return sameOriginPost(request);
 if(method!=="GET"&&method!=="HEAD")return false;
 return pathname==="/"||pathname==="/index.html"||pathname==="/rain-glass.webm"||/^\/vendor\/[a-zA-Z0-9._/-]+$/.test(pathname);
}

const pageStyle="*{box-sizing:border-box}body{background:#10151d;color:#f4f7fb;min-height:100vh;margin:0;display:grid;place-items:center;padding:22px;font:15px/1.5 system-ui}main{max-width:440px;width:100%;padding:25px;border:1px solid #34445c;border-radius:18px;background:#172235}h1{font-size:25px}p,label{color:#b7c5d6}label{display:block;margin:12px 0 4px}input,button{width:100%;padding:13px;border-radius:9px;border:1px solid #42536b;background:#080f1b;color:#f4f7fb;font:inherit}button{margin-top:14px;background:#83b6ff;color:#071728;font-weight:800;cursor:pointer}a{color:#b2d1ff}.notice{min-height:24px;color:#f4c680}";
function htmlPage(title,body,status=200,headers={}){
 return new Response("<!doctype html><html lang=\"en\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>"+title+"</title><style>"+pageStyle+"</style><main>"+body+"</main></html>",{status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"same-origin",...headers}});
}
const escapeHtml=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function accessLogin(owner=false,message="",status=200){
 const body=owner?
 '<h1>Owner access</h1><p>Enter the separate owner password. This login controls the website and is never given to visitors.</p><form method="post" action="/auth/admin"><label for="password">Owner password</label><input id="password" name="password" type="password" required maxlength="256" autocomplete="current-password" autofocus><button>Owner sign in</button></form><p><a href="/login">Visitor access</a></p>':
 '<h1>Private dashboard</h1><p>Visitors must know the visitor password and wait for the owner to approve this device. Requests are closed unless the owner enables them.</p><form method="post" action="/auth/login"><label for="label">Device nickname (optional)</label><input id="label" name="label" maxlength="48" placeholder="My laptop"><label for="password">Visitor password</label><input id="password" name="password" type="password" required maxlength="128" autocomplete="current-password"><button>Request entry</button></form><p><a href="/admin">Owner sign in with owner password</a></p>';
 return htmlPage(owner?"Owner access":"Private dashboard",body+'<p class="notice" role="status">'+escapeHtml(message)+'</p>',status);
}
export function waitingPage(){
 return htmlPage("Waiting for approval",'<h1>Waiting for owner approval</h1><p>This device has not been granted access. Keep this page open or refresh in a moment. Pending requests expire after 15 minutes.</p><p><a href="/">Check approval</a></p><p><a href="/auth/logout">Cancel my request</a></p><script>setTimeout(()=>{if(document.visibilityState==="visible")location.replace("/")},5000)</script>');
}
export function logoutPage(){
 return htmlPage("Sign out",'<h1>Sign out?</h1><form method="post" action="/auth/logout"><button>Sign out</button></form><p><a href="/">Return to dashboard</a></p>');
}
// Injected into the visitor HTML only, not the owner dashboard. Any later
// successful data request is independently checked by the Durable Object.
// A revoked device sees the sign-in screen on its next rejected poll.
export const revokeRedirectScript='<script>(function(){const original=window.fetch.bind(window);window.fetch=async function(...args){const r=await original(...args);if(r.status===401)location.replace("/login");return r;};})();</script>';
export const ownerAdmissionPanel='<section class="panel" aria-labelledby="admissions"><div class="toolbar"><h2 id="admissions" style="flex:1;margin:0">Visitor admission</h2><button id="admissionRefresh" type="button">Refresh requests</button></div><p id="admissionStatus" class="status muted" aria-live="polite">Loading access controls…</p><p class="foot">Visitors must request entry with a separate password. Approve devices individually; revoke any approval to block their next request. Approved devices expire after 12 hours; pending requests after 15 minutes. Maximum 10 approved devices. Owner access remains separate.</p><form id="admissionConfig"><label>Current owner password <input name="ownerPassword" type="password" maxlength="256" required autocomplete="current-password" style="display:block;margin:6px 0 12px;max-width:100%;width:300px;padding:8px;border-radius:7px"></label><label>New visitor password (12+ characters, different from owner password) <input name="visitorPassword" type="password" minlength="12" maxlength="128" required autocomplete="new-password" style="display:block;margin:6px 0 12px;max-width:100%;width:300px;padding:8px;border-radius:7px"></label><button type="submit">Save visitor password and revoke all</button></form><p class="foot">Changing the visitor password closes admission and revokes all visitor devices. Enable requests separately when ready.</p><div class="toolbar"><button id="admissionEnable" disabled type="button">Enable requests</button><button id="admissionDisable" disabled type="button">Close requests & revoke all</button><button id="admissionRevokeAll" disabled type="button">Revoke all devices</button></div><h3>Device requests and approvals</h3><div id="admissionDevices" aria-live="polite"></div></section>';
export const ownerAdmissionScript="\n(function(){\n const $=id=>document.getElementById(id);\n const status=$(\"admissionStatus\"),devices=$(\"admissionDevices\"),enable=$(\"admissionEnable\"),disable=$(\"admissionDisable\"),revokeAll=$(\"admissionRevokeAll\"),form=$(\"admissionConfig\");\n let busy=false;\n const format=t=>new Date(t).toLocaleString();\n function setDisabled(){enable.disabled=true;disable.disabled=true;revokeAll.disabled=true;}\n function show(d){\n   status.textContent=d.enabled?\"Visitor requests OPEN — each device still requires your approval.\":\"Visitor requests CLOSED — owner only.\";\n   enable.disabled=!d.configured||d.enabled;disable.disabled=!d.enabled;revokeAll.disabled=!d.records.length;\n   devices.replaceChildren();\n   if(!d.records.length){const p=document.createElement(\"p\");p.textContent=\"No active or pending visitor devices.\";devices.append(p);}\n   for(const item of d.records){\n     const row=document.createElement(\"div\");row.className=\"metric\";row.style.margin=\"10px 0\";\n     const title=document.createElement(\"strong\");title.textContent=item.label+\" · \"+item.status.toUpperCase();\n     title.style.fontSize=\"17px\";row.append(title);\n     const dates=document.createElement(\"p\");dates.className=\"foot\";dates.textContent=\"Requested \"+format(item.requestedAt)+\" · expires \"+format(item.expiresAt);row.append(dates);\n     for(const act of item.status===\"pending\"?[\"approve\",\"deny\"]:[\"revoke\"]){const button=document.createElement(\"button\");button.type=\"button\";button.textContent=act===\"revoke\"?\"Revoke access\":act===\"approve\"?\"Approve device\":\"Deny request\";button.style.marginRight=\"8px\";button.addEventListener(\"click\",()=>change({action:act,id:item.id}));row.append(button);}\n     devices.append(row);\n   }\n }\n async function getState(){\n   if(busy)return;busy=true;try{const r=await fetch(\"/api/admission/owner\",{cache:\"no-store\",credentials:\"same-origin\"}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||\"Access controls unavailable.\");show(d);}catch(e){setDisabled();devices.replaceChildren();status.textContent=e.message;}finally{busy=false;}\n }\n async function change(fields){\n   if(busy)return;busy=true;setDisabled();\n   try{const r=await fetch(\"/api/admission/owner\",{method:\"POST\",body:new URLSearchParams(fields),credentials:\"same-origin\"}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||\"Change declined.\");status.textContent=d.message||\"Access updated.\";}\n   catch(e){status.textContent=e.message;busy=false;return;}\n   busy=false;await getState();\n }\n form.addEventListener(\"submit\",e=>{e.preventDefault();if(!confirm(\"Save the separate visitor password, disable new requests and revoke all current visitor devices?\"))return;const data=new FormData(form),fields={action:\"configure\",ownerPassword:data.get(\"ownerPassword\"),visitorPassword:data.get(\"visitorPassword\")};form.reset();change(fields);});\n enable.addEventListener(\"click\",()=>change({action:\"enable\"}));\n disable.addEventListener(\"click\",()=>{if(confirm(\"Close visitor requests and revoke all visitor access?\"))change({action:\"disable\"});});\n revokeAll.addEventListener(\"click\",()=>{if(confirm(\"Revoke every visitor device? New requests still need your approval.\"))change({action:\"revoke-all\"});});\n $(\"admissionRefresh\").addEventListener(\"click\",getState);getState();setInterval(()=>{if(document.visibilityState===\"visible\")getState()},10000);\n})();";
