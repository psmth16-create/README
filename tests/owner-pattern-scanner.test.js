import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import artifact from '../src/pattern-model-v1.json' with {type:'json'};
import {evaluatePattern,patternFeatures,predictPattern,classifyPattern} from '../src/pattern-inference.mjs';
import {evaluateSnapshotPatternCheckpoint,ownerPatternScanner,publicPatternCandles,PATTERN_MODEL_ID} from '../src/owner-pattern-scanner.js';
import {binanceCompletedRow} from '../src/completed-minute-candles.js';
import extraArtifact from '../src/pattern-model-continuous-v1.json' with {type:'json'};
import {evaluatePattern as continuousEvaluate,patternFeatures as continuousFeatures} from '../src/continuous-pattern-inference.mjs';
import {currentMinutePattern,CONTINUOUS_PATTERN_ID} from '../src/owner-pattern-scanner.js';
const extraVectors=JSON.parse(fs.readFileSync(new URL('./fixtures/pattern/continuous-vectors-v1.json',import.meta.url)));
const vectors=JSON.parse(fs.readFileSync(new URL('./fixtures/pattern/pattern-portable-v1.json',import.meta.url)));
const source='Binance BTCUSDT 1-minute klines via api.binance.us',MIN=60000,iso=t=>new Date(t).toISOString();
const stamp=(v)=>v.market.open_ts*1000+v.elapsed*MIN;
function snapshot(v,at=stamp(v)+1000){const checkpoint=stamp(v);return {snapshot_status:'LIVE',snapshot_stale:false,snapshot_started_at:iso(at-500),timestamp:iso(at-499),kalshi:{ok:true,market:{ticker:v.market.ticker,open_time:iso(v.market.open_ts*1000),close_time:iso(v.market.close_ts*1000),floor_strike:v.market.strike}},candles:{ok:true,source,latest_completed_at:iso(checkpoint),series:structuredClone(v.candles)},signal:{direction:'WAIT',paper_entry:{eligible:false,direction:null,decision_at:at-100}}};}
const sha=path=>createHash('sha256').update(fs.readFileSync(new URL(path,import.meta.url))).digest('hex');
test('frozen model and inference exact original hashes, nine Python vector feature/probability parity, fail closed',()=>{
 assert.equal(sha('../src/pattern-model-v1.json'),'5d2e6b26204fe8927343bd25a4b102f684d6ea0cc4e41d2a7bf2cf35741a26c0');assert.equal(sha('../src/pattern-inference.mjs'),'9a5f5ec2b9ad558a928b1b1fc6310a774c7c04dad2a520db7d96d2bf5933cbc3');assert.equal(sha('./fixtures/pattern/pattern-portable-v1.json'),'459534e340161e92c7e5219ea1489ef67e99239efbc879291180fad26935bc74');assert.deepEqual(artifact.models,vectors.models);assert.equal(vectors.vectors.length,9);
 for(const v of vectors.vectors){const model=artifact.models[v.elapsed],ms=stamp(v),at=ms+1000,features=patternFeatures(v.candles,v.elapsed,v.market.strike,model.features);features.forEach((x,i)=>assert.ok(Math.abs(x-v.expected_features[i])/Math.max(1,Math.abs(v.expected_features[i]))<2e-10));const probability=predictPattern(model,features);assert.ok(Math.abs(probability-v.expected_up_probability)<1e-12);
  const s=snapshot(v,at),r=evaluateSnapshotPatternCheckpoint(s,v.elapsed,at);assert.equal(r.available,true);assert.equal(r.model,PATTERN_MODEL_ID);assert.equal(r.executable,false);assert.equal(r.direction,v.classifier_direction);assert.equal(r.confidence_high,v.expected_high_confidence);assert.equal(r.as_of_completed_at,ms);assert.equal(r.decision_ts,ms/1000);assert.equal(r.captured_at,at);assert.equal(r.snapshot_started_at,at-500);assert.equal(r.decision_captured_at,at-100);assert.equal(r.latest_checkpoint,true);assert.ok(Math.abs(r.up_probability_estimate-probability)<1e-12);
  const raw={...s};delete raw.snapshot_status;assert.equal(evaluateSnapshotPatternCheckpoint(raw,v.elapsed,at).available,true);
  const broken=[{...s,snapshot_status:'STALE'},{...s,snapshot_stale:true},{...s,snapshot_started_at:iso(ms-1)},{...s,timestamp:iso(at+1)},{...s,candles:{...s.candles,source:'Kraken'}},{...s,candles:{...s.candles,latest_completed_at:iso(ms-MIN)}},{...s,candles:{...s.candles,series:s.candles.series.slice(1)}},{...s,candles:{...s.candles,series:[...s.candles.series,s.candles.series[0]]}},{...s,kalshi:{...s.kalshi,market:{...s.kalshi.market,ticker:'OTHER'}}}];
  const missing=structuredClone(s);delete missing.candles.series[10].takerQuoteVolume;broken.push(missing);const invalid=structuredClone(s);invalid.candles.series[10].takerQuoteVolume=invalid.candles.series[10].quoteVolume+1;broken.push(invalid);
  for(const x of broken)assert.equal(evaluateSnapshotPatternCheckpoint(x,v.elapsed,at).available,false);assert.equal(evaluateSnapshotPatternCheckpoint(s,v.elapsed,at+11000).available,false);assert.equal(evaluateSnapshotPatternCheckpoint(s,v.elapsed,v.market.close_ts*1000).available,false);
  const future={...v.candles.at(-1),time:ms,open:99e6,high:100e6,low:98e6,close:99e6,quoteVolume:99e9,takerQuoteVolume:99e9};const later=ms+MIN+1000;const l=snapshot(v,later);l.candles.latest_completed_at=iso(ms+MIN);l.candles.series.push(future);const f=evaluateSnapshotPatternCheckpoint(l,v.elapsed,later);assert.equal(f.available,true);assert.equal(f.latest_checkpoint,false);assert.equal(f.up_probability_estimate,r.up_probability_estimate);
  assert.equal(ownerPatternScanner(s,at).checkpoints.find(x=>x.elapsed_minutes===v.elapsed).up_probability_estimate,r.up_probability_estimate);const changed=ownerPatternScanner(missing,at);assert.equal(changed.checkpoints.find(x=>x.elapsed_minutes===v.elapsed).available,false);
 }
 assert.deepEqual(classifyPattern(artifact.models['3'],.5),{direction:'NEUTRAL',confidence_high:false,estimate:.5});
});
test('source adapter retains validated quote and taker-buy quote only, never vetoes old OHLCV or leaks raw optional fields',()=>{
 const t=stamp(vectors.vectors[0])-MIN,base=[t,'100','102','98','101','2',t+59999],full=[...base,'201','2','1','101'];const row=binanceCompletedRow(full);assert.equal(row.quoteVolume,201);assert.equal(row.takerQuoteVolume,101);
 for(const extra of [['201','2','1','202'],['-1','2','1','0'],[' ','2','1','0'],['201','2','1',''],['201','2','1',true]])assert.deepEqual(binanceCompletedRow([...base,...extra]),binanceCompletedRow(base));
 const stripped=publicPatternCandles({source,series:[Object.freeze(row),binanceCompletedRow(base)]});assert.equal(stripped.series[0].quoteVolume,undefined);assert.equal(stripped.series[0].takerQuoteVolume,undefined);assert.equal(row.quoteVolume,201);assert.deepEqual(stripped.series[0],binanceCompletedRow(base));
});
test('historical checkpoint denominators, selected coverage and current checkpoint fail-closed visibility',()=>{
 const v=vectors.vectors.find(x=>x.elapsed===9),at=stamp(v)+1000,s=snapshot(v,at),r=ownerPatternScanner(s,at);assert.equal(r.model,PATTERN_MODEL_ID);assert.equal(r.checkpoint_elapsed,9);assert.equal(r.executable,false);assert.equal(r.checkpoints.length,3);assert.deepEqual(r.checkpoints.map(x=>[x.historical.selected.correct,x.historical.selected.total,x.historical.all.correct,x.historical.all.total]),[[714,859,4251,6586],[799,860,4640,6586],[1539,1619,5082,6586]]);
 const invalid=structuredClone(s);delete invalid.candles.series.at(-1).quoteVolume;const bad=ownerPatternScanner(invalid,at);assert.equal(bad.available,false);assert.equal(bad.checkpoint_elapsed,9);assert.equal(bad.checkpoints[2].available,false);
 const pending=ownerPatternScanner(snapshot(v,v.market.open_ts*1000+1000),v.market.open_ts*1000+1000);assert.equal(pending.checkpoint_elapsed,null);assert.ok(pending.checkpoints.every(c=>!c.available));
});

test('actual Worker owner snapshot gets model from same Binance.US response, monitor excludes projection and optional raw fields',async()=>{
 const v=vectors.vectors[0],checkpoint=stamp(v),now=checkpoint+5000,originalNow=Date.now,originalFetch=globalThis.fetch;Date.now=()=>now;
 const counters={binanceCandles:0,existingResearchCandles:0,spot:0,market:0,book:0,other:0};
 const rawByTime=new Map(v.candles.map(c=>[c.time,c])),rawRows=Array.from({length:360},(_,i)=>{const t=checkpoint-(359-i)*MIN,c=rawByTime.get(t)||{time:t,open:81250,high:81260,low:81240,close:81251,volume:.01,quoteVolume:812.51,takerQuoteVolume:400};return [t,String(c.open),String(c.high),String(c.low),String(c.close),String(c.volume),t+59999,String(c.quoteVolume),1,'0.001',String(c.takerQuoteVolume),'0'];});
 globalThis.fetch=async url=>{const u=new URL(String(url));
  if(u.hostname==='api.binance.us'&&u.pathname==='/api/v3/klines'){if(u.searchParams.has('startTime'))counters.existingResearchCandles++;else counters.binanceCandles++;return Response.json(rawRows);}
  if(u.hostname==='api.kraken.com'&&u.pathname.includes('/OHLC'))return Response.json({result:{XXBTZUSD:rawRows.map(r=>[r[0]/1000,r[1],r[2],r[3],r[4],r[4],r[5],1]),last:1}});
  if(u.hostname==='api.binance.us'&&u.pathname.includes('/ticker/price')){counters.spot++;return Response.json({price:String(v.market.strike)});}
  if(u.hostname==='api.coinbase.com'){counters.spot++;return Response.json({data:{amount:String(v.market.strike)}});}
  if(u.hostname==='api.kraken.com'&&u.pathname.includes('/Ticker')){counters.spot++;return Response.json({result:{XXBTZUSD:{c:[String(v.market.strike)]}}});}
  if(u.hostname==='external-api.kalshi.com'&&u.pathname.endsWith('/markets')){counters.market++;return Response.json({markets:[{ticker:v.market.ticker,status:'active',open_time:iso(v.market.open_ts*1000),close_time:iso(v.market.close_ts*1000),floor_strike:v.market.strike,yes_bid_dollars:.49,yes_ask_dollars:.51,no_bid_dollars:.49,no_ask_dollars:.51}]});}
  if(u.hostname==='external-api.kalshi.com'&&u.pathname.endsWith('/orderbook')){counters.book++;return Response.json({orderbook_fp:{yes_dollars:[[.49,100]],no_dollars:[[.49,100]]}});}
  if(u.hostname==='external-api.kalshi.com'&&u.pathname.endsWith('/candlesticks'))return Response.json({candlesticks:[]});
  counters.other++;return new Response('Unexpected offline fixture URL',{status:404});};
 try{const {default:worker}=await import('../src/index.js?owner-pattern-worker-test');const env={ADMIN_PASSWORD:'synthetic-owner-password',AUTH_SECRET:'synthetic-owner-secret-long',MONITOR_TOKEN:'synthetic-monitor-token'};const base='https://dashboard.test';
  const login=await worker.fetch(new Request(base+'/auth/admin',{method:'POST',headers:{Origin:base,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.ADMIN_PASSWORD})}),env,{});assert.equal(login.status,303);const cookie=login.headers.get('Set-Cookie').split(';')[0];
  const response=await worker.fetch(new Request(base+'/api/snapshot',{headers:{Cookie:cookie}}),env,{});assert.equal(response.status,200);const data=await response.json();assert.equal(data.snapshot_status,'LIVE');assert.equal(data.owner_pattern_scanner.model,PATTERN_MODEL_ID);assert.equal(data.owner_pattern_scanner.checkpoints[0].available,true);assert.ok(Math.abs(data.owner_pattern_scanner.checkpoints[0].up_probability_estimate-v.expected_up_probability)<1e-12);assert.equal(data.owner_pattern_scanner.checkpoints[1].status,'WAIT_FOR_WINDOW');assert.ok(data.candles.series.every(c=>c.quoteVolume===undefined&&c.takerQuoteVolume===undefined));assert.equal(counters.binanceCandles,1);assert.equal(counters.existingResearchCandles,1);assert.equal(counters.other,0);
  const monitor=await worker.fetch(new Request(base+'/api/snapshot',{headers:{Authorization:'Bearer '+env.MONITOR_TOKEN}}),env,{});assert.equal(monitor.status,200);const md=await monitor.json();assert.equal(md.owner_pattern_scanner,undefined);assert.ok(md.candles.series.every(c=>c.quoteVolume===undefined&&c.takerQuoteVolume===undefined));assert.equal(counters.binanceCandles,1);
  const signal=await worker.fetch(new Request(base+'/api/signal',{headers:{Cookie:cookie}}),env,{});assert.equal((await signal.json()).owner_pattern_scanner,undefined);assert.equal(counters.binanceCandles,1);
 }finally{Date.now=originalNow;globalThis.fetch=originalFetch;}
});

test('all 14 separate latest-minute frozen models use exact Python parity and never substitute an older minute',()=>{
 const combined={...artifact,id:CONTINUOUS_PATTERN_ID,models:{...artifact.models,...extraArtifact.models}};
 assert.equal(sha('../src/pattern-model-continuous-v1.json'),'0c5dd3343c784e01cd7d7f71eecbe53fd4326cbdee80ffb3e7ffb2fc0f0e0dff');assert.equal(sha('../src/continuous-pattern-inference.mjs'),'3462f9063f18adf229bb5ca077944cbf331511bc1cbc80b48fb08256714e3653');assert.equal(sha('./fixtures/pattern/continuous-vectors-v1.json'),'e345d3e1fbe7aebea204ffaa593ae545835511935cac5e4f03ef8febcee62293');
 const all=[...vectors.vectors,...extraVectors.vectors];
 assert.equal(all.length,43);assert.deepEqual([...new Set(all.map(x=>x.elapsed))].sort((a,b)=>a-b),Array.from({length:14},(_,i)=>i+1));
 for(const [e,m] of Object.entries(extraArtifact.models)){assert.equal(m.python_artifact_sha256,extraVectors.models[e].python_artifact_sha256);assert.equal(m.model_name,extraVectors.models[e].model_name);}
 let opposing=0;
 for(const v of all){
  const at=stamp(v)+1000,s=snapshot(v,at),m=combined.models[v.elapsed],f=continuousFeatures(v.candles,v.elapsed,v.market.strike,m.features);
  assert.equal(f.length,64);f.forEach((x,i)=>assert.ok(Math.abs(x-v.expected_features[i])/Math.max(1,Math.abs(v.expected_features[i]))<2e-10));
  const output=continuousEvaluate({artifact:combined,elapsed:v.elapsed,market:v.market,candles:v.candles,source:'api.binance.us',asOfMs:at});
  assert.ok(Math.abs(output.up_probability_estimate-v.expected_up_probability)<1e-12);
  const r=currentMinutePattern(s,at);assert.equal(r.model,CONTINUOUS_PATTERN_ID);assert.equal(r.elapsed_minutes,v.elapsed);assert.equal(r.available,true);assert.equal(r.direction,v.classifier_direction);assert.equal(r.executable,false);assert.equal(r.confidence_high,v.expected_high_confidence);assert.equal(r.as_of_completed_at,stamp(v));assert.ok(Math.abs(r.up_probability_estimate-v.expected_up_probability)<1e-12);assert.equal(r.historical.all.total,6586);
  if(Math.sign(v.candles.at(-1).close-v.candles[61].open)===-Math.sign(r.up_probability_estimate-.5))opposing++;
  const broken=structuredClone(s);delete broken.candles.series.at(-1).takerQuoteVolume;assert.equal(currentMinutePattern(broken,at).available,false);
  assert.equal(currentMinutePattern({...s,snapshot_stale:true},at).available,false);assert.equal(currentMinutePattern({...s,candles:{...s.candles,source:'Kraken'}},at).available,false);
  assert.equal(currentMinutePattern({...s,snapshot_started_at:iso(stamp(v)-1)},at).available,false);
  const next=stamp(v)+MIN+1000;const later=snapshot(v,next);assert.equal(currentMinutePattern(later,next).available,false);
  const before=v.market.open_ts*1000+1000;assert.equal(currentMinutePattern(snapshot(v,before),before).status,'WAIT_FOR_WINDOW');
 }
 assert.ok(opposing>0,'Independent settlement model can disagree with same-source opening direction');
 const seven=extraVectors.vectors.find(v=>v.case==='DOWN_DISAGREES_OPEN'),boundary=stamp(seven)+MIN,old=snapshot(seven,boundary-1000);assert.equal(currentMinutePattern(old,boundary-1000).available,true);assert.equal(currentMinutePattern(old,boundary+1000).unavailable_code,'CHECKPOINT_BOUNDARY');

});
