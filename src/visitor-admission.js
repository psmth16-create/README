// Visitor admissions live in a SQLite-backed Durable Object, independent of D1.
// The Worker alone invokes this binding; public clients never contact it directly.
const enc=new TextEncoder();
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const randomHex=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
export const visitorTicket=()=>randomHex(32);
const isHex=(value,length)=>typeof value==="string"&&new RegExp("^[0-9a-f]{"+length+"}$").test(value);
async function hash(value){return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value))));}
export const digestVisitorTicket=ticket=>isHex(ticket,64)?hash(ticket):Promise.resolve("");
export const PENDING_MS=15*60*1000, APPROVED_MS=48*60*60*1000;
export const VISITOR_CAPACITY=200, VISITOR_ONLINE_MS=120000;
const ITERATIONS=100000, RATE_MS=10*60*1000, MAX_PENDING=50, MAX_RECORDS=VISITOR_CAPACITY+MAX_PENDING;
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
function online(r,now){return r.status==="approved"&&r.expiresAt>now&&Number.isFinite(r.heartbeatAt)&&r.heartbeatAt<=now&&r.heartbeatAt>=now-VISITOR_ONLINE_MS;}
function publicRecord(r,now){return {id:r.id,label:r.label,status:r.status,requestedAt:r.requestedAt,expiresAt:r.expiresAt,...(r.approvedAt?{approvedAt:r.approvedAt}:{}),...(r.renewedAt?{renewedAt:r.renewedAt}:{}),...(r.status==="approved"?{online:online(r,now)}:{})};}
export class VisitorAdmissions{
 constructor(state,env){this.state=state;this.env=env;}
 async fetch(request){
  const path=new URL(request.url).pathname;
  const now=Date.now(),storage=this.state.storage;
  try{
   if(path==="/availability"&&request.method==="GET"){
    const s=await storage.get("admissions")||initial();
    return response({ok:true,enabled:!!s.enabled});
   }
   if(path==="/state"&&request.method==="GET"){
    const s=await storage.get("admissions")||initial();
    const records=s.enabled?s.records.filter(r=>r.expiresAt>now):[];
    const approved=records.filter(r=>r.status==="approved"),pending=records.filter(r=>r.status==="pending");
    return response({ok:true,enabled:s.enabled,configured:!!s.password,capacity:VISITOR_CAPACITY,approved_count:approved.length,pending_count:pending.length,online_count:approved.filter(r=>online(r,now)).length,online_window_seconds:VISITOR_ONLINE_MS/1000,as_of:now,records:records.map(r=>publicRecord(r,now))});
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
     if(s.records.length>=MAX_RECORDS||s.records.filter(r=>r.status==="pending").length>=MAX_PENDING)return response({ok:false,error:"Visitor request list is full. Contact the owner."},429);
     const r={id:randomHex(16),ticketHash:body.ticketHash,label:String(body.label||"Unnamed device").trim().slice(0,48)||"Unnamed device",status:"pending",requestedAt:now,expiresAt:now+PENDING_MS};
     s.records.push(r);await tx.put("admissions",s);
     return response({ok:true,status:"pending"});
    });
   }
   if(path==="/action"){
    if(!["enable","disable","revoke-all","approve","deny","revoke","renew"].includes(body.action))return response({ok:false,error:"Unknown action."},400);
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
       if(s.records.filter(row=>row.status==="approved").length>=VISITOR_CAPACITY)return response({ok:false,error:"All 200 visitor approval slots are occupied. Kick an approved device or wait for expiration."},409);
       r.status="approved";r.approvedAt=now;r.expiresAt=now+APPROVED_MS;delete r.heartbeatAt;
      }else if(body.action==="renew"){
       if(!s.enabled||r.status!=="approved")return response({ok:false,error:"Only active approved devices can be renewed."},409);
       r.renewedAt=now;r.expiresAt=Math.max(r.expiresAt,now+APPROVED_MS);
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

const pageStyle=`
*{box-sizing:border-box}body{color-scheme:dark;margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px 16px;color:#f4f6f9;font:14px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:radial-gradient(ellipse 76% 80% at 46% -12%,#39414c,transparent 73%),linear-gradient(135deg,#12161b,#060709 70%);-webkit-font-smoothing:antialiased}
body:before{content:"";position:fixed;inset:0;pointer-events:none;background-image:linear-gradient(#becbdb0e 1px,transparent 1px),linear-gradient(90deg,#becbdb0e 1px,transparent 1px);background-size:54px 54px;mask-image:radial-gradient(ellipse at 48% 20%,black,transparent 82%)}
main{position:relative;isolation:isolate;width:100%;max-width:442px;min-width:0;padding:30px 32px 32px;border:1px solid #ffffff26;border-radius:22px;background:linear-gradient(155deg,#292e35f5,#171a1ffc 54%,#101316);box-shadow:0 30px 75px #0009,inset 0 1px #ffffff15,0 0 0 5px #ffffff03}
main:before{content:"";position:absolute;inset:0 8% auto;height:1px;background:linear-gradient(90deg,transparent,#e1e9f5aa,transparent)}
.brand{display:flex;align-items:center;gap:10px;color:#c6cdd5;letter-spacing:.16em;font-size:10px;font-weight:680;margin-bottom:20px}
.brand svg{width:32px;height:32px;flex-shrink:0;padding:6px;background:linear-gradient(146deg,#f4f7fb,#909da9);color:#101419;border-radius:10px;box-shadow:inset 0 1px white,0 4px 8px #0005}
h1,h2{line-height:1.16;letter-spacing:-.038em;margin:0 0 9px;overflow-wrap:anywhere}h1{font-size:clamp(24px,6vw,29px);font-weight:660}h2{font-size:19px}p{margin:6px 0 14px;color:#b5bec9}label{display:block;font-size:13px;font-weight:580;margin:13px 0 6px;color:#d3dae2}
input,button,main>a[href="/admin"]{font:inherit;width:100%;border-radius:11px;border:1px solid #454e57;padding:12px 14px;min-height:47px;transition:background .16s,border-color .16s,box-shadow .16s,transform .16s}
input{font-size:16px;font-variant-numeric:tabular-nums;background:#0e1115;color:white;box-shadow:inset 0 2px 4px #0006}input::placeholder{color:#909aa7;font-size:14px}
button,main>a[href="/admin"]{display:block;text-align:center;text-decoration:none;cursor:pointer;font-weight:660;letter-spacing:-.01em}
button{margin-top:20px;border-color:#e4e9ee;background:linear-gradient(170deg,#f9fbff,#bcc5cf);box-shadow:inset 0 1px white,0 5px 15px #0005;color:#10151b}
main>a[href="/admin"]{background:linear-gradient(150deg,#393f48,#252a31);color:#eef1f5;border-color:#ffffff30;box-shadow:inset 0 1px #ffffff12}
button:hover,main>a[href="/admin"]:hover{filter:brightness(1.09)}button:active,main>a:active{transform:translateY(1px)}
:focus-visible{outline:2px solid #d9e2ed;outline-offset:3px}input:focus{border-color:#c3cedd;background:#10151a}
a{color:#d1dae4;text-underline-offset:3px}hr{border:0;border-top:1px solid #ffffff21;margin:24px 0}
form+p{margin:18px 0 0}.notice{color:#ffd19a}.notice:empty{display:none}
@media(max-width:460px){main{padding:23px 20px;border-radius:19px}.brand{margin-bottom:16px}hr{margin:20px 0}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;transform:none!important}}`;
const accessBrand='<div class="brand"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>BTC / KALSHI INTELLIGENCE</div>';
function htmlPage(title,body,status=200,headers={}){
 return new Response("<!doctype html><html lang=\"en\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>"+title+"</title><style>"+pageStyle+"</style><main>"+accessBrand+body+"</main></html>",{status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"same-origin",...headers}});
}
const escapeHtml=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function accessLogin(owner=false,message="",status=200,visitorOpen=null){
 const body=owner?
 '<h1>Owner sign in</h1><p>Use your private owner password to manage access and review paper trades.</p><form method="post" action="/auth/admin"><label for="password">Your owner password</label><input id="password" name="password" type="password" required maxlength="256" autocomplete="current-password" autofocus><button>Sign in as owner</button></form><p><a href="/login">Back to visitor entry</a></p>':
 '<h1>Private dashboard</h1><p>Manage your dashboard and device access.</p><a href="/admin">Owner sign in</a><hr><h2>Visitor entry</h2>'+(visitorOpen===false?'<p><strong>Requests are closed.</strong> Only the owner can enter right now. Ask the owner to open visitor requests.</p>':'<p>Enter the visitor password to request access. The owner must approve this device before you can enter.</p><form method="post" action="/auth/login"><label for="label">Your name or device nickname</label><input id="label" name="label" maxlength="48" placeholder="e.g. Alex’s laptop"><label for="password">Visitor password</label><input id="password" name="password" type="password" required maxlength="128" autocomplete="current-password"><button>Request access</button></form>');
 return htmlPage(owner?"Owner sign in":"Private dashboard",body+'<p class="notice" role="status">'+escapeHtml(message)+'</p>',status);
}
export async function visitorLogin(env,message="",status=200){
 const state=await admissionCall(env,"/availability");
 return accessLogin(false,message||(!state.data.ok?"Visitor access service is unavailable. The owner can still sign in.":""),status,!!(state.data.ok&&state.data.enabled));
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
export const ownerAdmissionPanel="<section class=\"panel\" aria-labelledby=\"admissions\" id=\"admissionPanel\">\n<style>#admissionPanel .step{border-top:1px solid var(--line,#29323c);padding:20px 0;margin-top:14px}#admissionPanel h3{margin:0 0 6px;font-size:17px;font-weight:650;letter-spacing:-.015em}#admissionPanel h4{font-size:14px;color:#cfd6df;margin:18px 0 8px;font-weight:650}#admissionPanel label{display:block;font-size:13px;color:#c1cad5;font-weight:600}#admissionPanel input{display:block;margin:7px 0 14px;padding:11px 12px;border:1px solid #344151;color:#f4f7fa;background:#080c10;border-radius:8px;width:min(100%,360px);font:inherit}#admissionPanel input:focus{outline:2px solid #8ca7c3;outline-offset:1px}#admissionPanel button:disabled{opacity:.42;cursor:not-allowed}#admissionPanel .primary{background:#d5dee8;color:#101922;font-weight:650;border-color:transparent}#admissionPanel .pill{display:inline-flex;align-items:center;border:1px solid #465464;border-radius:100px;padding:5px 11px;font-size:12px;font-weight:700;letter-spacing:.07em}#admissionPanel .open{color:#7eeac0;border-color:#387d62;background:#163229}#admissionPanel .closed{color:#f3c284;border-color:#82613b;background:#2a2117}#admissionPanel .feedback{min-height:24px;margin:12px 0 0;padding:10px 12px;background:#0c1118;border:1px solid #263341;border-radius:8px;color:#aebccf}#admissionPanel .feedback.error{color:#f6c477}#admissionPanel .devices{display:grid;gap:8px}#admissionPanel .device{border:1px solid #293540;background:#0c1117;padding:13px 14px;border-radius:10px}#admissionPanel .device p{margin:5px 0 9px}#admissionPanel .device button{margin:4px 8px 0 0}#admissionPanel .device .expiry{font-size:13px;color:#d2deec;line-height:1.5}#admissionPanel .device .remaining{color:#7eeac0;font-variant-numeric:tabular-nums;font-weight:650}#admissionPanel .device .danger{color:#f4a9ad;border-color:#61333b;background:#27171c}#admissionPanel .admission-lists{display:grid;grid-template-columns:1fr 1fr;gap:20px}@media(max-width:640px){#admissionPanel .admission-lists{grid-template-columns:1fr;gap:5px}}</style>\n<div class=\"toolbar\"><h2 id=\"admissions\" style=\"flex:1;margin:0\">Visitor admission</h2><button id=\"admissionRefresh\" type=\"button\">Refresh</button></div>\n<p class=\"muted\">Approve individual devices for 48 hours, with 200 approval slots. Your owner password always works separately.</p>\n<p id=\"admissionFeedback\" class=\"feedback\" role=\"status\" aria-live=\"polite\">Loading access controls…</p>\n<div class=\"step\"><h3>1 · Set a visitor password</h3><p id=\"admissionConfigured\" class=\"muted\">Checking whether a visitor password is set…</p>\n<form id=\"admissionConfig\"><label>Your private owner password (to confirm it is you)<input name=\"ownerPassword\" type=\"password\" maxlength=\"256\" required autocomplete=\"current-password\"></label><label>New visitor password (12–128 characters)<input name=\"visitorPassword\" type=\"password\" minlength=\"12\" maxlength=\"128\" required autocomplete=\"new-password\"></label><button type=\"submit\" id=\"admissionSave\" class=\"primary\">Save visitor password</button></form><p class=\"foot muted\">Share only the visitor password. Saving a new password closes requests and signs all visitors out. The owner password does not change.</p></div>\n<div class=\"step\"><h3>2 · Open or close visitor requests</h3><p><span id=\"admissionStatus\" class=\"pill\" aria-live=\"polite\">Checking…</span></p><p id=\"admissionExplanation\" class=\"muted\">Set a visitor password before opening requests.</p><button id=\"admissionToggle\" class=\"primary\" disabled type=\"button\">Open visitor requests</button></div>\n<div class=\"step\"><h3>3 · Approve or kick visitors</h3><p class=\"muted\">Visitors enter the visitor password, then wait here for your approval. A password alone cannot give them access.</p><div class=\"admission-lists\"><div><h4>Pending requests <span id=\"admissionPendingCount\">—</span></h4><div id=\"admissionPending\" class=\"devices\" aria-live=\"polite\"></div></div><div><h4>Approved devices <span id=\"admissionApprovedCount\">—</span></h4><div id=\"admissionApproved\" class=\"devices\" aria-live=\"polite\"></div></div></div><p><button id=\"admissionRevokeAll\" disabled type=\"button\">Kick everyone</button></p><p class=\"foot muted\">Pending requests expire in 15 minutes. New approvals expire after exactly 48 hours (2 days). Up to 200 devices can be approved. Renew an active device for another 48 hours, or kick it instantly.</p></div></section>";
export const ownerAdmissionScript="\n(function(){\n const $=id=>document.getElementById(id);\n const status=$(\"admissionStatus\"),configured=$(\"admissionConfigured\"),explanation=$(\"admissionExplanation\"),feedback=$(\"admissionFeedback\"),toggle=$(\"admissionToggle\"),revokeAll=$(\"admissionRevokeAll\"),form=$(\"admissionConfig\"),save=$(\"admissionSave\"),pending=$(\"admissionPending\"),approved=$(\"admissionApproved\"),refresh=$(\"admissionRefresh\");\n let busy=false,loading=false,last=null,generation=0;\n const statsStatus=$(\"visitorCapacityStatus\"),onlineCount=$(\"visitorOnline\"),occupiedCount=$(\"visitorSlots\"),pendingCount=$(\"visitorPending\");\n const fmt=t=>new Date(t).toLocaleString(undefined,{dateStyle:\"medium\",timeStyle:\"short\"});\n const remaining=t=>{const m=Math.max(0,Math.ceil((t-Date.now())/60000));return m>=1440?Math.floor(m/1440)+\"d \"+Math.floor(m%1440/60)+\"h\":m>=60?Math.floor(m/60)+\"h \"+m%60+\"m\":m+\"m\";};\n function message(text,error=false){feedback.textContent=text;feedback.className=\"feedback\"+(error?\" error\":\"\");}\n function controls(){\n   save.disabled=busy;refresh.disabled=busy||loading;\n   toggle.disabled=busy||!last||!last.configured;\n   revokeAll.disabled=busy||!last||!last.records.length;\n   for(const b of [pending,approved].flatMap(x=>Array.from(x.querySelectorAll(\"button\"))))b.disabled=busy||(b.textContent===\"Approve 48h\"&&last?.approved_count>=last?.capacity);\n }\n function renderList(container,list,empty){\n   container.replaceChildren();\n   if(!list.length){const p=document.createElement(\"p\");p.className=\"muted\";p.textContent=empty;container.append(p);return;}\n   for(const item of list){\n     const row=document.createElement(\"div\");row.className=\"device\";\n     const title=document.createElement(\"strong\");title.textContent=item.label+(item.status===\"approved\"?(item.online?\" · Online\":\" · Offline\"):\"\");row.append(title);\n     const dates=document.createElement(\"p\");dates.className=\"expiry\";dates.textContent=(item.status===\"pending\"?\"Requested \"+fmt(item.requestedAt):(item.renewedAt?\"Renewed \"+fmt(item.renewedAt):item.approvedAt?\"Approved \"+fmt(item.approvedAt):\"Approved device\"))+\" · Expires \"+fmt(item.expiresAt);row.append(dates);\n     const left=document.createElement(\"p\");left.className=\"remaining\";left.textContent=remaining(item.expiresAt)+\" remaining\";row.append(left);\n     for(const act of item.status===\"pending\"?[\"approve\",\"deny\"]:[\"renew\",\"revoke\"]){\n       const b=document.createElement(\"button\");b.type=\"button\";b.textContent=act===\"revoke\"?\"Kick device\":act===\"approve\"?\"Approve 48h\":act===\"renew\"?\"Renew 48h\":\"Deny\";\n       if(act===\"approve\"||act===\"renew\")b.className=\"primary\";else if(act===\"revoke\")b.className=\"danger\";\n       b.addEventListener(\"click\",()=>{if(act===\"renew\"&&!confirm(\"Renew this approved device for 48 hours from now?\"))return;change({action:act,id:item.id});});row.append(b);\n     }\n     container.append(row);\n   }\n }\n function show(d){\n   last=d;\n   const fmtCount=n=>Number.isInteger(n)&&n>=0?n.toLocaleString():\"—\";\n   onlineCount.textContent=fmtCount(d.online_count)+\" / \"+fmtCount(d.capacity);occupiedCount.textContent=fmtCount(d.approved_count)+\" / \"+fmtCount(d.capacity);pendingCount.textContent=fmtCount(d.pending_count);\n   statsStatus.textContent=Number.isFinite(d.as_of)?\"Verified \"+fmt(d.as_of)+\" · online = approved device heartbeat in the last 2 minutes.\":\"Visitor counts unavailable.\";statsStatus.className=\"status muted\";\n   configured.textContent=d.configured?\"Password is set. You can leave these fields empty unless changing it.\":\"No visitor password set yet.\";\n   status.textContent=d.enabled?\"OPEN\":\"CLOSED\";status.className=\"pill \"+(d.enabled?\"open\":\"closed\");\n   toggle.textContent=d.enabled?\"Close visitor requests\":\"Open visitor requests\";\n   explanation.textContent=d.enabled?(d.approved_count>=d.capacity?\"All 200 approval slots are occupied. Kick a device or wait for expiration to approve more.\":\"Visitors may request entry, but you still approve every device.\") :d.configured?\"Only you can enter. Open requests when you are ready for visitors.\":\"Set a visitor password in step 1 first.\";\n   const p=d.records.filter(x=>x.status===\"pending\"),a=d.records.filter(x=>x.status===\"approved\");\n   $(\"admissionPendingCount\").textContent=\"(\"+p.length+\")\";$(\"admissionApprovedCount\").textContent=\"(\"+a.length+\")\";\n   renderList(pending,p,\"No requests waiting.\");renderList(approved,a,\"No approved visitor devices.\");controls();\n }\n async function getState(announce=false){\n   if(busy||loading)return;loading=true;const seq=generation;controls();\n   try{const r=await fetch(\"/api/admission/owner\",{cache:\"no-store\",credentials:\"same-origin\"}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||\"Could not load visitor controls.\");\n     if(seq!==generation)return;const initial=last===null;show(d);if(announce||(initial&&feedback.textContent===\"Loading access controls…\"))message(\"Visitor controls ready.\");\n   }catch(e){if(seq!==generation)return;onlineCount.textContent=\"— / 200\";occupiedCount.textContent=\"— / 200\";pendingCount.textContent=\"—\";statsStatus.textContent=\"Live visitor count unavailable. Last verified admission state may be stale.\";statsStatus.className=\"status warn\";if(!last){status.textContent=\"UNAVAILABLE\";status.className=\"pill closed\";configured.textContent=\"Could not check password setup.\";}message(e.message+\" Select Refresh to retry.\",true);}\n   finally{loading=false;controls();}\n }\n async function change(fields){\n   if(busy)return;busy=true;generation++;controls();message(\"Saving…\");let success=false;\n   try{const r=await fetch(\"/api/admission/owner\",{method:\"POST\",body:new URLSearchParams(fields),credentials:\"same-origin\"}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||\"Change could not be saved.\");\n     success=true;\n     if(fields.action===\"configure\"){form.reset();message(\"Visitor password saved. Requests are closed. Open them in step 2 when ready.\");}\n     else message({enable:\"Visitor requests are open. Approve requests in step 3.\",disable:\"Visitor requests closed. All visitors signed out.\",\"revoke-all\":\"All visitor devices kicked.\",approve:\"Device approved for 48 hours.\",renew:\"Device renewed for 48 hours.\",deny:\"Request denied.\",revoke:\"Device kicked.\"}[fields.action]||\"Saved.\");\n   }catch(e){message(e.message+\" You can retry.\",true);}\n   finally{busy=false;controls();if(success){if(loading){setTimeout(()=>getState(false),250);}else await getState(false);}}\n }\n form.addEventListener(\"submit\",e=>{e.preventDefault();if(busy)return;if(last?.configured&&!confirm(\"Change the visitor password and sign out all current visitors?\"))return;const data=new FormData(form);change({action:\"configure\",ownerPassword:data.get(\"ownerPassword\"),visitorPassword:data.get(\"visitorPassword\")});});\n toggle.addEventListener(\"click\",()=>{if(!last)return;if(last.enabled){if(confirm(\"Close requests and kick all visitor devices?\"))change({action:\"disable\"});}else change({action:\"enable\"});});\n revokeAll.addEventListener(\"click\",()=>{if(confirm(\"Kick every visitor device? They will need your approval to enter again.\"))change({action:\"revoke-all\"});});\n refresh.addEventListener(\"click\",()=>getState(true));getState();setInterval(()=>{if(document.visibilityState===\"visible\")getState()},10000);\n})();";
