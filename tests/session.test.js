import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/index.js";
import {VisitorAdmissions, ownerAdmissionPanel, ownerAdmissionScript} from "../src/visitor-admission.js";

const origin="https://dashboard.example",request=(path,init={})=>new Request(origin+path,init);
function setup(){
 const state=new Map();
 const storage={async get(k){return structuredClone(state.get(k));},async put(k,v){state.set(k,structuredClone(v));},async transaction(fn){return fn(storage);}};
 const env={ADMIN_PASSWORD:"test-admin-password",AUTH_SECRET:"test-auth-secret-with-enough-entropy-for-unit-testing",MONITOR_TOKEN:"test-monitor-secret",ASSETS:{fetch:async()=>new Response("<html><head></head><body>PRIVATE_DASHBOARD</body></html>",{headers:{"Content-Type":"text/html"}})}};
 const gate=new VisitorAdmissions({storage},env);
 env.VISITOR_ADMISSIONS={idFromName(name){assert.equal(name,"bucko-visitor-admissions-v1");return "mock";},get(){return {fetch:(url,init)=>gate.fetch(new Request(url,init))};}};
 const fetch=(path,init)=>worker.fetch(request(path,init),env,{});
 const form=(path,body,cookie,from=origin)=>fetch(path,{method:"POST",headers:{Origin:from,"Content-Type":"application/x-www-form-urlencoded",...(cookie?{Cookie:cookie}:{})},body:new URLSearchParams(body)});
 const cookies=r=>r.headers.get("Set-Cookie")?.split(";")[0];
 const login=async()=>{const r=await form("/auth/admin",{password:env.ADMIN_PASSWORD});assert.equal(r.status,303);return cookies(r);};
 const ownerAction=async(cookie,body)=>form("/api/admission/owner",body,cookie);
 const getOwner=async cookie=>(await fetch("/api/admission/owner",{headers:{Cookie:cookie}})).json();
 return {env,fetch,form,login,cookies,ownerAction,getOwner,state};
}
test("unauthenticated assets and private routes never expose dashboard; owner password cannot grant visitor access",async()=>{
 const {fetch,form,env}=setup();
 for(const path of ["/","/index.html","/admin","/login","/anything"]){
  const res=await fetch(path);assert.doesNotMatch(await res.text(),/PRIVATE_DASHBOARD|Live audience/);
 }
 for(const path of ["/api/health","/api/snapshot","/api/signal","/api/performance","/api/backtest","/api/visitors/stats","/api/market-result","/api/admission/owner"]){
  const res=await fetch(path);assert.equal(res.status,401);
 }
 const wrong=await form("/auth/login",{password:env.ADMIN_PASSWORD});assert.equal(wrong.status,403);assert.equal(wrong.headers.get("Set-Cookie"),null);
 const tampered=await fetch("/api/health",{headers:{Cookie:"__Host-kalshi_session=invalid.token"}});assert.equal(tampered.status,401);
});
test("owner access works even if admission Durable Object unavailable",async()=>{
 const s=setup();s.env.VISITOR_ADMISSIONS={idFromName(){throw Error("unavailable");}};
 const cookie=await s.login(),headers={Cookie:cookie};
 const home=await s.fetch("/",{headers});assert.match(await home.text(),/PRIVATE_DASHBOARD/);assert.match(home.headers.get("Cache-Control"),/no-store/);
 const admin=await s.fetch("/admin",{headers});const html=await admin.text();assert.match(html,/Live audience/);assert.match(html,/Visitor admission/);
 assert.equal((await s.fetch("/api/admission/owner",{headers})).status,503);
 assert.equal((await s.fetch("/api/health",{headers})).status,200);
 const denied=await s.form("/auth/login",{password:"separate visitor password"});
 assert.equal(denied.status,503);assert.equal(denied.headers.get("Set-Cookie"),null);
});
test("visitor password setup never implicitly enables; pending device, approval, revoke and owner isolation",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 const before=await s.getOwner(owner);assert.equal(before.enabled,false);assert.equal(before.configured,false);
 const denied=await s.form("/auth/login",{password:p});assert.equal(denied.status,403);
 const same=await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:s.env.ADMIN_PASSWORD});assert.equal(same.status,400);
 const configured=await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});assert.equal(configured.status,200);
 const stored=s.state.get("admissions");assert.equal(stored.enabled,false);assert.equal(JSON.stringify(stored).includes(p),false);assert.equal(stored.password.salt.length,32);assert.equal(stored.password.verifier.length,64);assert.equal(stored.password.iterations,100000);
 assert.equal((await s.form("/auth/login",{password:p})).status,403);
 assert.equal((await s.ownerAction(owner,{action:"enable"})).status,200);
 assert.equal((await s.form("/auth/login",{password:"incorrect password"})).status,403);
 const res=await s.form("/auth/login",{password:p,label:"Laptop"});assert.equal(res.status,303);
 const visitor=s.cookies(res),headers={Cookie:visitor};
 assert.match(res.headers.get("Set-Cookie"),/HttpOnly; Secure; SameSite=Strict/);
 assert.match(await (await s.fetch("/",{headers})).text(),/Waiting for owner approval/);
 assert.equal((await s.fetch("/api/snapshot",{headers})).status,401);
 const pending=await s.getOwner(owner);assert.equal(pending.records.length,1);const rec=pending.records[0];assert.equal(rec.label,"Laptop");assert.equal(rec.status,"pending");
 assert.deepEqual(Object.keys(rec).sort(),["expiresAt","id","label","requestedAt","status"].sort());
 assert.equal((await s.ownerAction(visitor,{action:"approve",id:rec.id})).status,401);
 assert.equal((await s.ownerAction(owner,{action:"approve",id:rec.id})).status,200);
 s.env.CF_VERSION_METADATA={id:"dc8dcd28-271b-4367-9840-6c244f84cb40"};
 const home=await s.fetch("/",{headers});const visitorHtml=await home.text();assert.match(visitorHtml,/PRIVATE_DASHBOARD/);assert.match(visitorHtml,/btc-release-version/);assert.match(visitorHtml,/window.fetch/);assert.match(home.headers.get("Cache-Control"),/no-store/);
 assert.equal((await s.fetch("/api/market-result",{headers})).status,400); // validly reaches the safe public-data handler
 for(const path of ["/api/health","/api/visitors/stats","/api/admission/owner","/api/unknown"]){assert.ok([401,403].includes((await s.fetch(path,{headers})).status));}
 assert.doesNotMatch(await (await s.fetch("/admin",{headers})).text(),/Live audience/);
 assert.equal((await s.ownerAction(owner,{action:"revoke",id:rec.id})).status,200);
 const ended=await s.fetch("/api/snapshot",{headers});assert.equal(ended.status,401);assert.equal(ended.headers.get("X-Visitor-Ended"),"1");
 assert.doesNotMatch(await (await s.fetch("/",{headers})).text(),/PRIVATE_DASHBOARD/);
 assert.match(await (await s.fetch("/",{headers:{Cookie:owner}})).text(),/PRIVATE_DASHBOARD/);
});
test("owner controls reject cross-origin mutation; bad login cannot set cookie; pending expiration and password rotation revoke",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 const cross=await s.form("/api/admission/owner",{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p},owner,"https://evil.example");
 assert.equal(cross.status,403);assert.equal((await s.getOwner(owner)).configured,false);
 const bad=await s.form("/auth/admin",{password:s.env.ADMIN_PASSWORD},null,"https://evil.example");assert.equal(bad.status,403);assert.equal(bad.headers.get("Set-Cookie"),null);
 const noOrigin=await s.fetch("/auth/admin",{method:"POST",body:new URLSearchParams({password:s.env.ADMIN_PASSWORD})});assert.equal(noOrigin.status,403);
 assert.equal((await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p})).status,200);
 assert.equal((await s.ownerAction(owner,{action:"enable"})).status,200);
 const v=s.cookies(await s.form("/auth/login",{password:p,label:"Early"})),pending=(await s.getOwner(owner)).records[0];
 const stale=s.state.get("admissions");stale.records[0].expiresAt=Date.now()-1;s.state.set("admissions",stale);
 assert.equal((await s.ownerAction(owner,{action:"approve",id:pending.id})).status,404);
 assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:v}})).status,401);
 const v2=s.cookies(await s.form("/auth/login",{password:p})),req=(await s.getOwner(owner)).records[0];
 await s.ownerAction(owner,{action:"approve",id:req.id});
 assert.equal((await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:"a different visitor password"})).status,200);
 assert.equal((await s.getOwner(owner)).enabled,false);
 assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:v2}})).status,401);
});
test("deny/revoke-all/disable persist, rate limit password attempts, owner credentials stay separate",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});await s.ownerAction(owner,{action:"enable"});
 const v1=s.cookies(await s.form("/auth/login",{password:p,label:"One"})),first=(await s.getOwner(owner)).records[0];
 assert.equal((await s.ownerAction(owner,{action:"deny",id:first.id})).status,200);
 assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:v1}})).status,401);
 const v2=s.cookies(await s.form("/auth/login",{password:p,label:"Two"})),second=(await s.getOwner(owner)).records[0];
 await s.ownerAction(owner,{action:"approve",id:second.id});await s.ownerAction(owner,{action:"revoke-all"});
 assert.equal((await s.getOwner(owner)).enabled,true);
 assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:v2}})).status,401);
 for(let i=0;i<3;i++)assert.equal((await s.form("/auth/login",{password:"incorrect password"})).status,403);
 assert.equal((await s.form("/auth/login",{password:p})).status,429);
 await s.ownerAction(owner,{action:"disable"});
 assert.equal((await s.getOwner(owner)).enabled,false);
 assert.match(await (await s.fetch("/",{headers:{Cookie:owner}})).text(),/PRIVATE_DASHBOARD/);
});
test("owner sessions are invalidated after AUTH_SECRET rotation and legacy role tokens fail closed",async()=>{
 const s=setup(),owner=await s.login();s.env.AUTH_SECRET="new-secret-with-enough-entropy";
 assert.equal((await s.fetch("/api/health",{headers:{Cookie:owner}})).status,401);
 const newer=await s.login();assert.notEqual(newer,owner);
 assert.equal((await s.fetch("/api/health",{headers:{Cookie:newer}})).status,200);
});
test("dedicated monitor credential is API-scoped, not an owner or visitor admission credential",async()=>{
 const s=setup(),headers={Authorization:"Bearer "+s.env.MONITOR_TOKEN};
 assert.equal((await s.fetch("/api/health",{headers})).status,200);
 assert.equal((await s.fetch("/api/visitors/stats",{headers})).status,401);
 assert.equal((await s.fetch("/api/admission/owner",{headers})).status,401);
 assert.doesNotMatch(await (await s.fetch("/",{headers})).text(),/PRIVATE_DASHBOARD/);
 assert.equal((await s.fetch("/api/health",{headers:{Authorization:"Bearer wrong"}})).status,401);
});
test("asset runtime invokes auth first, preview URLs disabled, owner secrets required and visitor DO SQLite-backed",()=>{
 const toml=fs.readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8");
 assert.match(toml,/run_worker_first = true/);assert.match(toml,/preview_urls = false/);
 assert.match(toml,/required = \["ADMIN_PASSWORD", "AUTH_SECRET", "MONITOR_TOKEN"\]/);
 assert.match(toml,/new_sqlite_classes = \["VisitorAdmissions"\]/);
});

test("owner and visitor entry pages guide separate roles; closed requests hide visitor form",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 let r=await s.fetch("/"),body=await r.text();assert.match(body,/Owner sign in/);assert.match(body,/Requests are closed/);assert.doesNotMatch(body,/action="\/auth\/login"/);
 const admin=await (await s.fetch("/admin",{headers:{Cookie:owner}})).text();
 for(const label of ["1 · Set a visitor password","2 · Open or close visitor requests","3 · Approve or kick visitors","Pending requests","Approved devices","Kick everyone"])assert.ok(admin.includes(label));
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});await s.ownerAction(owner,{action:"enable"});
 body=await (await s.fetch("/")).text();assert.match(body,/Request access/);assert.match(body,/action="\/auth\/login"/);assert.match(body,/Owner sign in/);
 s.env.VISITOR_ADMISSIONS={idFromName(){throw Error("unavailable");}};
 body=await (await s.fetch("/")).text();assert.match(body,/Owner sign in/);assert.match(body,/Visitor access service is unavailable/);assert.doesNotMatch(body,/action="\/auth\/login"/);
});
test("owner UI keeps success and failure messages, re-enables actions, separates pending and approved",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 class Element{
  constructor(){this.children=[];this.listeners={};this.textContent="";this.disabled=false;this.style={};this.className="";this.fields={};}
  addEventListener(k,fn){this.listeners[k]=fn;}
  append(x){this.children.push(x);}
  replaceChildren(){this.children=[];}
  querySelectorAll(tag){return this.children.flatMap(x=>[...(x.tag===tag?[x]:[]),...x.querySelectorAll(tag)]);}
  reset(){this.fields={};}
 }
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 get("admissionFeedback").textContent="Loading access controls…";
 const document={visibilityState:"visible",getElementById:get,createElement(tag){const el=new Element();el.tag=tag;return el;}};
 const fetch=async(path,init={})=>s.fetch(path,{...init,headers:{Cookie:owner,...(init.method==="POST"?{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"}:{})}});
 const FakeFormData=class{constructor(f){this.f=f;}get(k){return this.f.fields[k];}};
 const vm=await import("node:vm");
 vm.runInNewContext(ownerAdmissionScript,{document,fetch,FormData:FakeFormData,URLSearchParams,setInterval:()=>0,setTimeout,confirm:()=>true,Date});
 const wait=async check=>{for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}assert.fail("Timed out waiting for UI state");};
 await wait(()=>get("admissionStatus").textContent==="CLOSED");assert.equal(get("admissionToggle").disabled,true);
 const form=get("admissionConfig");form.fields={ownerPassword:"wrong",visitorPassword:p};form.listeners.submit({preventDefault(){}});
 await wait(()=>get("admissionFeedback").textContent.includes("incorrect"));assert.equal(get("admissionSave").disabled,false);assert.equal(form.fields.visitorPassword,p);
 form.fields.ownerPassword=s.env.ADMIN_PASSWORD;form.listeners.submit({preventDefault(){}});
 await wait(()=>get("admissionFeedback").textContent.includes("Visitor password saved")&&!get("admissionToggle").disabled);
 assert.equal(get("admissionStatus").textContent,"CLOSED");assert.deepEqual(form.fields,{});
 get("admissionToggle").listeners.click();await wait(()=>get("admissionStatus").textContent==="OPEN");assert.match(get("admissionFeedback").textContent,/requests are open/);
 const request=await s.form("/auth/login",{password:p,label:"Test device"});assert.equal(request.status,303);const visitor=s.cookies(request);
 get("admissionRefresh").listeners.click();await wait(()=>get("admissionPendingCount").textContent==="(1)");
 const row=get("admissionPending").children[0];assert.equal(row.children[0].textContent,"Test device");row.querySelectorAll("button")[0].listeners.click();
 await wait(()=>get("admissionApprovedCount").textContent==="(1)");assert.match(get("admissionApproved").children[0].children[1].textContent,/Approved/);
 assert.match(await (await s.fetch("/",{headers:{Cookie:visitor}})).text(),/PRIVATE_DASHBOARD/);
 const card=get("admissionApproved").children[0];assert.match(card.children[2].textContent,/remaining/);assert.match(card.children[1].textContent,/Expires/);
 card.querySelectorAll("button").find(b=>b.textContent==="Renew 48h").listeners.click();await wait(()=>get("admissionFeedback").textContent.includes("renewed")&&get("admissionApproved").children[0].children[1].textContent.includes("Renewed"));
 get("admissionApproved").children[0].querySelectorAll("button").find(b=>b.textContent==="Kick device").listeners.click();await wait(()=>get("admissionApprovedCount").textContent==="(0)");
 assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:visitor}})).status,401);
 assert.match(get("admissionFeedback").textContent,/Device kicked/);
 assert.equal(get("visitorSlots").textContent,"0 / 200");assert.equal(get("visitorOnline").textContent,"0 / 200");
 s.env.VISITOR_ADMISSIONS={idFromName(){throw Error("unavailable");}};get("admissionRefresh").listeners.click();await wait(()=>get("visitorOnline").textContent==="— / 200");assert.match(get("visitorCapacityStatus").textContent,/unavailable/);
});

test("version metadata is injected only into authenticated dashboard HTML; release binding can be unavailable",async()=>{
 const s=setup(),version="dc8dcd28-271b-4367-9840-6c244f84cb40";
 s.env.CF_VERSION_METADATA={id:version,tag:"private-tag",timestamp:"private-timestamp"};
 assert.doesNotMatch(await (await s.fetch("/")).text(),/btc-release-version/);
 const publicApi=await s.fetch("/api/snapshot");assert.equal(publicApi.status,401);assert.doesNotMatch(await publicApi.text(),/release_version|private-tag/);
 const owner=await s.login(),headers={Cookie:owner},page=await s.fetch("/",{headers});
 assert.match(await page.text(),new RegExp('<meta name="btc-release-version" content="'+version+'">'));assert.equal(page.headers.get("Cache-Control"),"private, no-store");
 s.env.CF_VERSION_METADATA.id='<script>private-tag</script>';assert.doesNotMatch(await (await s.fetch("/",{headers})).text(),/btc-release-version|private-tag/);
 delete s.env.CF_VERSION_METADATA;assert.doesNotMatch(await (await s.fetch("/",{headers})).text(),/btc-release-version/);
 assert.match(fs.readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8"),/\[version_metadata\]\s+binding = "CF_VERSION_METADATA"/);
});

test("optional BRTI is never requested nor exposed to approved visitors, monitor, or ordinary owner snapshots",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});
 await s.ownerAction(owner,{action:"enable"});
 const visitor=s.cookies(await s.form("/auth/login",{password:p,label:"Visitor"}));
 await s.ownerAction(owner,{action:"approve",id:(await s.getOwner(owner)).records[0].id});
 const {generateKeyPairSync}=await import("node:crypto");
 s.env.KALSHI_CF_BRTI_ENABLED="true";s.env.KALSHI_CF_READ_KEY_ID="fixture-owner-only";
 s.env.KALSHI_CF_READ_PRIVATE_KEY=generateKeyPairSync("ed25519").privateKey.export({format:"pem",type:"pkcs8"}).toString();
 let cfCalls=0,coreCalls=0,dbCalls=0;const original=globalThis.fetch;
 s.env.DB={prepare(){dbCalls++;throw Error("DB must not be called by chart reference");}};
 globalThis.fetch=async(url,opts)=>{
  if(String(url).includes("/cfbenchmarks/latest_values")){cfCalls++;return Response.json({data:{payload:{latest_values:{BRTI:{time:Date.now(),value:"90123.45"}}}}});}
  coreCalls++;return new Response("fixture offline",{status:404});
 };
 try{
  const visible="/api/chart-reference",old="/api/snapshot?chart_index=1";
  assert.match(await (await s.fetch("/",{headers:{Cookie:owner}})).text(),/btc-owner-chart-reference/);
  assert.doesNotMatch(await (await s.fetch("/",{headers:{Cookie:visitor}})).text(),/btc-owner-chart-reference/);
  assert.doesNotMatch(await (await s.fetch("/")).text(),/btc-owner-chart-reference/);
  for(const headers of [{},{Cookie:visitor},{Authorization:"Bearer "+s.env.MONITOR_TOKEN}]){const denied=await s.fetch(visible,{headers});assert.equal(denied.status,401);assert.equal((await denied.json()).official_index,undefined);}
  assert.equal((await s.fetch(visible,{method:"POST",headers:{Cookie:owner}})).status,405);assert.equal(cfCalls,0);assert.equal(coreCalls,0);assert.equal(dbCalls,0);
  for(const [path,headers] of [[old,{Cookie:visitor}],[old,{Authorization:"Bearer "+s.env.MONITOR_TOKEN}],[old,{Cookie:owner}],["/api/snapshot",{Cookie:owner}],["/api/signal?chart_index=1",{Cookie:owner}]]){
   const r=await s.fetch(path,{headers});assert.equal(r.status,200);const payload=await r.json();assert.equal(payload.official_index,undefined);assert.equal(cfCalls,0);if(headers.Cookie===owner&&path.startsWith("/api/snapshot")){assert.equal(payload.experimental_price_forecast?.mode,"FORECAST_RESEARCH_ONLY");assert.equal(payload.experimental_price_forecast.available,false);assert.equal(payload.experimental_volatility_research?.mode,"DESCRIPTIVE_RESEARCH_ONLY");assert.equal(payload.experimental_volatility_research.available,false);assert.equal(payload.owner_indicator_states?.status,"UNAVAILABLE");assert.equal(Object.keys(payload.owner_indicator_states.states).length,22);assert.equal(payload.owner_pattern_scanner?.model,"BTC15M_PATTERN_HGB_PARTIAL_V1");assert.equal(payload.owner_pattern_scanner.available,false);assert.equal(payload.owner_pattern_scanner.checkpoints.length,3);}else {assert.equal(payload.experimental_price_forecast,undefined);assert.equal(payload.experimental_volatility_research,undefined);assert.equal(payload.owner_indicator_states,undefined);assert.equal(payload.owner_pattern_scanner,undefined);}
  }
  let projectedReads=0;s.env.PAPER_DECISION_TAPE={idFromName:x=>x,get:()=>({fetch:async url=>{projectedReads++;assert.match(String(url),/\/indicator-outcomes$/);return Response.json({ok:true,indicator_outcomes_v1:{version:1}});}})};
  const projected="/api/paper-tape?section=indicator-outcomes";
  for(const headers of [{},{Cookie:visitor},{Authorization:"Bearer "+s.env.MONITOR_TOKEN}])assert.equal((await s.fetch(projected,{headers})).status,401);
  assert.equal((await s.fetch(projected,{method:"POST",headers:{Cookie:owner}})).status,405);const projectedCore=coreCalls,projectedDB=dbCalls;
  const report=await s.fetch(projected,{headers:{Cookie:owner}});assert.equal(report.status,200);assert.match(report.headers.get("Cache-Control"),/private, no-store/);assert.equal((await report.json()).indicator_outcomes_v1.version,1);assert.equal(projectedReads,1);assert.equal(coreCalls,projectedCore);assert.equal(dbCalls,projectedDB);
  const beforeCore=coreCalls,beforeDB=dbCalls;
  const allowed=await s.fetch(visible,{headers:{Cookie:owner}});assert.equal(allowed.status,200);assert.match(allowed.headers.get("Cache-Control"),/private, no-store/);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"),null);const refData=await allowed.json();assert.equal(refData.official_index.price,90123.45);assert.ok(Number.isSafeInteger(refData.server_time_ms));assert.equal(cfCalls,1);assert.equal(coreCalls,beforeCore);assert.equal(dbCalls,beforeDB);
  const later=await s.fetch(old,{headers:{Cookie:visitor}});assert.equal((await later.json()).official_index,undefined);assert.equal(cfCalls,1);
  s.env.KALSHI_CF_BRTI_ENABLED="false";s.env.KALSHI_PUBLIC_REFERENCE_ENABLED="true";
  let perpsCalls=0;
  globalThis.fetch=async(url)=>{if(String(url).endsWith("/margin/markets/KXBTCPERP")){perpsCalls++;return Response.json({market:{ticker:"KXBTCPERP",contract_size:"0.0001",underlying_multiplier:"1",reference_price:{price:"9.0123",ts_ms:Date.now()}}});}return new Response("fixture offline",{status:404});};
  const v=await s.fetch(visible,{headers:{Cookie:visitor}});assert.equal(v.status,401);assert.equal((await v.json()).kalshi_reference,undefined);assert.equal(perpsCalls,0);
  const o=await s.fetch(visible,{headers:{Cookie:owner}});assert.equal((await o.json()).kalshi_reference.price,90123);assert.equal(perpsCalls,1);
  const monitor=await s.fetch(visible,{headers:{Authorization:"Bearer "+s.env.MONITOR_TOKEN}});assert.equal(monitor.status,401);assert.equal((await monitor.json()).kalshi_reference,undefined);assert.equal(perpsCalls,1);
  const cached=await s.fetch(visible,{headers:{Cookie:owner}});assert.equal((await cached.json()).kalshi_reference.price,90123);assert.equal(perpsCalls,1);

 }finally{globalThis.fetch=original;}
});

test("approved visitors get exactly 48 hours from approval, can be renewed, and the browser ticket cannot outlive DO approval",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password",ms=48*60*60*1000;
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});await s.ownerAction(owner,{action:"enable"});
 const request=await s.form("/auth/login",{password:p,label:"Two day device"});assert.match(request.headers.get("Set-Cookie"),/Max-Age=604800/);
 const visitor=s.cookies(request),record=(await s.getOwner(owner)).records[0];
 assert.equal((await s.ownerAction(owner,{action:"renew",id:record.id})).status,409);
 await s.ownerAction(owner,{action:"approve",id:record.id});
 const approved=(await s.getOwner(owner)).records[0];
 assert.equal(approved.expiresAt-approved.approvedAt,ms);
 // Existing approvals are not extended or shortened by reading state; explicit renewal only.
 const stored=s.state.get("admissions");stored.records[0].expiresAt=Date.now()+6*60*60*1000;s.state.set("admissions",stored);
 assert.equal((await s.getOwner(owner)).records[0].expiresAt,stored.records[0].expiresAt);
 await s.ownerAction(owner,{action:"renew",id:record.id});
 const renewed=(await s.getOwner(owner)).records[0];
 assert.equal(renewed.expiresAt-renewed.renewedAt,ms);assert.ok(renewed.expiresAt>stored.records[0].expiresAt);
 const realNow=Date.now;
 try{
   Date.now=()=>renewed.expiresAt-1;
   assert.match(await (await s.fetch("/",{headers:{Cookie:visitor}})).text(),/PRIVATE_DASHBOARD/);
   Date.now=()=>renewed.expiresAt;
   assert.equal((await s.fetch("/api/snapshot",{headers:{Cookie:visitor}})).status,401);
 }finally{Date.now=realNow;}
 assert.match(await (await s.fetch("/",{headers:{Cookie:owner}})).text(),/PRIVATE_DASHBOARD/);
});

test("200 explicit approval slots enforce 199/200/201 boundary, with independent pending and heartbeat counts",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password",now=Date.now();
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});await s.ownerAction(owner,{action:"enable"});
 const stored=s.state.get("admissions");
 const make=(n,status="approved",extra={})=>({id:n.toString(16).padStart(32,"0"),ticketHash:n.toString(16).padStart(64,"0"),label:"Fixture device "+n,status,requestedAt:now-100,expiresAt:now+60*60*1000,...extra});
 stored.records=Array.from({length:199},(_,n)=>make(n+1,"approved",n===0||n===1?{heartbeatAt:now-1000}:n===2?{heartbeatAt:now-121000}:{}));
 const p1=make(200,"pending",{heartbeatAt:now}),p2=make(201,"pending");
 stored.records.push(p1,p2,make(202,"approved",{expiresAt:now-1,heartbeatAt:now}));
 s.state.set("admissions",stored);
 let d=await s.getOwner(owner);assert.equal(d.capacity,200);assert.equal(d.approved_count,199);assert.equal(d.pending_count,2);assert.equal(d.online_count,2);assert.equal(d.online_window_seconds,120);
 assert.equal((await s.ownerAction(owner,{action:"approve",id:p1.id})).status,200);
 d=await s.getOwner(owner);assert.equal(d.approved_count,200);assert.equal(d.pending_count,1);assert.equal(d.online_count,2);
 assert.equal((await s.ownerAction(owner,{action:"approve",id:p2.id})).status,409);
 assert.equal((await s.getOwner(owner)).approved_count,200);
 await s.ownerAction(owner,{action:"revoke",id:stored.records[0].id});
 d=await s.getOwner(owner);assert.equal(d.approved_count,199);assert.equal(d.online_count,1);
 assert.equal((await s.ownerAction(owner,{action:"approve",id:p2.id})).status,200);
 d=await s.getOwner(owner);assert.equal(d.approved_count,200);assert.equal(d.pending_count,0);assert.equal(d.online_count,1);
 const fresh=d.records.find(r=>r.id===p2.id);assert.equal(fresh.expiresAt-fresh.approvedAt,48*60*60*1000);
 assert.equal(JSON.stringify(s.state.get("admissions")).length<128*1024,true);
 assert.equal((await s.fetch("/api/admission/owner")).status,401);
 assert.equal((await s.fetch("/api/admission/owner",{headers:{Authorization:"Bearer "+s.env.MONITOR_TOKEN}})).status,401);
});
test("visitor presence counts distinct approved devices with heartbeat, works with no D1 or exhausted D1, and immediately drops on expiry or kick",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});await s.ownerAction(owner,{action:"enable"});
 const guest=s.cookies(await s.form("/auth/login",{password:p,label:"Browser 1"})),headers={Cookie:guest,Origin:origin,"Content-Type":"application/json"};
 const beat=()=>s.fetch("/api/visitors/heartbeat",{method:"POST",headers,body:JSON.stringify({visitor_id:"fake-id"})});
 assert.equal((await beat()).status,401);assert.equal((await s.getOwner(owner)).online_count,0);
 const pending=(await s.getOwner(owner)).records[0];await s.ownerAction(owner,{action:"approve",id:pending.id});
 assert.equal((await s.getOwner(owner)).online_count,0);
 assert.equal((await beat()).status,200);assert.equal((await beat()).status,200);
 let d=await s.getOwner(owner);assert.equal(d.online_count,1);assert.equal(d.approved_count,1);assert.equal(d.records[0].online,true);assert.equal(d.records[0].heartbeatAt,undefined);
 assert.equal((await s.fetch("/api/admission/owner",{headers:{Cookie:guest}})).status,401);
 assert.equal((await s.fetch("/api/visitors/heartbeat",{method:"POST",headers:{...headers,Origin:"https://evil.example"},body:"{}"})).status,403);
 const stale=s.state.get("admissions");stale.records[0].heartbeatAt=Date.now()-120001;s.state.set("admissions",stale);
 assert.equal((await s.getOwner(owner)).online_count,0);
 s.env.DB={prepare(){throw Error("daily database quota exhausted");}};assert.equal((await beat()).status,200);assert.equal((await s.getOwner(owner)).online_count,1);
 await s.ownerAction(owner,{action:"revoke",id:pending.id});assert.equal((await s.getOwner(owner)).online_count,0);assert.equal((await beat()).status,401);
 assert.match(await (await s.fetch("/",{headers:{Cookie:owner}})).text(),/PRIVATE_DASHBOARD/);
});

test("owner lock shortcut is visible only in authenticated owner HTML; visitor link stays unfocusable and route remains protected",async()=>{
 const s=setup(),owner=await s.login(),p="separate visitor password";
 const actual=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 s.env.ASSETS={fetch:async()=>new Response(actual,{headers:{"Content-Type":"text/html"}})};
 const oh=await (await s.fetch("/",{headers:{Cookie:owner}})).text();
 assert.match(oh,/<a id="ownerAdminLink" class="button admin-link" href="\/admin" aria-label="Owner admin" title="Owner admin">/);
 assert.doesNotMatch(oh,/<a id="ownerAdminLink" hidden/);
 assert.match(oh,/<button id="ownerScannerOpen"[^>]+hidden[^>]+aria-haspopup="dialog"/);
 assert.match(oh,/<dialog id="ownerScannerDialog" aria-labelledby="scannerTitle"/);
 await s.ownerAction(owner,{action:"configure",ownerPassword:s.env.ADMIN_PASSWORD,visitorPassword:p});
 await s.ownerAction(owner,{action:"enable"});
 const v=s.cookies(await s.form("/auth/login",{password:p,label:"Fixture visitor"}));
 await s.ownerAction(owner,{action:"approve",id:(await s.getOwner(owner)).records[0].id});
 const vh=await (await s.fetch("/",{headers:{Cookie:v}})).text();
 assert.match(vh,/<a id="ownerAdminLink" hidden class="button admin-link" href="\/admin"/);
 assert.match(vh,/<button id="ownerScannerOpen"[^>]+hidden[^>]+aria-haspopup="dialog"/);
 assert.doesNotMatch(vh,/<dialog id="ownerScannerDialog"[^>]+\bopen(?:\s|>)/);
 assert.doesNotMatch(await (await s.fetch("/admin",{headers:{Cookie:v}})).text(),/Live audience/);
});
