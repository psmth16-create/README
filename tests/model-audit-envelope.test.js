import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync} from "node:crypto";
import {auditKeyId,sealModelAudit,openModelAudit,MONITOR_AUDIT_PUBLIC_KEY,MONITOR_AUDIT_KEY_ID,PREFIX} from "../scripts/model-audit-envelope.mjs";
const open=Date.parse("2026-12-25T21:00:00Z"),close=open+900000,checkedAt=new Date(close+60000).toISOString(),runId="123456789";
const first={at:open,forecast:"UP",strategy:"UP",decision:"BUY UP",entry_gate:"ELIGIBLE_QUOTE",flip:"NO_FLIP",source_validity:"INPUTS_AVAILABLE",raw:"DO NOT PUBLISH"};
const last={at:open+60000,forecast:"DOWN",strategy:"WAIT",decision:"WATCH DOWN",entry_gate:"NO_DIRECTION_FLIP",flip:"CONFIRMED_DOWN",source_validity:"INPUTS_AVAILABLE"};
const model={open_at:open,close_at:close,verified_at:close+1,result:"DOWN",samples:2,first,last,first_directional_forecast:first,first_sampled_buy:first,first_forecast_opposite:last,first_buy_invalidated:last,raw:"DO NOT PUBLISH",ticker:"PRIVATE TICKER"};
test("production public key fingerprint and private audit envelope safe authenticated round trip",()=>{
 assert.equal(auditKeyId(MONITOR_AUDIT_PUBLIC_KEY),MONITOR_AUDIT_KEY_ID);
 const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:3072});
 const options={publicKey,expectedKeyId:auditKeyId(publicKey),runId,checkedAt},decrypt={privateKey,expectedRunId:runId};
 const e=sealModelAudit(model,options),line=PREFIX+JSON.stringify(e);
 assert.deepEqual(Object.keys(e).sort(),["version","algorithm","key_id","wrapped_key","iv","tag","ciphertext"].sort());
 assert.doesNotMatch(line,/BUY UP|WATCH DOWN|PRIVATE TICKER|DO NOT PUBLISH|ELIGIBLE_QUOTE/);
 const recovered=openModelAudit(line,decrypt);
 assert.equal(recovered.model_window.first.decision,"BUY UP");assert.equal(recovered.model_window.first_buy_invalidated.flip,"CONFIRMED_DOWN");
 assert.equal(recovered.model_window.raw,undefined);assert.equal(recovered.model_window.first.raw,undefined);assert.equal(recovered.model_window.ticker,undefined);
 assert.notEqual(sealModelAudit(model,options).iv,e.iv);
 for(const k of ["ciphertext","tag","iv","wrapped_key"]){
  const bytes=Buffer.from(e[k],"base64");bytes[0]^=1;
  assert.throws(()=>openModelAudit(PREFIX+JSON.stringify({...e,[k]:bytes.toString("base64")}),decrypt));
 }
 assert.throws(()=>openModelAudit(line,{...decrypt,expectedRunId:"987"}));
 assert.throws(()=>openModelAudit(PREFIX+JSON.stringify({...e,key_id:"0".repeat(64)}),decrypt));
 const other=generateKeyPairSync("rsa",{modulusLength:3072});assert.throws(()=>openModelAudit(line,{...decrypt,privateKey:other.privateKey}));
 assert.throws(()=>sealModelAudit(model,{...options,expectedKeyId:"0".repeat(64)}));
 assert.throws(()=>sealModelAudit(model,{...options,checkedAt:new Date(open).toISOString()}));
 assert.throws(()=>sealModelAudit(null,options));
 assert.throws(()=>openModelAudit(PREFIX+"a".repeat(17000),decrypt));
});
