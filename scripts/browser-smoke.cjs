// Deterministic, offline browser-render watchdog. NEVER reaches real providers or private data.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../public");
const origin = "http://fixture.test";

function fixtureMarket(now) {
  // Production market validation requires exact integer-second contract boundaries.
  now=Math.floor(now/1000)*1000;
  return { ticker:"KXBTC15M-FIXTURE-01", open_time:new Date(now-240_000).toISOString(),
    close_time:new Date(now+660_000).toISOString(), floor_strike:90_000, title:"Synthetic test contract",
    yes_bid_dollars:.59,yes_ask_dollars:.62,no_bid_dollars:.38,no_ask_dollars:.41 };
}
const book = {yes_bids_top:[[.59,100]],yes_asks_top:[[.62,100]],no_bids_top:[[.38,100]],no_asks_top:[[.41,100]]};
function coreSnapshot(market) {
  const now=Date.now();
  return {timestamp:new Date(now).toISOString(),request_received_ms:now,server_time_ms:now,snapshot_age_ms:0,snapshot_stale:false,
    kalshi:{ok:true,market,orderbook:book},coinbase:{ok:true,price:90123,observed_at:new Date(now).toISOString()},
    kraken:{ok:true,price:90120,observed_at:new Date(now).toISOString()},binance:{ok:true,price:90121,observed_at:new Date(now).toISOString()},
    candles:{ok:true,series:Array.from({length:40},(_,i)=>({time:now-(41-i)*60_000,open:90100+i,high:90105+i,low:90095+i,close:90101+i,volume:2})),source:"Synthetic offline fixture"},
    signal:{direction:"UP",paper_entry:{eligible:true,direction:"UP",ask:.62,decision_at:now,max_ask:.71,ask_depth:100},forecast:{bias:"UP",reason:"Synthetic aligned test setup"},metrics:{}}};
}
async function launch() {
  // CI uses the exact browser installed by pinned Playwright. A local executable override
  // permits equivalent smoke on a constrained developer computer, not used in CI.
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  return chromium.launch({headless:true,timeout:20_000,...(executablePath?{executablePath,args:["--no-sandbox","--disable-dev-shm-usage","--single-process","--no-zygote"]}:{})});
}
async function captureVisual(page,name){
 const dir=process.env.BROWSER_SMOKE_SCREENSHOT_DIR;
 if(!dir)return;
 fs.mkdirSync(dir,{recursive:true});
 await page.screenshot({path:path.join(dir,name+".png"),animations:"disabled",caret:"hide"});
}
// Compare precisely the same approved layout with and without the new CSS,
// using one actual rendered document and only synthetic fixture data.
async function compareSilverVisual(page,name){
  const result=await page.evaluate(()=>{
    const style=[...document.querySelectorAll("style")].find(x=>x.textContent.includes("/* SMOKED SILVER —"));
    const text=style.textContent,from=text.indexOf("/* SMOKED SILVER —"),to=text.indexOf("/* END SMOKED SILVER */")+"/* END SMOKED SILVER */".length;
    const old=text.slice(0,from)+text.slice(to);
    const selectors=[".top",".market-summary .simple-grid",".kalshi-chart",".practice-ticket","#ownerAdminLink","#advancedToggle","#simpleDirection","#simpleAction","#signalDirection","#chartBuyUp","#chartBuyDown","#manualBuyUp","#manualBuyDown","#manualQuantity","#manualOpenTrade","#ownerVolatilityToggle","#countdown"];
    const measure=()=>Object.fromEntries(selectors.map(key=>{const el=document.querySelector(key);if(!el)return [key,null];const r=el.getBoundingClientRect(),c=getComputedStyle(el);return [key,{display:c.display,visibility:c.visibility,x:r.x,y:r.y,w:r.width,h:r.height,background:c.backgroundImage,color:c.color}];}));
    const after=measure(),rainAfter=Number(getComputedStyle(document.querySelector("#rainGlass")).opacity);
    style.textContent=old;const before=measure(),rainBefore=Number(getComputedStyle(document.querySelector("#rainGlass")).opacity);
    style.textContent=text;
    return {before,after,rainBefore,rainAfter};
  });
  for(const [key,after] of Object.entries(result.after)){
    const before=result.before[key];assert.equal(after?.display,before?.display,key+" display changed");assert.equal(after?.visibility,before?.visibility,key+" visibility changed");
    if(after)for(const coord of ["x","y","w","h"])assert.ok(Math.abs(after[coord]-before[coord])<.6,key+" "+coord+" moved: "+before[coord]+" -> "+after[coord]);
  }
  for(const key of [".top",".market-summary .simple-grid",".kalshi-chart",".practice-ticket"])assert.notEqual(result.before[key].background,result.after[key].background,key+" material didn't change");
  assert.ok(result.rainAfter>=result.rainBefore*2,"rain visibility not materially improved");
  const ratio=(a,b)=>{const L=rgb=>rgb.match(/\w\w/g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);return (Math.max(L(a),L(b))+.05)/(Math.min(L(a),L(b))+.05);};
  for(const [fg,bg] of [["e1e5e8","4a5056"],["d0d5da","4a5056"],["8ef4c9","4a5056"],["ffb0b8","4a5056"],["ffffff","454b51"],["10171c","b2bac0"]])assert.ok(ratio(fg,bg)>=4.5,`Contrast ${fg}/${bg} below 4.5:1`);
  if(process.env.BROWSER_SMOKE_SCREENSHOT_DIR){
    await page.evaluate(()=>{const video=document.querySelector("#rainGlass");video.pause();});
    await captureVisual(page,name+"-after");
    await page.evaluate(()=>{const style=[...document.querySelectorAll("style")].find(x=>x.textContent.includes("/* SMOKED SILVER —"));window.__visualSmokeOriginal=style.textContent;window.__visualSmokeStyle=style;style.textContent=style.textContent.replace(/\/\* SMOKED SILVER —[\s\S]*?\/\* END SMOKED SILVER \*\//,"");});
    await captureVisual(page,name+"-before");
    await page.evaluate(()=>{window.__visualSmokeStyle.textContent=window.__visualSmokeOriginal;delete window.__visualSmokeStyle;delete window.__visualSmokeOriginal;document.querySelector("#rainGlass").play().catch(()=>{});});
  }
  console.log(JSON.stringify({fixture:name,visualComparison:"PASS",unchangedControls:Object.keys(result.after).length,rainOpacityBefore:result.rainBefore,rainOpacityAfter:result.rainAfter}));
}
async function authVisualScenario(){
 const {accessLogin,waitingPage}=await import("../src/visitor-admission.js");
 const {default:worker}=await import("../src/index.js");
 const {ensureCoinbaseTrial,coinbaseTrialMonitor}=await import("../src/coinbase-flow-trial.js");
 // Actual templates and owner authorization, only an ephemeral synthetic test password.
 const fixtureReport={ok:true,gap_minutes:0,fresh_book_summary:{contracts:5,settled_contracts:5,pending_contracts:0,void_contracts:0,no_entry:5,technical_withdrawals:0,technical_reversals:0,blocked_correct:0,blocked_contracts:0},summary:{settled_contracts:5},indicator_outcomes_v1:{start_at:new Date(1700000000000).toISOString(),finalized:5,captured:3,missing:1,late:1,unverified:0,indicators:{roc3:{input_only:false,by_direction:{UP:{correct:2,wrong:0,calls:2},DOWN:{correct:0,wrong:1,calls:1}},accuracy:2/3,coverage:3/5,neutral:0,conflict:0,unavailable:0,paired_midpoint:{indicator_correct:2,midpoint_correct:1,calls:3}}}}};
 const metricAll={correct:2,wrong:1,calls:3,accuracy:2/3,coverage:.6,by_direction:{UP:{correct:2,wrong:0,accuracy:1},DOWN:{correct:0,wrong:1,accuracy:0}}};
 const metricSelected={correct:1,wrong:0,calls:1,accuracy:1,coverage:.2,by_direction:{UP:{correct:1,wrong:0,accuracy:1},DOWN:{correct:0,wrong:0,accuracy:null}}};
 fixtureReport.checkpoint_forecasts_v1={model:"BTC15M_PATTERN_HGB_PARTIAL_V1",start_at:new Date(1700000000000).toISOString(),horizons:[{elapsed_minutes:3,remaining_minutes:12,finalized:5,captured:3,neutral:0,missing:1,late:1,unavailable:0,unverified:0,all:metricAll,selected:metricSelected}]};
 const quoteExample={forecast_calls:3,quoted:2,mean_ask:.65,mean_estimated_unit_cost:.665,total_estimated_cost:1.33,estimated_fees:.03,hypothetical_net:-.33,net_roi:-.33/1.33,gross_at_most_1_1:0,after_fee_at_most_1_1:1};
 fixtureReport.checkpoint_quote_attribution_v1={start_at:new Date(1700000000000).toISOString(),horizons:[{remaining_minutes:12,finalized:5,captured:3,missing:1,late:1,unavailable:0,unverified:0,all:quoteExample,selected:quoteExample}],repricing:[{earlier_elapsed_minutes:3,later_elapsed_minutes:6,all:{forecast_calls:3,paired:2,earlier_cheaper:1,equal:0,earlier_more_expensive:1,mean_earlier_ask:.5,mean_later_ask:.55,mean_later_minus_earlier_ask:.05},selected:{forecast_calls:3,paired:2,earlier_cheaper:1,equal:0,earlier_more_expensive:1,mean_earlier_ask:.5,mean_later_ask:.55,mean_later_minus_earlier_ask:.05}}]};
 const policyMetric={entries:2,correct:1,wrong:1,accuracy:.5,coverage:.4,total_estimated_cost:1.32,estimated_fees:.04,hypothetical_net:-.32,net_roi:-.32/1.32};
 fixtureReport.checkpoint_policy_v1={policy:"EARLIEST_HIGH_12_9_COST80_V1",start_at:new Date(1700000000000).toISOString(),finalized:5,no_entry:3,...policyMetric,by_direction:{UP:{entries:1,correct:0,wrong:1,accuracy:0,coverage:.2,total_estimated_cost:.8,estimated_fees:.02,hypothetical_net:-.8,net_roi:-1},DOWN:{entries:1,correct:1,wrong:0,accuracy:1,coverage:.2,total_estimated_cost:.52,estimated_fees:.02,hypothetical_net:.48,net_roi:.48/.52}},slippage_1c_same_sample:{hypothetical_net:-.34,net_roi:-.34/1.34},considered_by_checkpoint:[{remaining_minutes:12,considered:5,selected:1,counts:{SELECTED:1,COST_ABOVE_80:2,FORECAST_MISSING:2}},{remaining_minutes:9,considered:4,selected:1,counts:{SELECTED:1,NOT_HIGH:3,NOT_CONSIDERED_AFTER_ENTRY:1}}],observed_pre_d1_benchmark:{entries:0,correct:0,wrong:0,accuracy:null,coverage:0,total_estimated_cost:null,estimated_fees:null,hypothetical_net:null,net_roi:null,statuses:{NO_OBSERVED_ELIGIBLE_SIGNAL:4,UNVERIFIED_FIRST_SIGNAL:1,OBSERVED_ELIGIBLE_QUOTE:0}}};
 fixtureReport.coinbase_flow_trial_v1={id:"CB_BTCUSD_FLOW_2M_TRIAL_V1",status:"COLLECTING",reservations:1,max_per_utc_day:96,max_total:192};
 const fixtureTrial=ensureCoinbaseTrial({},Date.now(),true),fixtureMonitor=coinbaseTrialMonitor(fixtureTrial,{},Date.now());
 let legacyTape=false;
 const env={ADMIN_PASSWORD:"offline-visual-fixture-only",AUTH_SECRET:"offline-visual-fixture-secret-long-enough",MONITOR_TOKEN:"offline-scoped-monitor-fixture",
  VISITOR_ADMISSIONS:{idFromName:()=>0,get:()=>({fetch:async()=>Response.json({ok:true,status:"approved"})})},
  PAPER_DECISION_TAPE:{idFromName:()=>0,get:()=>({fetch:async url=>{if(new URL(url).pathname==="/health")return Response.json({ok:true,status:"EMPTY",coinbase_trial_monitor:fixtureMonitor});const report=structuredClone(fixtureReport);if(legacyTape){delete report.indicator_outcomes_v1;delete report.checkpoint_forecasts_v1;delete report.checkpoint_quote_attribution_v1;delete report.checkpoint_policy_v1;delete report.coinbase_flow_trial_v1;}return Response.json(report);}})}};
 const login=await worker.fetch(new Request(origin+"/auth/admin",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password:env.ADMIN_PASSWORD})}),env,{});
 assert.equal(login.status,303);
 const cookie=login.headers.get("Set-Cookie")?.split(";")[0];assert.ok(cookie);
 const admin=await worker.fetch(new Request(origin+"/admin",{headers:{Cookie:cookie}}),env,{});assert.equal(admin.status,200);
 const visitor=await worker.fetch(new Request(origin+"/auth/login",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password:"offline-visitor-fixture-only"})}),env,{});assert.equal(visitor.status,303);
 const visitorCookie=visitor.headers.get("Set-Cookie")?.split(";")[0];assert.ok(visitorCookie);
 const trialReport=await worker.fetch(new Request(origin+"/api/paper-tape",{headers:{Cookie:cookie}}),env,{});assert.equal(trialReport.status,200);assert.equal((await trialReport.json()).coinbase_flow_trial_v1.reservations,1);
 const ownerHealth=await worker.fetch(new Request(origin+"/api/health",{headers:{Cookie:cookie}}),env,{});assert.equal(ownerHealth.status,200);assert.equal((await ownerHealth.json()).paper_tape.coinbase_trial_monitor.id,"CB_BTCUSD_FLOW_2M_TRIAL_V1");
 const monitorHealth=await worker.fetch(new Request(origin+"/api/health",{headers:{Authorization:"Bearer "+env.MONITOR_TOKEN}}),env,{});assert.equal(monitorHealth.status,200);assert.equal((await monitorHealth.json()).paper_tape.coinbase_trial_monitor.completeness,"LOWER_BOUND_PARTIAL_OWNER_BUCKETS_AUTHORITATIVE");
 const visitorHealth=await worker.fetch(new Request(origin+"/api/health",{headers:{Cookie:visitorCookie}}),env,{});assert.equal(visitorHealth.status,403);assert.doesNotMatch(await visitorHealth.text(),/coinbase_trial_monitor|CB_BTCUSD/);
 const anonymousHealth=await worker.fetch(new Request(origin+"/api/health"),env,{});assert.equal(anonymousHealth.status,401);assert.doesNotMatch(await anonymousHealth.text(),/coinbase_trial_monitor|CB_BTCUSD/);
 const anonymousTrialReport=await worker.fetch(new Request(origin+"/api/paper-tape"),env,{});assert.equal(anonymousTrialReport.status,401);assert.doesNotMatch(await anonymousTrialReport.text(),/coinbase_flow_trial_v1/);
 const denied=await worker.fetch(new Request(origin+"/api/paper-tape",{headers:{Cookie:visitorCookie}}),env,{});assert.equal(denied.status,401);assert.doesNotMatch(await denied.text(),/indicator_outcomes_v1|checkpoint_forecasts_v1|checkpoint_quote_attribution_v1|checkpoint_policy_v1|coinbase_flow_trial_v1|roc3/);
 const visitorAdmin=await worker.fetch(new Request(origin+"/admin",{headers:{Cookie:visitorCookie}}),env,{});assert.doesNotMatch(await visitorAdmin.text(),/Official \+3-minute indicator outcomes|Recent pattern checkpoint forecasts/);
 const pages={"/pending":await waitingPage().text(),"/owner-login":await accessLogin(true).text(),"/visitor-login":await accessLogin(false,"",200,true).text(),"/owner-console":await admin.text()};
 const browser=await launch();
 try{
  const context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:"block"});
  const page=await context.newPage();page.setDefaultTimeout(8000);const errors=[],outside=[];
  page.on("pageerror",e=>errors.push(String(e.message||e)));
  await context.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin){outside.push(url.hostname);return route.abort();}
   if(pages[url.pathname])return route.fulfill({contentType:"text/html",body:pages[url.pathname]});
   if(url.pathname==="/api/paper-tape"){const report=await worker.fetch(new Request(origin+url.pathname,{headers:{Cookie:cookie}}),env,{});return route.fulfill({status:report.status,contentType:"application/json",body:await report.text()});}
   if(url.pathname.startsWith("/api/"))return route.fulfill({json:{ok:false,error:"Offline visual fixture"}});
   return route.fulfill({status:404,body:""});
  });
  for(const viewport of [{width:1366,height:768},{width:390,height:844}]){
   await page.setViewportSize(viewport);
   for(const [route,name] of [["/owner-login","owner-login"],["/visitor-login","visitor-login"],["/owner-console","owner-console"],["/pending","pending"]]){
    legacyTape=false;
    await page.goto(origin+route,{waitUntil:"domcontentloaded"});
    await page.waitForFunction(()=>document.querySelector("main"));
    const view=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,backdrop:getComputedStyle(document.body).backgroundImage,card:getComputedStyle(document.querySelector("main .panel")||document.querySelector("main")).backgroundImage}));
    assert.ok(view.width<=view.viewport+2,name+" horizontal overflow");assert.match(view.backdrop,/radial-gradient/);assert.match(view.card,/linear-gradient/);
    if(name==="owner-console"){
     assert.equal(await page.getByRole("heading",{name:"Owner console",exact:true}).count(),1);assert.equal(await page.locator("#admissionConfig").count(),1);assert.doesNotMatch(await page.locator("main").textContent(),/CB_BTCUSD_FLOW_2M_TRIAL_V1|coinbase_flow_trial_v1/);
     await page.locator("#tapeDetails > summary").click();
     const table=page.locator("#indicatorOutcomeRows");
     await page.waitForFunction(()=>document.querySelector("#indicatorOutcomeRows tr"));
     assert.deepEqual(await table.locator("tr").first().locator("td").allTextContents(),["roc3","2/2 · 100.0% · small n","0/1 · 0.0% · small n","66.7% / 60.0%","0 / 0 / 0","2 / 1 (3 matched)"]);
     assert.deepEqual(await table.locator("xpath=..").locator("th").allTextContents(),["Indicator","UP correct/total · rate","DOWN correct/total · rate","Accuracy / coverage","Flat / both / N/A","Paired right: indicator / midpoint"]);
     assert.doesNotMatch(await table.textContent(),/net|profit|\$/i);
     assert.match(await page.locator("#indicatorOutcomeStatus").textContent(),/5 finalized observed windows · 3 captured \/ 1 missing \/ 1 late \/ 0 unverified/);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),"expanded indicator table does not overflow page");
     const pattern=page.locator("#checkpointForecastResults");
     assert.match(await page.locator("#checkpointForecastStatus").textContent(),/Current model BTC15M_PATTERN_HGB_PARTIAL_V1.*separate from historical testing/);
     assert.match(await pattern.textContent(),/12m remaining · 5 finalized observed windows/);
     assert.match(await pattern.textContent(),/All directional forecasts: 2 right \/ 1 wrong \(66\.7%\) · 60\.0% coverage.*UP 2\/0 \(100\.0%\) · DOWN 0\/1 \(0\.0%\)/);
     assert.match(await pattern.textContent(),/High-confidence selected: 1 right \/ 0 wrong \(100\.0%\) · 20\.0% coverage/);
     assert.doesNotMatch(await pattern.textContent(),/net|profit|\$/i);
     await page.getByText("Checkpoint quote quality and hypothetical cost · no actual fills",{exact:true}).click();
     const quote=page.locator("#checkpointQuoteResults");
     assert.match(await quote.textContent(),/12m remaining · 3\/5 verified quote samples/);
     assert.match(await quote.textContent(),/hypothetical net −\$0\.330 · net ROI -24\.8% · ≤1\.1× payout: 0 before fees \/ 1 after estimated fees/);
     assert.match(await quote.textContent(),/12m → 9m remaining · same earlier side/);
     assert.match(await quote.textContent(),/1 earlier cheaper \/ 0 equal \/ 1 earlier dearer/);
     const policy=page.locator("#checkpointPolicyResults");
     assert.match(await page.locator("#checkpointPolicyStatus").textContent(),/EARLIEST_HIGH_12_9_COST80_V1.*not promoted/);
     assert.match(await policy.textContent(),/5 finalized observed windows · 2 hypothetical one-unit choices · 3 no entry/);
     assert.match(await policy.textContent(),/Fixed hypothesis: 2 entries · 1 right \/ 1 wrong \(50\.0%\) · 40\.0% coverage · total estimated cost \$1\.320 · fees \$0\.040 · hypothetical net −\$0\.320 · aggregate net ROI -24\.2%/);
     assert.match(await policy.textContent(),/1¢ extra cost on the same choices: −\$0\.340 hypothetical net · -25\.4% net ROI · no re-selection/);
     assert.match(await policy.textContent(),/9m remaining · 4 considered \/ 1 chosen.*not considered after entry 1/);
     assert.match(await policy.textContent(),/Separate observed pre-D1 quote benchmark \(not fills\): 0 entries/);
     legacyTape=true;await page.locator("#refreshTape").click();
     await page.waitForFunction(()=>document.querySelector("#indicatorOutcomeStatus").textContent.includes("has not started"));
     assert.equal(await table.locator("tr").count(),0);assert.doesNotMatch(await page.locator("#indicatorOutcomeStatus").textContent(),/undefined|NaN|unavailable/i);assert.match(await page.locator("#checkpointForecastStatus").textContent(),/has not started/);assert.equal(await pattern.locator("p").count(),0);assert.match(await page.locator("#checkpointQuoteStatus").textContent(),/has not started/);assert.equal(await quote.locator("p").count(),0);assert.match(await page.locator("#checkpointPolicyStatus").textContent(),/has not started/);assert.equal(await policy.locator("p").count(),0);
    }
    else if(name==="pending")assert.equal(await page.getByRole("heading",{name:"Waiting for owner approval"}).count(),1);
    else{const form=page.locator("form");assert.equal(await form.getAttribute("action"),name==="owner-login"?"/auth/admin":"/auth/login");assert.equal(await page.locator('input[name="password"][type="password"][required]').count(),1);assert.match(await page.locator("button").first().evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);}
    if(name==="visitor-login"){assert.equal(await page.getByRole("link",{name:"Owner sign in",exact:true}).getAttribute("href"),"/admin");assert.match(await page.getByRole("link",{name:"Owner sign in",exact:true}).evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);}
    await captureVisual(page,name+"-"+viewport.width);
   }
  }
  assert.deepEqual(errors,[],"auth template page errors");assert.deepEqual(outside,[],"auth template external request");
  console.log(JSON.stringify({fixture:"actual owner and visitor password pages + owner console",status:"PASS",desktop:true,mobile:true,zeroProviderRequests:true}));
 }finally{await browser.close();}
}
async function scenario(owner, viewport) {
  const browser=await launch();
  try{
    const context=await browser.newContext({viewport,serviceWorkers:"block"});
    const page=await context.newPage();page.setDefaultTimeout(15_000);
    const market=fixtureMarket(Date.now());
    function withResearch(d){if(owner){const ts=Math.floor(Date.parse(market.close_time)/1000)-720;d.experimental_price_forecast={model:"INDEPENDENT_PRICE_FORECAST_V1",mode:"FORECAST_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"AVAILABLE",available:true,ticker:market.ticker,decision_ts:ts,direction:"DOWN",estimated_model_confidence:.63,reason:"Synthetic research"};d.experimental_volatility_research={model:"BINANCE_US_TECHNICAL_VOLATILITY_DIAGNOSTICS_V1",mode:"DESCRIPTIVE_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"AVAILABLE",available:true,ticker:market.ticker,decision_ts:ts,normal_down:true,regime:"NORMAL",technical_direction:"DOWN",executable:false};d.experimental_late_preview={model:"LATE_5M_ENTRY_CONVERSION_V1",mode:"OWNER_PAPER_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"WAIT_FOR_WINDOW",available:false,executable:false,ticker:market.ticker,decision_ts:Math.floor(Date.parse(market.close_time)/1000)-300,forecast:null,confidence:null,all_high:null,cost_cap_80:null};d.owner_indicator_states={version:1,status:"AVAILABLE",ticker:market.ticker,decision_at:Date.now(),states:{ema1:"up",ema3:"down",ema5:"neutral",ema15:"conflict",rsi1:"up",rsi5:"neutral",macd:"up",roc3:"up",volume:"neutral",atr:"neutral",book:"up",feeds:"down"}};d.signal.research_candidate={model:"BINANCE_US_BOTH_12M_20261225_V1",mode:"SHADOW_ONLY",status:"EXPLORATORY_CANDIDATE",available:true,eligible:true,direction:"DOWN",decision_ts:ts,down:{ask:.41},reason:"Synthetic research"};}return d;}
    let finalStatus="determined",resultChecks=0;
    let coreMode="good",coreReads=0,refReads=0,indicatorReads=0;
    const pageErrors=[],coreQueries=[],outboundProviders=[];
    page.on("pageerror",error=>pageErrors.push(String(error.message||error)));
    await context.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin){
        // Block every nonfixture request, including external fonts. Any market endpoint attempt is a regression.
        if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(url.hostname))outboundProviders.push(url.hostname);
        return route.abort();
      }
      if(url.pathname==="/api/snapshot"){
        coreReads++;coreQueries.push(url.search);
        if(coreMode==="processed-delay"){const d=withResearch(coreSnapshot(market)),started=d.request_received_ms;await new Promise(resolve=>setTimeout(resolve,5200));d.server_time_ms=Date.now();d.snapshot_age_ms=d.server_time_ms-started;return route.fulfill({json:d});}
        if(coreMode==="stall"){await new Promise(resolve=>setTimeout(resolve,6500));return route.fulfill({status:502,body:"{}"}).catch(()=>{});}
        if(coreMode==="flip-invalidated"){const d=coreSnapshot(market),reason="Kalshi reversed from UP to DOWN on a completed minute; BTC movement and current quote agree. Opposite entries are invalidated. This is not an automatic BUY.";d.signal={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No live UP or DOWN entry setup is available."},forecast:{bias:"UP",live_bias:"DOWN",reason:"Full-window spot proxy still UP",up_timeframes:3,down_timeframes:1},market_flip:{status:"CONFIRMED",confirmed_direction:"DOWN",reason},reasons:[reason,"Provisional UP setup"],metrics:{up_early:{eligible:false,reason:"Requires 5m/15m bullish alignment and volume."}}};return route.fulfill({json:d});}
        if(coreMode==="neutral-eligible"){const d=coreSnapshot(market);d.signal.forecast={bias:"NEUTRAL",reason:"Mixed higher-timeframe evidence",up_timeframes:2,down_timeframes:2,directional_lean:{direction:"DOWN",basis:"UNCONFIRMED_CONTEXT_ONLY",reason:"Synthetic unconfirmed lean"}};return route.fulfill({json:d});}
        if(coreMode==="watch-down-forecast"||coreMode==="watch-down-pressure"){const d=coreSnapshot(market);d.signal={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No live entry setup."},forecast:{bias:"DOWN",reason:"Strict DOWN proxy",...(coreMode==="watch-down-pressure"?{live_bias:"DOWN",live_pressure:"Synthetic sell pressure"}:{})},reasons:["No setup passed directional and momentum checks."],metrics:{down_early:{eligible:false,reason:"Generic requirements"}},entry_path_diagnostics:{DOWN:{DEVELOPING:{passed:false,checks:{"price below EMA9":true,"bearish 1m body":false,"close in lower 45%":true,"volume ≥0.65×":false}},EARLY:{passed:false,checks:{"volume ≥0.85×":false}}}}};return route.fulfill({json:d});}
        if(coreMode==="neutral"){const d=coreSnapshot(market);d.signal={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No confirmed technical setup"},forecast:{bias:"NEUTRAL",reason:"Mixed technical evidence"},metrics:{}};return route.fulfill({json:d});}
        if(coreMode==="research-disabled"){const d=withResearch(coreSnapshot(market));delete d.experimental_volatility_research;return route.fulfill({json:d});}
        if(coreMode==="experimental-unavailable"){const d=withResearch(coreSnapshot(market));d.experimental_price_forecast={...d.experimental_price_forecast,status:"UNAVAILABLE",available:false,direction:null,estimated_model_confidence:null,reason:"Exact Binance.US completed candle source unavailable."};return route.fulfill({json:d});}
        if(coreMode==="experimental-wrong-ticker"){const d=withResearch(coreSnapshot(market));d.experimental_price_forecast.ticker="KXBTC15M-PREVIOUS";return route.fulfill({json:d});}
        if(coreMode==="no-book"){
          const d=coreSnapshot(market);d.kalshi.orderbook=null;
          d.signal.paper_entry={eligible:false,reason:"No verified book."};
          return route.fulfill({json:d});
        }
        if(coreMode==="explicit-stale"){const d=coreSnapshot(market);d.snapshot_stale=true;d.kalshi.ok=false;d.kalshi.orderbook=null;return route.fulfill({json:d});}
        return route.fulfill({json:withResearch(coreSnapshot(market))});
      }
      if(url.pathname==="/api/market-result"&&url.searchParams.get("ticker")==="KXBTC15M-FIXTURE-01"){
        resultChecks++;
        return route.fulfill({json:{ok:true,ticker:"KXBTC15M-FIXTURE-01",status:finalStatus,result:"yes"}});
      }
      if(url.pathname==="/api/chart-reference"){
        refReads++;if(!owner)return route.fulfill({status:403,json:{ok:false}});
        const now=Date.now();
        return route.fulfill({json:{ok:true,request_received_ms:now,server_time_ms:now,kalshi_reference:{ok:true,kind:"KALSHI_PERPS_REFERENCE",symbol:"BRTI",price:90124+refReads,time_ms:now,resolution_usd:1}}});
      }
      if(url.pathname==="/api/paper-tape"&&url.searchParams.get("section")==="indicator-outcomes"){
        indicatorReads++;if(!owner)return route.fulfill({status:401,json:{ok:false}});
        return route.fulfill({json:{ok:true,indicator_outcomes_v1:{version:1,status:"FORWARD_ONLY",as_of:new Date().toISOString(),finalized:6,captured:4,indicators:{ema1:{by_direction:{UP:{correct:3,wrong:1,calls:4},DOWN:{correct:0,wrong:0,calls:0}}},ema3:{by_direction:{DOWN:{correct:1,wrong:1,calls:2}}}}}}});
      }
      if(url.pathname==="/api/performance"&&owner){const now=new Date().toISOString();return route.fulfill({json:{ok:true,generated_at:now,stale:false,summary:{},forecasts:[],calls:[{ticker:"KXBTC15M-TEST-WIN",time:now,status:"RESOLVED",direction:"UP",won:1,entry_ask:.62,net_pnl_per_contract:.36},{ticker:"KXBTC15M-TEST-LOSS",time:now,status:"RESOLVED",direction:"DOWN",won:0,entry_ask:.41,net_pnl_per_contract:-.43},{ticker:"KXBTC15M-TEST-PENDING",time:now,status:"PENDING",direction:"UP",won:null,entry_ask:.62}]}});}
      if(url.pathname.startsWith("/api/"))return route.fulfill({json:{ok:false}});
      const file=path.resolve(root,url.pathname==="/"? "index.html":url.pathname.slice(1));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
      if(url.pathname==="/"){
        let body=fs.readFileSync(file,"utf8");
        if(owner)body=body.replace("<head>",'<head><meta name="btc-owner-chart-reference" content="enabled">').replace('id="ownerAdminLink" hidden','id="ownerAdminLink"');
        return route.fulfill({contentType:"text/html",body});
      }
      return route.fulfill({path:file});
    });
    await page.goto(origin+"/",{waitUntil:"domcontentloaded"});
    const lock=page.locator("#ownerAdminLink");
    if(owner){assert.equal(await page.getByRole("link",{name:"Owner admin",exact:true}).count(),1);assert.equal(await lock.getAttribute("href"),"/admin");assert.equal(await lock.getAttribute("title"),"Owner admin");const box=await lock.boundingBox();assert.ok(box&&box.width>=40&&box.height>=40);await lock.focus();assert.equal(await lock.evaluate(el=>el.matches(":focus-visible")&&getComputedStyle(el).outlineStyle==="solid"),true);}
    else{assert.equal(await page.getByRole("link",{name:"Owner admin",exact:true}).count(),0);assert.equal(await lock.isHidden(),true);}
    const expected=owner?"Now · reference":"Now · proxy";
    await page.waitForFunction(expected=>document.querySelector("#chartNowLabel").textContent===expected,expected);
    await page.waitForFunction(()=>!document.querySelector("#chartBuyUp").disabled);
    assert.equal(await page.locator("#latePreviewLine").isHidden(),true);assert.equal(await page.locator("#latePreviewMeta").textContent(),"");
    if(owner){
      await page.evaluate(()=>{const now=Math.floor(Date.now()/1000)*1000,end=now+240000,m={ticker:"KXBTC15M-LATE-FIXTURE",open_time:new Date(end-900000).toISOString(),close_time:new Date(end).toISOString()},c={side:"DOWN",confidence:.87,ask:.74,estimated_fee:.02,estimated_cost:.76};renderLatePreview({model:"LATE_5M_ENTRY_CONVERSION_V1",mode:"OWNER_PAPER_RESEARCH_ONLY",source:"Binance.US BTCUSDT",ticker:m.ticker,decision_ts:(end-300000)/1000,status:"AVAILABLE",available:true,executable:false,forecast:"DOWN",confidence:.87,all_high:c,cost_cap_80:c},m,{owner:true,fresh:true,now});});
      assert.match(await page.locator("#latePreviewLine").textContent(),/DOWN · both cohorts match/);assert.match(await page.locator("#latePreviewMeta").textContent(),/not live/);assert.match(await page.locator("#latePreviewLine").getAttribute("title"),/Not current price, BUY/);
      await page.evaluate(()=>renderLatePreview(null,null,{fresh:false}));assert.equal(await page.locator("#latePreviewLine").isHidden(),true);
    }
    // The historic renderer exception was caught by refresh(), so pageerror alone would miss it.
    assert.equal(await page.locator("#signalDirection").textContent(),"ENTER NOW");
    assert.equal(await page.locator("#simpleAction").textContent(),"BUY UP");
    if(owner){assert.match(await page.locator("#ownerVolatilityLine").textContent(),/Normal-vol DOWN research · MATCH · history 81\.8%/);assert.equal(await page.locator("#simpleDirection").textContent(),"DOWN");assert.match(await page.locator("#forecastHint").textContent(),/Experimental research · fixed 12m/);assert.equal(await page.locator("#experimentalPriceLine").isHidden(),true);assert.match(await page.locator("#experimentalPriceMeta").textContent(),/As of.*score 0.63 uncal.*not live/);assert.equal(await page.locator("#strictForecastReference").textContent(),"Strict reference · UP");assert.equal(await page.locator("#forecastWorkspaceTitle").textContent(),"Strict forecast reference");assert.match(await page.locator("#researchCandidateText").textContent(),/Experimental paper candidate · DOWN · fixed 12m hypothetical ask/);assert.equal(await page.locator("#researchCandidateDisclosureHint").isVisible(),true);}else{assert.equal(await page.locator("#ownerVolatilityLine").isHidden(),true);assert.equal(await page.locator("#experimentalPriceLine").isHidden(),true);assert.equal(await page.locator("#experimentalPriceMeta").isHidden(),true);assert.equal(await page.locator("#strictForecastReference").isHidden(),true);assert.equal(await page.locator("#latePreviewLine").isHidden(),true);assert.equal(await page.locator("#researchCandidate").evaluate(el=>el.hidden),true);assert.equal(await page.locator("#researchCandidateDisclosureHint").isHidden(),true);}
    const scanner=page.locator("#ownerScannerOpen"),dialog=page.locator("#ownerScannerDialog");
    if(owner){
      assert.equal(await scanner.isVisible(),true);assert.equal(await scanner.getAttribute("aria-haspopup"),"dialog");
      await scanner.click();assert.equal(await dialog.isVisible(),true);assert.match(await page.locator("#scannerIndependentStatus").textContent(),/Independent scanner model.*Frozen research · live unproven/);assert.equal(await page.locator("#scannerActionHero").isHidden(),true);assert.equal(await page.locator("#scannerStatus").textContent(),"Ready to scan");assert.match(await page.locator("#scannerTicker").textContent(),/FIXTURE/);assert.equal(await page.locator("#scannerTarget").textContent(),"$90,000.00");
      await page.waitForFunction(()=>document.querySelector("#scannerScore").textContent==="50.0%");assert.match(await page.locator("#scannerScoreScope").textContent(),/1\/2 correct · latest reported paper calls/);
      const positions=await page.evaluate(()=>manualTrades.length);
      const scannerReads=await page.evaluate(()=>{const fetch0=window.fetch;const calls=[];window.fetch=(...args)=>{calls.push(String(args[0]));return fetch0(...args)};try{document.querySelector("#scannerNow").click();return calls;}finally{window.fetch=fetch0;}});assert.deepEqual(scannerReads,["/api/paper-tape?section=indicator-outcomes"],"explicit scan may read only the bounded aggregate history once");
      await page.getByRole("button",{name:/Scan now/}).click();assert.equal(await page.locator("#scannerStatus").textContent(),"Snapshot scanned");assert.equal(await page.locator("#scannerForecast").textContent(),"UP");assert.equal(await page.locator("#scannerEntry").textContent(),"BUY UP");assert.match(await page.locator("#scannerEntryHint").textContent(),/Eligible now at 62.0¢ · max 71.0¢ · no order/);assert.match(await page.locator("#scannerNextCheck").textContent(),/Decision as of.*CT/);assert.match(await page.locator("#scannerActionHero").textContent(),/EXISTING STRATEGY · PAPER REFERENCE/);assert.ok(await page.evaluate(()=>!!(document.querySelector("#scannerActionHero").compareDocumentPosition(document.querySelector("#scannerOrb"))&Node.DOCUMENT_POSITION_FOLLOWING)));assert.ok(await dialog.evaluate(el=>el.scrollTop<=1),"scanner action must lead without scrolling");assert.ok(await page.locator("#scannerTitle").evaluate(el=>{const panel=document.querySelector("#ownerScannerDialog").getBoundingClientRect(),title=el.getBoundingClientRect();return title.top>=panel.top&&title.bottom<=panel.bottom;}),"scanner title clipped");assert.equal(await page.evaluate(()=>manualTrades.length),positions,"scan must not simulate a fill");
      await page.waitForFunction(()=>document.querySelector("#scannerIndicatorHistoryStatus").textContent.includes("4/6 finalized"));assert.equal(indicatorReads,1);assert.equal(await page.locator("#scannerIndicatorRows tr").count(),22);assert.match(await page.locator("#scannerIndicatorStatus").textContent(),/12\/22 current states verified/);assert.match(await page.locator("#scannerIndicatorRows tr").first().textContent(),/EMA 1mUP3\/4 · 75.0% · small n/);assert.match(await page.locator("#scannerIndicatorRows tr").filter({hasText:"Volume"}).textContent(),/Input ready.*Input only/);assert.match(await page.locator("#scannerIndicatorRows tr").filter({hasText:"EMA 15m"}).textContent(),/Conflict/);assert.equal(await page.locator("#scannerPatternCheckpoints .scanner-pattern-card").count(),3);assert.match(await page.locator("#scannerIndicatorDetails").textContent(),/not live odds or profit/);assert.equal(await page.locator("#scannerIndicatorDetails a").getAttribute("href"),"/admin#indicatorOutcomeStatus");
      await page.locator("#scannerIndicatorDetails summary").click();await page.waitForFunction(()=>{const row=document.querySelector("#scannerIndicatorRows tr").getBoundingClientRect(),panel=document.querySelector("#ownerScannerDialog").getBoundingClientRect();return row.top>=panel.top&&row.bottom<=panel.bottom;});await captureVisual(page,"scanner-indicators-desktop");await page.locator("#scannerIndicatorDetails summary").click();await page.evaluate(()=>document.querySelector("#ownerScannerDialog").scrollTop=0);
      await captureVisual(page,"scanner-owner-desktop");await page.setViewportSize({width:390,height:844});const bounds=await dialog.boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=390&&bounds.y+bounds.height<=844);assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2));await captureVisual(page,"scanner-owner-mobile");await page.locator("#scannerIndicatorDetails summary").click();assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2));await page.waitForFunction(()=>{const row=document.querySelector("#scannerIndicatorRows tr").getBoundingClientRect(),panel=document.querySelector("#ownerScannerDialog").getBoundingClientRect();return row.top>=panel.top&&row.bottom<=panel.bottom;});await captureVisual(page,"scanner-indicators-mobile");await page.locator("#scannerIndicatorDetails summary").click();await page.emulateMedia({reducedMotion:"reduce"});assert.equal(await page.locator(".scanner-orbit").evaluate(el=>getComputedStyle(el).animationName),"none");await page.emulateMedia({reducedMotion:"no-preference"});await page.setViewportSize(viewport);
      coreMode="neutral";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerEntry").textContent==="NO ENTRY"&&document.querySelector("#scannerForecast").textContent==="UNCLEAR");assert.match(await page.locator("#scannerReason").textContent(),/No confirmed technical setup/);assert.match(await page.locator("#scannerEntryHint").textContent(),/Wait · No confirmed technical setup/);assert.match(await page.locator("#scannerNextCheck").textContent(),/Next check: Next verified snapshot/);
      coreMode="flip-invalidated";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerEntryHint").textContent.includes("Confirmed reversal invalidated"));assert.equal(await page.locator("#scannerEntry").textContent(),"NO ENTRY");
      coreMode="explicit-stale";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerStatus").textContent==="Data unavailable");assert.equal(await page.locator("#scannerEntry").textContent(),"NO ENTRY");assert.equal(await page.locator("#scannerTarget").textContent(),"—");assert.equal(await page.locator("#scannerForecast").textContent(),"—");assert.match(await page.locator("#scannerEntryHint").textContent(),/Wait for fresh verified/);assert.match(await page.locator("#scannerNextCheck").textContent(),/next verified snapshot/);assert.equal(await page.locator("#scannerIndicatorRows td[data-state=unavailable]").count(),22);assert.match(await page.locator("#scannerIndicatorRows tr").first().textContent(),/Unavailable3\/4 · 75.0% · small n/);assert.equal(indicatorReads,1);await captureVisual(page,"scanner-owner-stale");
      coreMode="good";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerEntry").textContent==="BUY UP");await page.keyboard.press("Escape");assert.equal(await dialog.isHidden(),true);assert.equal(await scanner.evaluate(el=>document.activeElement===el),true);
    }else{assert.equal(await scanner.isHidden(),true);await scanner.evaluate(el=>el.click());assert.equal(await dialog.isHidden(),true);assert.equal(await page.locator("#scannerScore").textContent(),"—");assert.equal(indicatorReads,0);}
    if(owner){
      coreMode="experimental-unavailable";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#experimentalPriceMeta").textContent.includes("Exact Binance.US source unavailable"));assert.equal(await page.locator("#simpleDirection").textContent(),"UP");assert.match(await page.locator("#forecastHint").textContent(),/Strict reference/);assert.equal(await page.locator("#simpleAction").textContent(),"BUY UP");assert.equal(await page.locator("#signalDirection").textContent(),"ENTER NOW");
      coreMode="experimental-wrong-ticker";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#experimentalPriceMeta").textContent==="No verified fixed-window reading");assert.equal(await page.locator("#simpleDirection").textContent(),"UP");assert.match(await page.locator("#forecastHint").textContent(),/Strict reference/);assert.equal(await page.locator("#strictForecastReference").isHidden(),true);
      coreMode="good";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#simpleDirection").textContent==="DOWN");await page.evaluate(()=>renderSimpleOverview({}, {}, window.latestExitReport||{}));assert.equal(await page.locator("#simpleDirection").textContent(),"DOWN");assert.equal(await page.locator("#strictForecastReference").textContent(),"Strict reference · UP");assert.equal(await page.locator("#signalDirection").textContent(),"ENTER NOW");
    }else{assert.equal(await page.locator("#simpleDirection").textContent(),"UP");assert.equal(await page.locator("#strictForecastReference").isHidden(),true);assert.equal(await page.locator("#forecastWorkspaceTitle").textContent(),"15-minute forecast");}
    const studySwitch=page.getByRole("switch",{name:"Normal-vol DOWN research display on this device"});
    if(owner){
      assert.equal(await studySwitch.isVisible(),true);assert.equal(await studySwitch.getAttribute("aria-checked"),"true");
      await studySwitch.focus();await page.keyboard.press("Space");assert.equal(await studySwitch.getAttribute("aria-checked"),"false");assert.equal(await page.locator("#ownerVolatilityLine").isHidden(),true);assert.match(await page.locator("#ownerVolatilityState").textContent(),/This device only · tracker unchanged/);
      await page.reload({waitUntil:"domcontentloaded"});await page.waitForFunction(()=>document.querySelector("#simpleAction").textContent==="BUY UP");
      assert.equal(await studySwitch.getAttribute("aria-checked"),"false");assert.equal(await studySwitch.isVisible(),true);assert.equal(await page.locator("#ownerVolatilityLine").isHidden(),true);
      await studySwitch.click();assert.equal(await studySwitch.getAttribute("aria-checked"),"true");await page.waitForFunction(()=>!document.querySelector("#ownerVolatilityLine").hidden);
      coreMode="research-disabled";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#ownerVolatilityState").textContent.includes("server research unavailable"));
      assert.equal(await studySwitch.getAttribute("aria-checked"),"true");assert.equal(await page.locator("#ownerVolatilityLine").isHidden(),true);assert.equal(await studySwitch.isVisible(),true);
      coreMode="good";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>!document.querySelector("#ownerVolatilityLine").hidden);
    }else {assert.equal(await studySwitch.count(),0);assert.equal(await page.locator("#ownerVolatilityControl").isHidden(),true);}
    assert.match(await page.locator("#entryHint").textContent(),/UP · paper at 62¢/);
    assert.equal(await page.locator("#simpleDirection").textContent(),owner?"DOWN":"UP");
    assert.equal(await page.locator("#feederrors").textContent(),"All requested feeds responded.");
    assert.ok(await page.locator("#priceChart").evaluate(node=>node.innerHTML.includes("pricePlotClip")));
    const dimensions=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(dimensions.scroll<=dimensions.viewport+2,"horizontal overflow");
    assert.match(await page.locator("body").evaluate(el=>getComputedStyle(el).backgroundImage),/radial-gradient/);
    assert.match(await page.locator(".kalshi-chart").evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);
    assert.match(await page.locator("#chartBuyUp").evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);
    await compareSilverVisual(page,owner?"dashboard-owner-desktop":"dashboard-visitor-mobile");
    await page.emulateMedia({reducedMotion:"reduce"});assert.equal(await page.locator("#rainGlass").isHidden(),true);await page.emulateMedia({reducedMotion:"no-preference"});

    assert.equal(await page.locator("#simpleDirection").locator("..").locator("span").first().textContent(),"Forecast Outlook");
    assert.equal(await page.locator("#forecastWorkspace").isVisible(),true);assert.equal(await page.locator("#simpleForecastDirection").isVisible(),true);
    for(const range of ["5M","15M","1H","LIVE"]){
      const btn=page.locator('[data-market-chart="'+range+'"]');await btn.click();
      assert.equal(await btn.getAttribute("aria-pressed"),"true");
      assert.equal(await page.locator("#liveSpotPanel").isVisible(),range==="LIVE");
      if(range!=="LIVE")assert.ok(await page.locator("#tradingViewPanel").isVisible()||await page.locator("#internalChartPanel").isVisible());
    }
    await page.click("#chartBuyUp");
    await page.waitForFunction(()=>!document.querySelector("#manualOpenTrade").disabled);
    if(owner){
      // A 5.2-second coherent server computation must not be charged as transport again.
      coreMode="processed-delay";const initialCoreReads=coreReads;await page.evaluate(()=>{refresh();});
      for(let n=0;n<30&&coreReads===initialCoreReads;n++)await new Promise(resolve=>setTimeout(resolve,100));
      assert.ok(coreReads>initialCoreReads,"delayed core fixture not requested");
      await page.waitForFunction(()=>!document.querySelector("#refresh").disabled,{}, {timeout:12000});
      assert.equal(await page.locator("#signalDirection").textContent(),"ENTER NOW");
    assert.match(await page.locator("#entryHint").textContent(),/UP · paper at 62¢/);
    assert.equal(await page.locator("#simpleDirection").textContent(),"DOWN");
      assert.equal(await page.locator("#manualOpenTrade").isDisabled(),false);
      const age=Number((await page.locator("#updated").textContent()).match(/verified age ([0-9]+)ms/)?.[1]);assert.ok(age>=5000&&age<10000,"coherent slow server age should stay verified");
      coreMode="good";
      // Exercise actual paper fill and sell button, with synthetic quotes only.
      await page.click("#manualOpenTrade");
      await page.waitForFunction(()=>!document.querySelector("#manualFocusSell").disabled);
      const before=await page.locator("#chartSpotTick").textContent(),beforeRef=refReads;
      coreMode="stall";await page.evaluate(()=>{refresh();});
      // Poll intervals can legitimately miss a millisecond boundary and resume at the following tick.
      await page.waitForFunction(prior=>document.querySelector("#chartSpotTick").textContent!==prior&&document.querySelector("#refresh").disabled,before,{timeout:8500});
      assert.notEqual(await page.locator("#chartSpotTick").textContent(),before);
      assert.ok(refReads>beforeRef,"reference polling blocked by core stall");
      await page.waitForFunction(()=>document.querySelector("#simpleAction").textContent==="WAIT");
      assert.equal(await page.locator("#manualOpenTrade").isDisabled(),true);
      assert.equal(await page.locator("#manualFocusSell").isDisabled(),true);
      assert.equal(await page.locator("#ownerVolatilityLine").isHidden(),true);assert.equal(await studySwitch.isVisible(),true);assert.match(await page.locator("#ownerVolatilityState").textContent(),/awaiting fresh data/);assert.equal(await page.locator("#experimentalPriceLine").isHidden(),true);assert.equal(await page.locator("#experimentalPriceMeta").isHidden(),true);assert.equal(await page.locator("#strictForecastReference").isHidden(),true);assert.match(await page.locator("#forecastHint").textContent(),/Experimental unavailable/);assert.equal(await page.locator("#latePreviewLine").isHidden(),true);assert.equal(await page.locator("#researchCandidate").evaluate(el=>el.hidden),true);assert.equal(await page.locator("#researchCandidateDisclosureHint").isHidden(),true);
      assert.equal(await page.locator("#chartBuyUp").isDisabled(),true);
      assert.equal(await page.locator("#chartNowLabel").textContent(),"Now · reference");
      assert.match(await page.locator("#chartSpotSource").textContent(),/contract last verified/);
      assert.equal(await page.locator("#liveSpotChart").evaluate(node=>node.style.opacity),"1");
      const stalePrice=await page.locator("#chartSpotTick").textContent();
      await page.waitForFunction(prior=>document.querySelector("#chartSpotTick").textContent!==prior&&document.querySelector("#simpleAction").textContent==="WAIT",stalePrice,{timeout:8500});assert.notEqual(await page.locator("#chartSpotTick").textContent(),stalePrice);
      coreMode="good";
      await page.waitForFunction(()=>!document.querySelector("#chartBuyUp").disabled,{}, {timeout:20_000});
      assert.equal(await page.locator("#signalDirection").textContent(),"ENTER NOW");
    assert.match(await page.locator("#entryHint").textContent(),/UP · paper at 62¢/);
    assert.equal(await page.locator("#simpleDirection").textContent(),"DOWN");
      assert.equal(await page.locator("#manualFocusSell").isDisabled(),false);
      assert.equal(await page.locator("#chartNowLabel").textContent(),"Now · reference");
      await page.click("#manualFocusSell");
      await page.waitForFunction(()=>document.querySelector("#manualOpenTrade").disabled===false||document.querySelector("#manualNewTrade").hidden===false);
      await page.click("#chartBuyDown");
      await page.fill("#manualQuantity","99999");
      assert.ok(await page.locator("#manualOpenTrade").isDisabled());
      await page.fill("#manualQuantity","5");
      await page.click("#manualOpenTrade");
      await page.waitForFunction(()=>!document.querySelector("#manualFocusSell").disabled);
      await page.reload({waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>!document.querySelector("#manualFocusSell").disabled);
      assert.match(await page.locator("#manualFocusTicker").textContent(),/FIXTURE/);
      await page.click("#manualFocusSell");
      await page.waitForFunction(()=>!document.querySelector("#manualFocusOutcome").hidden);
      await page.click("#chartBuyUp");
      await page.click("#manualOpenTrade");
      await page.waitForFunction(()=>!document.querySelector("#manualFocusSell").disabled);
      // Reopen the saved position in the next window without a 15-minute wall-clock wait.
      await page.evaluate(()=>{
        const key="btcManualPaperTradesV1",rows=JSON.parse(localStorage.getItem(key)),trade=rows.at(-1);
        for(const k of ["openedAt","quoteAt"])trade[k]=new Date(Date.parse(trade[k])-900000).toISOString();
        delete trade.closeTime; // legacy saved practice position, no fabricated close time
        localStorage.setItem(key,JSON.stringify(rows));
      });
      market.ticker="KXBTC15M-FIXTURE-02";market.floor_strike=90075;coreMode="no-book";
      const beforeChecks=resultChecks;
      await page.reload({waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>document.querySelector("#liveContractLabel").textContent.includes("FIXTURE-02"));assert.equal(await page.locator("#simpleDirection").textContent(),"UP");assert.match(await page.locator("#forecastHint").textContent(),/Strict reference/);assert.equal(await page.locator("#strictForecastReference").isHidden(),true);assert.match(await page.locator("#experimentalPriceMeta").textContent(),/No verified fixed-window reading/);
      await page.waitForFunction(()=>manualSettlementChecked.has("KXBTC15M-FIXTURE-01")&&!manualSettlementBusy.size);
      assert.ok(resultChecks>beforeChecks);
      assert.equal(await page.evaluate(()=>manualTrades.at(-1).status),"OPEN");
      assert.ok(await page.locator("#chartBuyUp").isDisabled());
      assert.ok(await page.locator("#manualFocusSell").isDisabled());
      finalStatus="finalized";coreMode="good";
      await page.reload({waitUntil:"domcontentloaded"});
      await page.waitForFunction(()=>manualTrades.at(-1)?.status==="SETTLED");
      assert.ok(await page.evaluate(()=>manualTrades.at(-1).won&&manualTrades.at(-1).pnl>0&&manualTrades.at(-1).closeTime===undefined));
      await page.click("#chartBuyDown");
      await page.click("#manualOpenTrade");
      await page.waitForFunction(()=>!document.querySelector("#manualFocusSell").disabled);
      assert.equal(await page.evaluate(()=>manualTrades.at(-1).ticker),"KXBTC15M-FIXTURE-02");
    }else{
      // An approved visitor is never sent to the owner-only price endpoint.
      await page.waitForTimeout(3300);assert.equal(refReads,0);
      // Existing qualifying UP -> confirmed reversal invalidation; display never turns flip into a DOWN BUY.
      coreMode="flip-invalidated";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>document.querySelector("#entryHint").textContent.includes("Confirmed reversal invalidated"));
      assert.equal(await page.locator("#signalDirection").textContent(),"NO ENTRY");
      assert.equal(await page.locator("#simpleAction").textContent(),"WATCH DOWN");
      assert.equal(await page.locator("#simpleDirection").textContent(),"UP");
      assert.match(await page.locator("#entryHint").getAttribute("title"),/reversed from UP to DOWN/);
      coreMode="neutral-eligible";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>document.querySelector("#signalDirection").textContent==="ENTER NOW"&&!document.querySelector("#marketOutlookLine").hidden);
      assert.equal(await page.locator("#simpleDirection").textContent(),"UNCLEAR");assert.equal(await page.locator("#simpleAction").textContent(),"BUY UP");
      assert.match(await page.locator("#forecastHint").textContent(),/2\/4 UP, 2\/4 DOWN/);
      assert.match(await page.locator("#marketOutlookLine").textContent(),/Market leans UP · 60.5% midpoint/);
      assert.match(await page.locator("#marketOutlookLine").getAttribute("title"),/not a calibrated probability/);
      coreMode="watch-down-forecast";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>document.querySelector("#entryHint").textContent.includes("Developing DOWN: need bearish 1m body"));
      assert.equal(await page.locator("#simpleAction").textContent(),"WATCH DOWN");
      assert.equal(await page.locator("#actionHint").textContent(),"Forecast only · awaiting setup");
      assert.equal(await page.locator("#signalDirection").textContent(),"NO ENTRY");
      assert.match(await page.locator("#entryHint").textContent(),/volume ≥0.65×/);
      assert.match(await page.locator("#entryHint").getAttribute("title"),/alternatives, not all required/);
      coreMode="watch-down-pressure";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>document.querySelector("#actionHint").textContent==="Live pressure · not an entry");
      assert.equal(await page.locator("#simpleAction").textContent(),"WATCH DOWN");
      assert.equal(await page.locator("#signalDirection").textContent(),"NO ENTRY");
      coreMode="neutral";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>!document.querySelector("#marketOutlookLine").hidden&&document.querySelector("#signalDirection").textContent==="NO ENTRY");
      assert.equal(await page.locator("#simpleDirection").textContent(),"UNCLEAR");
      assert.equal(await page.locator("#signalDirection").textContent(),"NO ENTRY");
      assert.match(await page.locator("#marketOutlookLine").textContent(),/Market leans UP · 60.5% midpoint/);
      assert.match(await page.locator("#marketOutlookLine").getAttribute("title"),/not a calibrated probability/);
      assert.equal(refReads,0);
      coreMode="explicit-stale";await page.evaluate(()=>{refresh();});
      await page.waitForFunction(()=>document.querySelector("#simpleAction").textContent==="WAIT");
      assert.equal(await page.locator("#chartBuyUp").isDisabled(),true);
      assert.equal(await page.locator("#manualOpenTrade").isDisabled(),true);
      assert.equal(await page.locator("#chartNowLabel").textContent(),"Last · proxy");
      assert.equal(await page.locator("#marketOutlookLine").isHidden(),true);
      assert.equal(refReads,0);
    }
    assert.ok(coreQueries.every(q=>q===""),"core API must not fetch index");
    assert.deepEqual(pageErrors,[],"uncaught browser errors");
    assert.deepEqual(outboundProviders,[],"external provider access attempted");
    console.log(JSON.stringify({fixture:owner?"owner desktop":"approved visitor mobile",status:"PASS",coreReads,refReads,zeroPageErrors:true,zeroProviderRequests:true}));
  }finally{await browser.close();}
}
// Actual frozen model projection from an archive vector on a deterministic clock.
// This verifies a valid owner scanner UI reading without live provider calls.
async function patternScannerScenario(){
 const {ownerPatternScanner,publicPatternCandles}=await import("../src/owner-pattern-scanner.js");
 const archive=JSON.parse(fs.readFileSync(path.resolve(__dirname,"../tests/fixtures/pattern/continuous-vectors-v1.json"),"utf8"));
 const vector=archive.vectors.find(x=>x.elapsed===7&&x.case==="DOWN_DISAGREES_OPEN"),checkpoint=(vector.market.open_ts+7*60)*1000,fixtureStart=checkpoint+5000,realStart=Date.now();
 assert.ok(vector.candles.at(-1).close>vector.candles[61].open);
 const market={ticker:vector.market.ticker,open_time:new Date(vector.market.open_ts*1000).toISOString(),close_time:new Date(vector.market.close_ts*1000).toISOString(),floor_strike:vector.market.strike,yes_bid_dollars:.59,yes_ask_dollars:.62,no_bid_dollars:.38,no_ask_dollars:.41};
 const browser=await launch();let mode="good",reads=0,historyReads=0;const errors=[],external=[];
 try{
  const context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:"block"}),page=await context.newPage();page.setDefaultTimeout(12000);await page.clock.install({time:new Date(fixtureStart)});page.on("pageerror",e=>errors.push(String(e.message||e)));
  await context.route("**/*",async route=>{const url=new URL(route.request().url());if(url.origin!==origin){if(!["fonts.googleapis.com","fonts.gstatic.com"].includes(url.hostname))external.push(url.hostname);return route.abort();}
   if(url.pathname==="/api/snapshot"){
    reads++;const now=fixtureStart+Date.now()-realStart,stamp=new Date(now).toISOString(),d=coreSnapshot(market);Object.assign(d,{snapshot_status:"LIVE",snapshot_started_at:new Date(now-50).toISOString(),timestamp:stamp,server_time_ms:now,request_received_ms:now,snapshot_age_ms:50});
    d.signal.paper_entry.decision_at=now;for(const k of ["coinbase","kraken","binance"])d[k].observed_at=stamp;
    d.candles={ok:true,source:"Binance BTCUSDT 1-minute klines via api.binance.us",latest_completed_at:new Date(checkpoint).toISOString(),series:vector.candles};d.owner_pattern_scanner=ownerPatternScanner(d,now);d.candles=publicPatternCandles(d.candles);
    if(mode==="wrong")d.owner_pattern_scanner.contract_ticker="KXBTC15M-OLD";
    if(mode==="stale"){d.snapshot_stale=true;d.kalshi.ok=false;d.kalshi.orderbook=null;}
    return route.fulfill({json:d});
   }
   if(url.pathname==="/api/paper-tape"){historyReads++;return route.fulfill({json:{ok:false}});}
   if(url.pathname.startsWith("/api/"))return route.fulfill({json:{ok:false}});
   const file=path.resolve(root,url.pathname==="/"?"index.html":url.pathname.slice(1));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
   return url.pathname==="/"?route.fulfill({contentType:"text/html",body:fs.readFileSync(file,"utf8").replace('id="ownerAdminLink" hidden','id="ownerAdminLink"')}):route.fulfill({path:file});
  });
  await page.goto(origin+"/",{waitUntil:"domcontentloaded"});await page.waitForFunction(()=>document.querySelector("#simpleAction").textContent==="BUY UP");
  await page.getByRole("button",{name:"Scanner",exact:true}).click();await page.getByRole("button",{name:/Scan now/}).click();
  await page.waitForFunction(()=>document.querySelector("#scannerPatternDirection").textContent==="DOWN");assert.match(await page.locator("#scannerPatternConfidence").textContent(),/model estimate.*uncalibrated/);assert.match(await page.locator("#scannerPatternAsOf").textContent(),/As of .*8m remaining at last completed minute/);assert.equal(await page.locator("#scannerEntry").textContent(),"BUY UP");assert.match(await page.locator("#scannerPatternCurrentHistory").textContent(),/4794\/6586.*72.8%.*Not live performance/);assert.equal(await page.locator("#scannerPatternCheckpoints .scanner-pattern-card").count(),3);assert.equal(await page.locator("#scannerPatternReading9").textContent(),"Pending");assert.match(await page.locator("#scannerPatternHistoryRows").textContent(),/1539\/1619 · 95.1%.*5082\/6586 · 77.2%/);assert.ok(await page.evaluate(()=>!!(document.querySelector("#scannerPatternHero").compareDocumentPosition(document.querySelector("#scannerActionHero"))&Node.DOCUMENT_POSITION_FOLLOWING)));
  await captureVisual(page,"pattern-scanner-desktop");await page.setViewportSize({width:390,height:844});const bounds=await page.locator("#ownerScannerDialog").boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=390&&bounds.y+bounds.height<=844);await captureVisual(page,"pattern-scanner-mobile");await page.locator("#scannerPatternHistory summary").click();assert.ok(await page.locator("#ownerScannerDialog").evaluate(el=>el.scrollWidth<=el.clientWidth+2));await page.locator("#scannerPatternHistory summary").click();
  assert.equal(await page.evaluate(()=>{const f=structuredClone(latestOwnerPatternScanner),at=f.current_minute.as_of_completed_at+60000;f.current_minute.captured_at=at-1000;f.current_minute.snapshot_started_at=at-2000;f.current_minute.decision_captured_at=at-1000;return scannerPatternPresentation(f,manualMarket,true,at+1000).current.available;}),false);
  mode="wrong";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerPatternDirection").textContent==="UNAVAILABLE");assert.equal(await page.locator("#scannerEntry").textContent(),"BUY UP");
  mode="stale";await page.evaluate(()=>{refresh();});await page.waitForFunction(()=>document.querySelector("#scannerEntry").textContent==="NO ENTRY");assert.equal(await page.locator("#scannerPatternDirection").textContent(),"UNAVAILABLE");assert.match(await page.locator("#scannerPatternConfidence").textContent(),/No verified model estimate/);assert.equal(historyReads,1);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(JSON.stringify({fixture:"independent frozen model owner desktop + phone",status:"PASS",reads,historyReads,zeroProviderRequests:true}));
 }finally{await browser.close();}
}
(async()=>{
  await scenario(true,{width:1366,height:768});
  await scenario(false,{width:390,height:844});
  await authVisualScenario();
  await patternScannerScenario();
})().catch(error=>{console.error("OFFLINE BROWSER SMOKE FAILED:",error.message);process.exitCode=1;});
