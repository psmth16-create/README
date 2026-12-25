import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,verify,constants} from "node:crypto";
import {parseOwnerBrti,createOwnerBrtiReader,signBrtiRead} from "../src/owner-brti.js";
const now=1800000000000, body=(t=now,extra={})=>({data:{payload:{latest_values:{BRTI:{time:t,value:"90123.45",...extra}}}}});
const env={KALSHI_CF_BRTI_ENABLED:"true",KALSHI_CF_READ_KEY_ID:"fixture",KALSHI_CF_READ_PRIVATE_KEY:"fixture"};
test("strict documented CF schema and freshness",()=>{
 assert.equal(parseOwnerBrti(body(),now).price,90123.45);
 for(const bad of [body(now-10001),body(now+2001),body(now,{value:"nan"}),body(now,{repeatOfPreviousValue:true}),body(String(now)),{data:{error:true}},{}])assert.equal(parseOwnerBrti(bad,now),null);
});
test("disabled, visitor and missing credentials never fetch; owner requests coalesce and rate limit",async()=>{
 let clock=now,calls=0;
 const read=createOwnerBrtiReader({clock:()=>clock,signer:async()=>"signature",fetcher:async(url,opts)=>{calls++;assert.equal(url,"https://external-api-read.kalshi.com/trade-api/v2/cfbenchmarks/latest_values?id=BRTI&maxResolution=PER_SECOND");assert.equal(opts.method,"GET");assert.equal(opts.headers["KALSHI-ACCESS-KEY"],"fixture");return Response.json(body(clock));}});
 assert.equal(await read(env,false),null);assert.equal((await read({},true)).status,"DISABLED");
 assert.equal((await read({KALSHI_CF_BRTI_ENABLED:"true"},true)).status,"NO_READ_CREDENTIAL");assert.equal(calls,0);
 const [a,b]=await Promise.all([read(env,true),read(env,true)]);assert.deepEqual(a,b);assert.equal(calls,1);
 clock+=2999;assert.equal((await read(env,true)).time_ms,now);assert.equal(calls,1);
 clock++;assert.equal((await read(env,true)).time_ms,clock);assert.equal(calls,2);
 assert.equal((await read({},true)).status,"DISABLED");
});
test("429, entitlement and stale responses fail closed with backoff",async()=>{
 for(const [code,wait] of [[429,60000],[403,120000],[503,120000],[200,15000]]){
  let clock=now,calls=0;
  const read=createOwnerBrtiReader({clock:()=>clock,signer:async()=>"fixture",fetcher:async()=>{calls++;return code===200?Response.json(body(clock-11000)):new Response(null,{status:code});}});
  assert.equal((await read(env,true)).ok,false);clock+=wait-1;assert.equal((await read(env,true)).ok,false);assert.equal(calls,1);clock++;await read(env,true);assert.equal(calls,2);
 }
});
test("real read-only signature covers timestamp, GET and path without query",async()=>{
 const message=Buffer.from(String(now)+"GET/trade-api/v2/cfbenchmarks/latest_values");
 for(const type of ["ed25519","rsa"]){
  const {privateKey,publicKey}=type==="rsa"?generateKeyPairSync("rsa",{modulusLength:2048}):generateKeyPairSync("ed25519");
  const pem=privateKey.export({format:"pem",type:type==="rsa"?"pkcs1":"pkcs8"});
  const signed=Buffer.from(await signBrtiRead(pem,now),"base64");
  const options=type==="rsa"?{key:publicKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32}:publicKey;
  assert.equal(verify(type==="rsa"?"sha256":null,message,options,signed),true);
 }
});

test("public perp reference uses only documented price and source timestamp, exact product and contract units",async()=>{
 const {parseKalshiReference,createOwnerKalshiReferenceReader}=await import("../src/owner-kalshi-reference.js");
 const market={ticker:"KXBTCPERP",contract_size:"0.000100",underlying_multiplier:"1.000000",reference_price:{price:"9.0123",ts_ms:now},price:"10.0",liquidation_mark_price:{price:"11.0",ts_ms:now}};
 const parsed=parseKalshiReference({market},now);
 assert.equal(parsed.price,90123);assert.equal(parsed.kind,"KALSHI_PERPS_REFERENCE");assert.equal(parsed.resolution_usd,1);
 for(const bad of [{...market,ticker:"OTHER"},{...market,contract_size:"0.001"},{...market,underlying_multiplier:"0"},{...market,reference_price:undefined},{...market,reference_price:{price:"9.0",ts_ms:now-10001}},{...market,reference_price:{price:9,ts_ms:now}}])assert.equal(parseKalshiReference({market:bad},now),null);
 let calls=0,clock=now;const enabled={KALSHI_PUBLIC_REFERENCE_ENABLED:"true"};
 const read=createOwnerKalshiReferenceReader({clock:()=>clock,fetcher:async(url,opts)=>{calls++;assert.equal(url,"https://external-api.kalshi.com/trade-api/v2/margin/markets/KXBTCPERP");assert.equal(opts.method,"GET");assert.deepEqual(Object.keys(opts.headers),["Accept"]);return calls===1?Response.json({market}):new Response(null,{status:429});}});
 assert.equal(await read(enabled,false),null);assert.equal((await read({},true)).status,"DISABLED");assert.equal((await read({...enabled,KALSHI_CF_BRTI_ENABLED:"true"},true)).status,"DISABLED");assert.equal(calls,0);
 const [one,two]=await Promise.all([read(enabled,true),read(enabled,true)]);assert.deepEqual(one,two);assert.equal(calls,1);
 clock+=2999;assert.equal((await read(enabled,true)).price,90123);assert.equal(calls,1);
 clock++;assert.equal((await read(enabled,true)).status,"RATE_LIMIT");clock+=59999;assert.equal((await read(enabled,true)).status,"RATE_LIMIT");assert.equal(calls,2);
});


test("deployment opts into owner-authorized public reference only, never raw CF credentials",async()=>{
 const fs=await import("node:fs");
 const config=fs.readFileSync(new URL("../wrangler.toml",import.meta.url),"utf8");
 assert.match(config,/KALSHI_PUBLIC_REFERENCE_ENABLED\s*=\s*"true"/);
 assert.doesNotMatch(config,/KALSHI_CF_BRTI_ENABLED\s*=\s*"true"|KALSHI_CF_READ_PRIVATE_KEY\s*=/);
});
