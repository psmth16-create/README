import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const env={
 SITE_PASSWORD:"test-site-password",
 ADMIN_PASSWORD:"test-admin-password",
 AUTH_SECRET:"test-auth-secret-with-enough-entropy-for-unit-testing"
};

test("site login creates a valid session cookie accepted by protected API routes",async()=>{
 const loginRequest=new Request("https://dashboard.example/auth/login",{
  method:"POST",
  headers:{"Content-Type":"application/x-www-form-urlencoded"},
  body:new URLSearchParams({password:env.SITE_PASSWORD})
 });
 const loginResponse=await worker.fetch(loginRequest,env,{});
 assert.equal(loginResponse.status,303);
 const setCookie=loginResponse.headers.get("Set-Cookie");
 assert.match(setCookie,/__Host-kalshi_session=/);
 const cookie=setCookie.split(";")[0];
 const healthRequest=new Request("https://dashboard.example/api/health",{headers:{Cookie:cookie}});
 const healthResponse=await worker.fetch(healthRequest,env,{});
 assert.equal(healthResponse.status,200);
 const health=await healthResponse.json();
 assert.equal(health.ok,true);
});

test("public health API remains available without a valid session",async()=>{
 const request=new Request("https://dashboard.example/api/health",{
  headers:{Cookie:"__Host-kalshi_session=invalid.token"}
 });
 const response=await worker.fetch(request,env,{});
 assert.equal(response.status,200);
 const health=await response.json();
 assert.equal(health.ok,true);
});
