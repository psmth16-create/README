import test from "node:test";
import assert from "node:assert/strict";
import {isDailyD1QuotaError,retryTracking} from "../src/tracking-retry.js";
test("daily row quota exhausted is deterministic, transient errors and generic provider errors are not",()=>{
 for(const msg of ["daily D1 row read quota exhausted","D1_ERROR: Exceeded daily read quota","D1_ERROR: daily row write limit reached","SQLite daily write quota exhausted"])assert.equal(isDailyD1QuotaError(new Error(msg)),true,msg);
 for(const msg of ["D1_ERROR: database temporarily busy","D1_ERROR: rate limit exceeded","Kalshi HTTP 429","daily provider read limit exceeded","database unavailable"])assert.equal(isDailyD1QuotaError(new Error(msg)),false,msg);
});
test("stop only this deterministic failure, independent next task still executes",async()=>{
 let calls=0,writes=0,waits=[];const r=await retryTracking(async()=>{calls++;throw Error("D1_ERROR: Exceeded daily read quota");},3,{wait:async m=>waits.push(m)});
 assert.equal(r.ok,false);assert.equal(r.attempts,1);assert.equal(calls,1);assert.deepEqual(waits,[]);
 const independent=await retryTracking(async()=>++writes,3,{wait:async m=>waits.push(m)});
 assert.equal(independent.ok,true);assert.equal(writes,1);assert.equal(independent.attempts,1);
});
test("transient existing retry behavior unchanged",async()=>{
 let calls=0,waits=[];const r=await retryTracking(async()=>{if(++calls<3)throw Error("D1_ERROR: database temporarily busy");return 42;},3,{wait:async m=>waits.push(m)});
 assert.equal(r.ok,true);assert.equal(r.attempts,3);assert.equal(r.value,42);assert.deepEqual(waits,[150,300]);
 const failed=await retryTracking(async()=>{throw Error("upstream timeout");},3,{wait:async()=>{}});
 assert.equal(failed.ok,false);assert.equal(failed.attempts,3);
});
