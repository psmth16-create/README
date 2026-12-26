import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";
import {pivotDivergence,retestConfirmation,correctedStructureDiagnostics} from "../src/corrected-structure-diagnostics.js";
import {analyzeMarket} from "../src/strategy.js";
const bar=(close,time=0)=>({time,open:close,high:close+.5,low:close-.5,close,volume:100});
const mirror=cs=>cs.map(c=>({...c,open:300-c.open,high:300-c.low,low:300-c.high,close:300-c.close}));
const bull=()=>{const c=Array.from({length:36},(_,i)=>bar(i<24?125-i:102+(i-24),i*60000));c.at(-1).low=100;return c;};
test("RSI14 pivot divergence detects both directions, insufficient and non-divergent are not activations",()=>{
 const b=bull();assert.equal(pivotDivergence(b).bullish,true);assert.equal(pivotDivergence(mirror(b)).bearish,true);
 const noLower=b.map(c=>({...c}));noLower.at(-1).low=101.9;assert.equal(pivotDivergence(noLower).bullish,false);assert.equal(pivotDivergence(mirror(noLower)).bearish,false);
 assert.equal(pivotDivergence(b.slice(-24)).bullish,false);assert.equal(pivotDivergence(mirror(b.slice(-24))).bearish,false);
});
test("retest previous breakout excludes breakout candle; touch and hold required, symmetric",()=>{
 const a=Array.from({length:10},(_,i)=>bar(100,i*60000)),p={...bar(102,600000),open:100,low:99.8},last={...bar(102.5,660000),open:102,low:100.4};
 const up=[...a,p,last];assert.deepEqual(retestConfirmation(up),{upRetest:true,downRetest:false});assert.deepEqual(retestConfirmation(mirror(up)),{upRetest:false,downRetest:true});
 assert.equal(retestConfirmation([...a,p,{...last,low:101.5}]).upRetest,false);
 assert.equal(retestConfirmation([...a,p,{...last,close:100.4}]).upRetest,false);
 assert.equal(retestConfirmation([...a,{...p,close:100.4},last]).upRetest,false);
 assert.equal(retestConfirmation(mirror([...a,p,{...last,low:101.5}])).downRetest,false);
 assert.equal(retestConfirmation(up.slice(1)).upRetest,false);
});
test("corrected retest is observational, legacy remains inactive; malformed, stale or incomplete inputs unavailable",()=>{
 const a=Array.from({length:358},(_,i)=>bar(100,i*60000)),p={...bar(102,358*60000),open:100,low:99.8},last={...bar(102.5,359*60000),open:102,low:100.4};
 const c=[...a,p,last],now=360*60000,market={ticker:"KXBTC15M-FIXTURE",open_time:new Date(now-180000).toISOString(),close_time:new Date(now+720000).toISOString(),floor_strike:100};
 const up=analyzeMarket({candles:c,market,now}),dn=analyzeMarket({candles:mirror(c),market:{...market,floor_strike:200},now});
 assert.equal(up.metrics.up_retest,false);assert.equal(dn.metrics.down_retest,false);
 assert.equal(up.corrected_structure_diagnostics.retest.upRetest,true);assert.equal(dn.corrected_structure_diagnostics.retest.downRetest,true);
 for(const x of [up,dn]){assert.equal(x.corrected_structure_diagnostics.mode,"OBSERVATIONAL_RESEARCH_ONLY");assert.equal(x.corrected_structure_diagnostics.executable,false);assert.equal(x.executable,false);assert.match(x.corrected_structure_diagnostics.legacy_status,/UNREACHABLE/);}
 assert.equal(correctedStructureDiagnostics(c.slice(-37),now).available,false);
 assert.equal(correctedStructureDiagnostics(c,now+180000).available,false);
 assert.equal(correctedStructureDiagnostics([...c.slice(0,-1),{...last,time:last.time+60000}],now).available,false);
 assert.equal(correctedStructureDiagnostics([...c.slice(0,-2),last],now).available,false);
 const source=readFile(new URL("../src/strategy.js",import.meta.url),"utf8");
 return source.then(s=>{assert.equal((s.match(/correctedStructureDiagnostics\(/g)||[]).length,1);assert.match(s,/return \{corrected_structure_diagnostics:correctedStructureDiagnostics\(clean,now\),direction,setup,forecast/);});
});
