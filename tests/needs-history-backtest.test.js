import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {requiresFreshHistory,determineFreshHistory} from "../scripts/needs-history-backtest.mjs";
const before="a".repeat(40),after="b".repeat(40),push={event:"push",before,after};
test("skip network history only for explicit presentation-only file set",()=>{
 const paths=["public/index.html","public/rain-glass.webm","tests/dashboard-ui.test.js"];
 assert.equal(requiresFreshHistory({...push,changedPaths:paths}),false);
 for(const path of ["src/index.js","src/strategy.js","src/trade-decision.js","src/owner-brti.js","src/us-research-parameters.json","scripts/early-entry-backtest.mjs","wrangler.toml","package.json",".github/workflows/deploy.yml","public/vendor/library.js","tests/strategy.test.js","unknown"]){
  assert.equal(requiresFreshHistory({...push,changedPaths:[...paths,path]}),true,path);
 }
 for(const bad of [{event:"schedule"},{event:"workflow_dispatch"},{before:"0".repeat(40)},{after:before},{before:"invalid"},{changedPaths:[]},{changedPaths:null}]){
  assert.equal(requiresFreshHistory({...push,changedPaths:paths,...bad}),true);
 }
});
test("Git change detection requires ancestor and complete NUL-delimited local diff; unknown cases fail closed",()=>{
 const calls=[];
 const git=(_cmd,args)=>{calls.push(args);return args[0]==="diff"?"public/index.html\0tests/dashboard-ui.test.js\0":"";};
 assert.equal(determineFreshHistory({...push,runGit:git}),false);
 assert.deepEqual(calls,[["merge-base","--is-ancestor",before,after],["diff","--name-only","--no-renames","-z",before,after]]);
 for(const output of ["","public/index.html","public/index.html\0src/strategy.js\0","public/index.html\0\0"]){
  assert.equal(determineFreshHistory({...push,runGit:(_cmd,args)=>args[0]==="diff"?output:""}),true);
 }
 assert.equal(determineFreshHistory({...push,runGit:()=>{throw new Error("missing commit");}}),true);
 assert.equal(determineFreshHistory({event:"workflow_dispatch",runGit:()=>{throw new Error("must not need git");}}),true);
});
test("deploy and routine monitor retain entire deterministic suite; network history gate remains on source/manual/schedule",()=>{
 const load=p=>readFileSync(new URL("../.github/workflows/"+p,import.meta.url),"utf8");
 const deploy=load("deploy.yml"),historical=load("historical-backtest.yml"),health=load("health-monitor.yml"),pr=load("test-pr.yml");
 assert.match(deploy,/fetch-depth: 0/);assert.match(deploy,/run: npm test/);
 assert.match(deploy,/if: \$\{\{ steps\.history_gate\.outputs\.required == 'true' \}\}\s+run: npm run backtest:early/);
 assert.ok(deploy.indexOf("run: npm test")<deploy.indexOf("run: npm run backtest:early"));
 assert.match(deploy,/workflow_dispatch:/);assert.match(deploy,/cron: "10 0 \* \* \*"/);
 assert.doesNotMatch(historical,/\n  push:/);assert.match(historical,/cron: "17 \*\/6 \* \* \*"/);assert.match(historical,/workflow_dispatch:/);assert.match(historical,/run: npm test/);assert.match(historical,/run: npm run backtest:early/);
 assert.match(health,/cron: "\*\/15 \* \* \* \*"/);assert.match(health,/run: npm test/);assert.match(health,/run: node scripts\/production-health-check\.mjs/);assert.doesNotMatch(health,/npm run backtest:early/);
 assert.match(pr,/run: npm test/);
});
