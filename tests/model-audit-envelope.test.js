import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,randomBytes,createCipheriv,publicEncrypt,constants} from "node:crypto";
import {ensureCoinbaseTrial,coinbaseTrialMonitor} from "../src/coinbase-flow-trial.js";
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
 assert.equal(recovered.coinbase_trial_monitor,null);assert.equal(recovered.model_window.early_research.status,"UNKNOWN_LEGACY");
 // Actual prior v1 plaintext schema had no trial member. Reproduce that sealed envelope with fixture-only key.
 const oldKey=randomBytes(32),oldIv=randomBytes(12),oldCipher=createCipheriv("aes-256-gcm",oldKey,oldIv,{authTagLength:16});oldCipher.setAAD(Buffer.from("btc-paper-model-audit:v1:"+options.expectedKeyId));
 const oldBytes=Buffer.concat([oldCipher.update(Buffer.from(JSON.stringify({version:1,run_id:runId,checked_at:checkedAt,model_window:recovered.model_window}))),oldCipher.final()]);
 const oldLine=PREFIX+JSON.stringify({version:1,algorithm:"RSA-OAEP-SHA256+A256GCM",key_id:options.expectedKeyId,wrapped_key:publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},oldKey).toString("base64"),iv:oldIv.toString("base64"),tag:oldCipher.getAuthTag().toString("base64"),ciphertext:oldBytes.toString("base64")});oldKey.fill(0);
 assert.equal(openModelAudit(oldLine,decrypt).coinbase_trial_monitor,null);assert.equal(openModelAudit(oldLine,decrypt).model_window.result,"DOWN");assert.equal(recovered.model_window.checkpoint_forecasts,null);assert.equal(recovered.model_window.checkpoint_quotes,null);
 assert.equal(recovered.model_window.raw,undefined);assert.equal(recovered.model_window.first.raw,undefined);assert.equal(recovered.model_window.ticker,undefined);
 const at=open+3*60000+1000;
 const withFeature={...model,last:{...last,at:at+1000},early_research:{version:1,elapsed_minute:3,status:"CAPTURED",scoring_policy:"FRESH_BOOK_V1",scheduled_at:open+3*60000,snapshot_started_at:at-500,snapshot_at:at-499,decision_at:at,observed_at:at+100,baseline_forecast:"UP",technical_direction:"WAIT",model_decision:"WATCH UP",indicator_states:{roc3:"up",book:"down",unknown:"DO NOT EXPOSE"},features:{version:1,private:"DO NOT EXPOSE".repeat(10000),book:{at:at-200,up_mid:.42,down_mid:.58,up_spread:.04,down_spread:.04,raw:"DO NOT EXPOSE"},spot:{coinbase_at:at-200,kraken_at:at-300,live_strike_bps:1.234,live_spread_bps:2},candle:{at:open+3*60000,roc3_bps:1.45}}}};
 const modelId="BTC15M_PATTERN_HGB_PARTIAL_V1",checkpoint=open+3*60000;
 withFeature.checkpoint_forecasts={version:1,model:modelId,horizons:[
  {version:1,model:modelId,elapsed_minutes:3,status:"CAPTURED",source:"api.binance.us",as_of_completed_at:checkpoint,decision_ts:checkpoint/1000,captured_at:at+100,snapshot_started_at:at-500,snapshot_at:at-499,decision_captured_at:at,scheduled_at:checkpoint,direction:"UP",confidence_high:true,up_probability_estimate:.76,raw:"DO NOT EXPOSE"},
  {version:1,model:modelId,elapsed_minutes:6,status:"UNAVAILABLE",unavailable_reason:"NON_BINANCE_SOURCE",reason:"DO NOT EXPOSE"},{version:1,model:modelId,elapsed_minutes:9,status:"LATE"}]};
 const quoteSide={UP:{bid_ticks:8800,ask_ticks:9000,bid_depth:5,ask_depth:3,estimated_fee_ticks:100},DOWN:{bid_ticks:1000,ask_ticks:1200,bid_depth:3,ask_depth:5,estimated_fee_ticks:100}};
 withFeature.checkpoint_quotes={version:1,model:modelId,horizons:[
  {version:1,model:modelId,elapsed_minutes:3,status:"CAPTURED",source:"NORMALIZED_ORDER_BOOK",scheduled_at:checkpoint,snapshot_started_at:at-500,snapshot_at:at-499,decision_at:at,observed_at:at+100,book_at:at-200,sides:quoteSide,raw:"DO NOT EXPOSE"},
  {version:1,model:modelId,elapsed_minutes:6,status:"MISSING"},{version:1,model:modelId,elapsed_minutes:9,status:"LATE"}]};
 const tm=ensureCoinbaseTrial({},open-1000,true);tm.claimed=1;tm.confirmed_requests=1;tm.day="2026-12-25";tm.day_claimed=1;
 const trial=coinbaseTrialMonitor(tm,{},Date.parse(checkedAt));trial.finalized=1;trial.claimed_finalized=1;trial.flow_available=1;
 Object.assign(trial.raw,{qualified:1,completed:1,positive_net:1,bid_above_entry:1,entry_ask_ticks:4200,entry_fee_ticks:200,exit_bid_ticks:5500,exit_fee_ticks:200,stress_completed:1,stress_entry_ask_ticks:4300,stress_entry_fee_ticks:200,stress_exit_bid_ticks:5400,stress_exit_fee_ticks:200,raw:"DO NOT EXPOSE"});
 const trialOnly=PREFIX+JSON.stringify(sealModelAudit(null,{...options,trialMonitor:trial}));
 const trialDecoded=openModelAudit(trialOnly,decrypt);assert.equal(trialDecoded.model_window,null);assert.equal(trialDecoded.coinbase_trial_monitor.reservations,1);assert.equal(trialDecoded.coinbase_trial_monitor.estimated.hypothetical_net,.09);assert.equal(trialDecoded.coinbase_trial_monitor.completeness,"LOWER_BOUND_PARTIAL_OWNER_BUCKETS_AUTHORITATIVE");assert.equal(trialDecoded.coinbase_trial_monitor.raw.raw,undefined);
 assert.doesNotMatch(trialOnly,/coinbase_trial_monitor|reservations|hypothetical_net|DO NOT EXPOSE/);
 assert.throws(()=>sealModelAudit(null,{...options,trialMonitor:{...trial,reservations:193}}));
 const sealed=PREFIX+JSON.stringify(sealModelAudit(withFeature,{...options,trialMonitor:trial}));
 assert.ok(sealed.length<16000);assert.doesNotMatch(sealed,/up_mid|live_strike_bps|DO NOT EXPOSE|WATCH UP/);
 const combined=openModelAudit(sealed,decrypt),decoded=combined.model_window,feature=decoded.early_research;
 assert.equal(combined.coinbase_trial_monitor.estimated.slippage_1c_each_leg.hypothetical_net,.07);
 assert.equal(decoded.checkpoint_forecasts.horizons[0].up_probability_estimate,.76);assert.equal(decoded.checkpoint_forecasts.horizons[0].raw,undefined);assert.equal(decoded.checkpoint_forecasts.horizons[2].status,"LATE");assert.equal(decoded.checkpoint_forecasts.horizons[1].unavailable_reason,"NON_BINANCE_SOURCE");assert.equal(decoded.checkpoint_forecasts.horizons[1].reason,undefined);assert.doesNotMatch(sealed,/NON_BINANCE_SOURCE/);assert.equal(decoded.checkpoint_quotes.horizons[0].sides.UP.ask_ticks,9000);assert.equal(decoded.checkpoint_quotes.horizons[0].raw,undefined);
 assert.equal(feature.status,"CAPTURED");assert.equal(feature.features.book.up_mid,.42);assert.equal(feature.features.spot.live_strike_bps,1.234);assert.equal(feature.features.candle.roc3_bps,1.45);assert.equal(feature.indicator_states.roc3,"up");assert.equal(feature.indicator_states.book,"down");assert.equal(feature.indicator_states.unknown,undefined);assert.equal(feature.features.private,undefined);assert.equal(feature.features.book.raw,undefined);
 const changed=JSON.parse(sealed.slice(PREFIX.length));const bytes=Buffer.from(changed.ciphertext,"base64");bytes[0]^=1;changed.ciphertext=bytes.toString("base64");
 assert.throws(()=>openModelAudit(PREFIX+JSON.stringify(changed),decrypt));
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
