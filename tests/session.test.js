import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../src/index.js";
const env={ADMIN_PASSWORD:"test-admin-password",AUTH_SECRET:"test-auth-secret-with-enough-entropy-for-unit-testing",MONITOR_TOKEN:"test-monitor-secret",ASSETS:{fetch:async()=>new Response("PRIVATE_DASHBOARD")}};
const request=(path,init={})=>new Request("https://dashboard.example"+path,init);
const login=async(path,password)=>worker.fetch(request(path,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password})}),env,{});
test("same owner password unlocks dashboard, admin and API",async()=>{
 for(const path of ["/auth/login","/auth/admin"]){
  const resp=await login(path,env.ADMIN_PASSWORD);assert.equal(resp.status,303);
  const cookie=resp.headers.get("Set-Cookie").split(";")[0];const headers={Cookie:cookie};
  const home=await worker.fetch(request("/",{headers}),env,{});assert.equal(await home.text(),"PRIVATE_DASHBOARD");assert.match(home.headers.get("Cache-Control"),/no-store/);
  const admin=await worker.fetch(request("/admin",{headers}),env,{});assert.match(await admin.text(),/Live audience/);
  const health=await worker.fetch(request("/api/health",{headers}),env,{});assert.equal(health.status,200);
 }
});
test("unauthenticated asset paths and APIs cannot reveal dashboard or market data",async()=>{
 for(const path of ["/","/index.html","/admin","/login","/anything"]){
  const res=await worker.fetch(request(path),env,{});assert.doesNotMatch(await res.text(),/PRIVATE_DASHBOARD|Live audience/);
 }
 for(const path of ["/api/health","/api/snapshot","/api/signal","/api/performance","/api/backtest","/api/visitors/stats","/api/market-result"]){
  const res=await worker.fetch(request(path),env,{});assert.equal(res.status,401);
 }
 const wrong=await login("/auth/login","wrong");assert.equal(wrong.headers.get("Set-Cookie"),null);
 const tampered=await worker.fetch(request("/api/health",{headers:{Cookie:"__Host-kalshi_session=invalid.token"}}),env,{});assert.equal(tampered.status,401);
});
test("dedicated health monitor credential is API-scoped and not an owner login",async()=>{
 const headers={Authorization:"Bearer "+env.MONITOR_TOKEN};
 assert.equal((await worker.fetch(request("/api/health",{headers}),env,{})).status,200);
 assert.equal((await worker.fetch(request("/api/visitors/stats",{headers}),env,{})).status,401);
 assert.doesNotMatch(await (await worker.fetch(request("/",{headers}),env,{})).text(),/PRIVATE_DASHBOARD/);
 const bad=await worker.fetch(request("/api/health",{headers:{Authorization:"Bearer wrong"}}),env,{});assert.equal(bad.status,401);
});
test("asset runtime invokes auth first, preview versions disabled, owner secrets required",()=>{
 const toml=fs.readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8");
 assert.match(toml,/run_worker_first = true/);assert.match(toml,/preview_urls = false/);assert.match(toml,/required = \["ADMIN_PASSWORD", "AUTH_SECRET", "MONITOR_TOKEN"\]/);
});
