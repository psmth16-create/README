import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {INDICATOR_KEYS} from '../src/indicator-health.js';
import {ownerPatternScanner} from '../src/owner-pattern-scanner.js';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const script=html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>'));
const context=vm.createContext({Date,Number,Math,Map,Set,price:n=>String(n),money:n=>String(n)});
const extract=(start,end)=>script.slice(script.indexOf(start),script.indexOf(end));
vm.runInContext('const MANUAL_FRESH_MS=10000,LOCAL_DECISION_MAX=200;'+script.split('\n').filter(l=>l.startsWith('function asDollars(')||l.startsWith('function takerFeePerContract(')).join('\n')+extract('function manualQuote(','function manualNote(')+extract('function localDecisionCandidate(','let localDecisionStorage')+extract('function compactDecisionLabel(','function renderSimpleOverview('),context);
const {manualQuote,manualEntryPlan,manualClosePlan,manualSettlePlan,localDecisionCandidate,localDecisionFirst,localDecisionOutcome,localDecisionTotals,manualTopDepth,manualBookTop,manualExecutableQuote,manualTicketPlan,manualExitPlan,compactDecisionLabel,manualPositionMark,manualFocusTrade}=context;
const now=Date.now(), market={ticker:'KXBTC15M-26DEC251230-30',open_time:new Date(now-60000).toISOString(),close_time:new Date(now+600000).toISOString(),yes_bid_dollars:0.59,yes_ask_dollars:0.62,no_bid_dollars:0.38,no_ask_dollars:0.41};
test('manual simulation respects live ask, limit, fees and cash',()=>{
 const q=manualQuote(market,now,'UP',now);
 assert.equal(q.valid,true);assert.equal(manualEntryPlan(q,63,2,10).entry,.62);
 assert.equal(manualEntryPlan(q,61,2,10).valid,false);
 assert.equal(manualEntryPlan(q,63,2,.1).valid,false);
 assert.equal(manualQuote(market,now-11000,'UP',now).valid,false);
 assert.equal(manualQuote({...market,yes_bid_dollars:.7},now,'UP',now).valid,false);
 const close=manualClosePlan({qty:2,entry:.62,entryFee:.02},q);
 assert.equal(close.exit,.59);assert.ok(close.pnl<0);
 assert.equal(manualSettlePlan({qty:2,entry:.62,entryFee:.02,direction:'UP'},'void').won,null);
});
test('local scorecard only records first eligible displayed buy and scores real settlement',()=>{
 const s={direction:'UP',paper_entry:{eligible:true,direction:'UP',ask:.62}};
 assert.equal(localDecisionCandidate(market,s,'WATCH UP',now,now),null);
 assert.equal(localDecisionCandidate(market,s,'BUY UP',now-15000,now),null);
 const call=localDecisionCandidate(market,s,'BUY UP',now,now);
 assert.equal(call.ask,.62);
 const rows=localDecisionFirst([],call);
 assert.equal(localDecisionFirst(rows,{...call,direction:'DOWN'}),rows);
 const result={ok:true,ticker:market.ticker,status:'finalized',result:'yes'};
 assert.equal(localDecisionOutcome(call,result,now),null);
 for(const status of ['determined','disputed','amended','settled'])assert.equal(localDecisionOutcome(call,{...result,status},now+700000),null);
 assert.equal(localDecisionOutcome(call,{...result,ticker:'other'},now+700000),null);
 assert.equal(localDecisionOutcome(call,{...result,status:'active'},now+700000),null);
 assert.equal(localDecisionOutcome(call,result,now+700000).status,'CORRECT');
 assert.equal(localDecisionOutcome(call,{...result,result:'no'},now+700000).status,'WRONG');
 assert.equal(localDecisionOutcome(call,{...result,result:'void'},now+700000).status,'VOID');
 assert.equal(localDecisionTotals([call]).accuracy,null);
 assert.equal(localDecisionTotals([localDecisionOutcome(call,result,now+700000)]).accuracy,1);
});
test('dashboard entry is prominent; local and server scorecards stay separate',()=>{
 assert.ok(html.indexOf('id="entryCheck"')<html.indexOf('id="manualOpenTrade"'));
 assert.ok(html.includes('PAPER RESEARCH'));
 assert.ok(html.includes('THIS BROWSER'));
 assert.ok(html.includes('LAST VERIFIED · STALE'));
 assert.ok(!script.includes('fetch("/api/visitors/stats"'));
 new vm.Script(script);
 const ids=[...html.slice(0,html.lastIndexOf('<script>')).matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
});
test('the first compact workspace contains direction, decision, time and both live buy asks',()=>{
 const summary=html.slice(html.indexOf('<div class="market-summary">'),html.indexOf('id="entryCheck"'));
 for(const id of ['simpleDirection','simpleAction','signalDirection'])assert.ok(summary.includes('id="'+id+'"'),id);for(const id of ['countdown','topUpAsk','topDownAsk'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(script.includes('q.valid?price(q.ask):"—"'));
 assert.ok(!summary.includes("quickPractice"));
});
test('chart controls and practice ticket preview are connected to actual render calculations',()=>{
 for(const id of ['chartIndicators','chartZones','chartVolume','chartLastPrice','chartTarget','manualPreviewFill','manualPreviewFee','manualPreviewCost','manualPreviewWin','manualPreviewLoss'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(script.includes('chartWindow=Number(b.dataset.chartWindow)'));
 assert.ok(script.includes('if($("chartIndicators").checked)'));
 assert.ok(script.includes('if($("chartVolume").checked)'));
 assert.ok(script.includes('money(plan.cost)'));
 assert.ok(script.includes('updateManualEntry()'));
});

test('fixed compact action labels never contain verbose or split-prone diagnostic strings',()=>{
 for(const [eligible,entry,watch,expected] of [[true,'UP','DOWN','BUY UP'],[true,'DOWN',null,'BUY DOWN'],[false,'DOWN','DOWN','WATCH DOWN'],[false,null,'UP','WATCH UP'],[false,null,'LIVE PRESSURE DOWN WATCH NO ENTRY','WAIT'],[false,null,null,'WAIT']]){
  const label=compactDecisionLabel(eligible,entry,watch);assert.equal(label,expected);assert.ok(label.length<=10);
 }
 const start=html.indexOf('id="marketWorkspace"'),chart=html.indexOf('id="priceChart"'),forecast=html.indexOf('id="forecastWorkspace"');
 assert.ok(start<chart&&chart<forecast);
 assert.ok(html.includes('<details class="entry-disclosure" id="entryDisclosure">'));
 assert.ok(html.includes('white-space:nowrap!important;overflow-wrap:normal!important;word-break:normal!important'));
 assert.ok(html.includes('grid-template-columns:minmax(0,1fr) 330px'));
 assert.ok(!html.includes('id="chartIndicators" checked'));
});
test('paper order ticket can fit dollar budget and refuses fills without matching top depth',()=>{
 const quote=manualQuote(market,now,'UP',now),book={yes_asks_top:[[.62,20],[.63,300]],yes_bids_top:[[.59,6]]};
 assert.equal(manualTopDepth(book,'UP','BUY',.62),20);
 assert.equal(manualTopDepth(book,'UP','BUY',.61),0);
 assert.equal(manualTopDepth(book,'UP','SELL',.59),6);
 const plan=manualTicketPlan(quote,'DOLLARS',10,99.9,200,20);
 assert.equal(plan.valid,true);assert.equal(plan.qty,15);assert.ok(plan.cost<=10);
 assert.equal(manualTicketPlan(quote,'CONTRACTS',21,99.9,200,20).valid,false);
 assert.equal(manualTicketPlan(quote,'DOLLARS',10,99.9,200,0).valid,false);
 assert.equal(manualTicketPlan(quote,'DOLLARS',10,61,200,20).valid,false);
 assert.equal(manualTicketPlan(quote,'DOLLARS',10,99.9,9,20).valid,false);
 const trade={qty:7,entry:.62,entryFee:.02};
 assert.equal(manualExitPlan(trade,quote,6).valid,false);
 assert.equal(manualExitPlan(trade,quote,7).valid,true);
});
test('real rain is silent, decorative and motion-sensitive without synthetic overlays',()=>{
 assert.match(html,/<video id="rainGlass"[^>]*autoplay muted loop playsinline preload="metadata" src="\/rain-glass\.webm"/);
 assert.match(html,/body::before,body::after\{content:none!important;display:none!important;animation:none!important/);
 assert.match(html,/@media\(prefers-reduced-motion:reduce\)\{#rainGlass\{display:none!important\}\}/);
 assert.ok(script.includes('video.pause()'));
 assert.ok(script.includes('video.muted=true'));
});

test('position mark uses matching verified bid, executable depth and both estimated fees',()=>{
 const trade={id:'position1',ticker:market.ticker,status:'OPEN',direction:'UP',qty:10,entry:.62,entryFee:.02};
 const book={yes_bids_top:[[.59,10]],yes_asks_top:[[.62,15]]};
 const mark=manualPositionMark(trade,market,book,now,now);
 assert.equal(mark.valid,true);assert.ok(Math.abs(mark.invested-6.4)<1e-9);
 assert.ok(Math.abs(mark.value-5.7)<1e-9);assert.ok(Math.abs(mark.pnl-(-.7))<1e-9);
 assert.ok(Math.abs(mark.returnPct-(-10.9375))<1e-9);assert.equal(mark.exitFee,.2);
 assert.equal(manualPositionMark(trade,market,{yes_bids_top:[[.59,9]]},now,now).valid,false);
 assert.equal(manualPositionMark(trade,market,book,now-20000,now).valid,false);
 assert.equal(manualPositionMark(trade,{...market,ticker:'KXBTC15M-OTHER'},book,now,now).valid,false);
 const closed=manualPositionMark({...trade,status:'CLOSED',exit:.59,exitFee:.02,pnl:-.7},null,null,null,now);
 assert.equal(closed.closed,true);assert.ok(Math.abs(closed.value-5.7)<1e-9);
 assert.equal(manualFocusTrade([trade,{...trade,id:'new'}],null).id,'new');
 assert.equal(manualFocusTrade([trade,{...trade,id:'new'}],'position1').id,'position1');
});
test('buy receipt focuses the exact new order immediately and cash-out closes that same position',()=>{
 const nodes={manualOrderForm:{open:true}};
 let renders=0, persisted=0, note='';
 const vmctx=vm.createContext({Date,Math,Map,Set,Number,money:n=>String(n),price:n=>String(n),$:(id)=>nodes[id],renderManualSimulator:()=>{renders++;},saveManualTrades:()=>{persisted++;return true;},manualNote:(s)=>{note=s;},manualQuote,manualExecutableQuote,manualExitPlan,manualTopDepth,updateManualEntry:()=>({plan:{valid:true,qty:10,entry:.62,fee:.02,cost:6.4}}),manualMarket:market,manualOrderBook:{yes_bids_top:[[.59,10]],yes_asks_top:[[.62,10]]},manualQuoteAt:now,manualSelectedDirection:'UP',manualSelectedTicker:market.ticker,manualTrades:[],manualFocusId:null,manualReceiptKey:null,resetManualOrderSelection:()=>{vmctx.manualSelectedDirection=null;vmctx.manualSelectedTicker=null;},manualSettlementBusy:new Map()});
 vm.runInContext(extract('function openManualTrade(','async function settleManualTrade('),vmctx);
 vmctx.openManualTrade();
 assert.equal(vmctx.manualTrades.length,1);const trade=vmctx.manualTrades[0];
 assert.equal(vmctx.manualFocusId,trade.id);assert.equal(nodes.manualOrderForm.open,false);assert.equal(trade.status,'OPEN');assert.match(note,/Simulated BUY UP/);assert.equal(renders,1);assert.equal(persisted,1);
 vmctx.closeManualTrade(trade.id);assert.equal(trade.status,'CLOSED');assert.equal(nodes.manualOrderForm.open,true);assert.equal(vmctx.manualSelectedTicker,null);assert.equal(renders,2);assert.equal(persisted,2);assert.match(note,/Cashed out/);
 vmctx.closeManualTrade(trade.id);assert.equal(renders,2);assert.equal(persisted,2);
});

test('official TradingView engine is pinned locally and fallback is visible by default',()=>{
 const vendor=fs.readFileSync(new URL('../public/vendor/lightweight-charts-5.4.0.standalone.production.js',import.meta.url));
 assert.equal(createHash('sha256').update(vendor).digest('hex'),'c46c8cf0ece6dbb2c827220ac3c4f530b839766b3f87ec604c6e4a4587f48cbd');
 const window={};vm.runInNewContext(vendor.toString('utf8'),{window,console,navigator:{userAgent:'Chromium',platform:'Linux',language:'en-US'}});
 assert.equal(window.LightweightCharts.version(),'5.4.0');
 for(const key of ['createChart','CandlestickSeries','HistogramSeries','LineStyle','ColorType','CrosshairMode'])assert.ok(window.LightweightCharts[key],key);
 assert.match(html,/<script src="\/vendor\/lightweight-charts-5\.4\.0\.standalone\.production\.js" integrity="sha256-xGyM8Ozm27LIJyIKw8T1MLg5dms\/h\+xgTG5KRYf0jL0="/);
 assert.doesNotMatch(html,/<iframe|<script[^>]+src="https?:/);
 assert.ok(html.includes('id="tradingViewPanel" hidden'));
 assert.ok(html.includes('id="internalChartPanel" hidden>'));assert.ok(html.includes('id="liveSpotPanel">'));
 assert.ok(html.includes("exchange spot proxy, not BRTI or Kalshi contract prices"));
 assert.match(fs.readFileSync(new URL('../public/vendor/lightweight-charts-LICENSE.txt',import.meta.url),'utf8'),/Apache License/);
 assert.match(fs.readFileSync(new URL('../public/vendor/lightweight-charts-NOTICE.txt',import.meta.url),'utf8'),/TradingView, Inc/);
});
test('verified spot candles and active Kalshi target drive the actual chart adapter, with fail-open SVG fallback',()=>{
 const seen={candleData:null,volumeData:null,priceLine:null};
 const nodes={tradingViewPanel:{hidden:true,parentElement:{clientWidth:700}},internalChartPanel:{hidden:false},lightweightChart:{clientWidth:680,clientHeight:375,querySelector:()=>({})},useTradingView:{setAttribute(){}},useInternalChart:{setAttribute(){}},chartSourceDescription:{},historyGoLive:{setAttribute(){}},lightweightFollowStatus:{},liveSpotPanel:{}};
 const series=[{time:now-120000,open:100,high:105,low:95,close:103,volume:2},{time:now-60000,open:103,high:107,low:100,close:104,volume:3},{time:now-30000,open:104,high:99,low:100,close:103}];
 const candle={setData(rows){seen.candleData=rows;},createPriceLine(p){seen.priceLine=p;return p;},removePriceLine(){}};
 const volume={setData(rows){seen.volumeData=rows;},priceScale(){return {applyOptions(){}};}};
 const engine={ColorType:{Solid:'solid'},CrosshairMode:{Normal:0},CandlestickSeries:'candles',HistogramSeries:'volume',LineStyle:{Dashed:2},createChart(){return {addSeries(t){return t==='candles'?candle:volume;},resize(){},timeScale(){return {setVisibleLogicalRange(){},subscribeVisibleLogicalRangeChange(){},getVisibleLogicalRange(){return {from:0,to:2}},scrollToPosition(){},scrollToRealTime(){},fitContent(){}};},priceScale(){return {applyOptions(){}};}};}};
 const create=(provider)=>vm.createContext({Date,Number,Math,Map,console:{warn(){}},LightweightCharts:provider,$:id=>nodes[id],document:{querySelectorAll:()=>[]},chartSeries:series,lwcChart:null,lwcCandles:null,lwcVolume:null,lwcStrikeLine:null,lwcStrike:null,lwcReady:false,lwcFailed:false,lwcSignature:'',lwcWindow:60,lwcPreference:'auto',chartFeedHealthy:true,chartFeedSource:'Coinbase fixture',lwcFollowLive:true,lwcApplyingRange:false,lwcLiveUntil:0,lwcRows:[],lwcWidth:0,lwcHeight:0,marketChartMode:'15M'});
 const code=extract('function cleanChartSeries(','function chartDollarLabel(');
 const ctx=create(engine);vm.runInContext(code,ctx);
 assert.equal(ctx.updateLightweightChart(series,{floor_strike:102}),true);assert.equal(nodes.tradingViewPanel.hidden,false);assert.equal(nodes.internalChartPanel.hidden,true);
 assert.equal(seen.candleData.length,2);assert.equal(seen.candleData[0].time,Math.floor((now-120000)/1000));assert.equal(seen.candleData[0].close,103);assert.equal(seen.volumeData[1].value,3);assert.equal(seen.priceLine.price,102);
 ctx.lwcPreference='internal';ctx.updateLightweightChart(series,{floor_strike:102});assert.equal(nodes.internalChartPanel.hidden,false);
 const missing=create(undefined);vm.runInContext(code,missing);assert.equal(missing.updateLightweightChart(series,{floor_strike:102}),false);assert.equal(nodes.internalChartPanel.hidden,false);assert.equal(nodes.tradingViewPanel.hidden,true);
 const broken=create({...engine,createChart(){throw new Error('canvas failure');}});vm.runInContext(code,broken);assert.equal(broken.updateLightweightChart(series,{floor_strike:102}),false);assert.equal(nodes.internalChartPanel.hidden,false);assert.equal(nodes.tradingViewPanel.hidden,true);
});

test('official settlement reopens current order, clears prior selection and permits a new valid simulated buy',async()=>{
 const m2={...market,ticker:'KXBTC15M-NEXT-02'};
 const prior={id:'old',ticker:market.ticker,direction:'UP',status:'OPEN',qty:10,entry:.62,entryFee:.02,closeTime:new Date(now-1000).toISOString()};
 const nodes={manualOrderForm:{open:false}};
 const ctx=vm.createContext({Date,Math,Number,Map,Set,money:n=>String(n),price:n=>String(n),$:id=>nodes[id],manualTrades:[prior],manualFocusId:prior.id,manualReceiptKey:null,manualMarket:m2,manualSelectedTicker:market.ticker,manualSelectedDirection:'UP',manualQuoteAt:now,manualSettlementBusy:new Map(),manualSettlementChecked:new Map(),manualSettlePlan,lookupOfficialMarketResult:async()=>({ok:true,ticker:market.ticker,status:'finalized',result:'yes'}),saveManualTrades:()=>true,manualNote:()=>{},renderManualSimulator:()=>{},resetManualOrderSelection:()=>{ctx.manualSelectedDirection=null;ctx.manualSelectedTicker=null;},updateManualEntry:()=>({plan:manualTicketPlan(manualQuote(m2,now,'DOWN',now),'CONTRACTS',2,99.9,100,10)})});
 vm.runInContext(extract('function openManualTrade(','function autoSettleManualDue('),ctx);
 await ctx.settleManualTrade(prior.id);
 assert.equal(prior.status,'SETTLED');assert.equal(prior.won,true);assert.ok(Math.abs(prior.pnl-3.6)<1e-9);assert.equal(nodes.manualOrderForm.open,true);assert.equal(ctx.manualSelectedTicker,null);
 // Old ticket cannot buy into a new market; an explicitly selected current side can.
 ctx.manualSelectedTicker=market.ticker;ctx.manualSelectedDirection='UP';ctx.openManualTrade();assert.equal(ctx.manualTrades.length,1);
 ctx.manualSelectedTicker=m2.ticker;ctx.manualSelectedDirection='DOWN';ctx.openManualTrade();assert.equal(ctx.manualTrades.length,2);assert.equal(ctx.manualTrades[1].ticker,m2.ticker);assert.equal(ctx.manualTrades[1].direction,'DOWN');assert.equal(ctx.manualTrades[1].status,'OPEN');
});
test('legacy practice positions recover only after matching finalized result and verified rollover',async()=>{
 const t={id:'legacy',ticker:market.ticker,direction:'DOWN',status:'OPEN',qty:2,entry:.41,entryFee:.02};
 const invalid={...t,id:'invalid',closeTime:'unknown'};
 const future={...t,id:'future',closeTime:new Date(now+600000).toISOString()};
 const other={...t,id:'other',ticker:'KXBTC15M-UNRELATED'};
 const nodes={manualOrderForm:{open:false}};
 const next={...market,ticker:'KXBTC15M-NEXT-03'};
 let result={ok:true,ticker:market.ticker,status:'determined',result:'no'},saves=0;
 const ctx=vm.createContext({Date,Math,Number,Map,Set,MANUAL_FRESH_MS:10000,money:n=>String(n),$:id=>nodes[id],manualTrades:[t,invalid,future,other],manualFocusId:t.id,manualReceiptKey:null,manualMarket:next,manualQuoteAt:Date.now(),manualSettlementBusy:new Map(),manualSettlementChecked:new Map(),manualSettlePlan,lookupOfficialMarketResult:async()=>result,saveManualTrades:()=>{saves++;return true;},manualNote:()=>{},renderManualSimulator:()=>{},resetManualOrderSelection:()=>{}});
 vm.runInContext(extract('function manualSettlementDue(','function autoSettleManualDue('),ctx);
 await ctx.settleManualTrade(t.id);assert.equal(t.status,'OPEN');
 result={...result,status:'finalized',ticker:'KXBTC15M-WRONG'};await ctx.settleManualTrade(t.id);assert.equal(t.status,'OPEN');
 result={...result,ticker:market.ticker};ctx.manualMarket=market;await ctx.settleManualTrade(t.id);assert.equal(t.status,'OPEN');
 ctx.manualMarket=next;ctx.manualQuoteAt=Date.now()-11000;await ctx.settleManualTrade(t.id);assert.equal(t.status,'OPEN');
 ctx.manualQuoteAt=Date.now();ctx.manualMarket={...next,open_time:new Date(now+100000).toISOString()};await ctx.settleManualTrade(t.id);assert.equal(t.status,'OPEN');
 ctx.manualMarket=next;await ctx.settleManualTrade(t.id);
 assert.equal(t.status,'SETTLED');assert.equal(t.won,true);assert.equal(invalid.status,'SETTLED');assert.equal(future.status,'OPEN');assert.equal(other.status,'OPEN');assert.equal(t.closeTime,undefined);assert.equal(invalid.closeTime,'unknown');assert.equal(saves,1);assert.equal(nodes.manualOrderForm.open,true);
});
test('current-order readiness rejects invalid contract or missing book, and rollover resets side without deleting history',()=>{
 const nodes={manualEntryPrice:{value:'62'},manualLimitEnabled:{checked:true},manualOrderForm:{open:false}};
 const ctx=vm.createContext({Date,Math,Number,Map,Set,manualTopDepth,$:id=>nodes[id],manualActiveTicker:market.ticker,manualFocusId:'old',manualReceiptKey:'old:OPEN',manualSelectedDirection:'UP',manualSelectedTicker:market.ticker,manualLimitEdited:true,manualTrades:[{id:'old'}],manualNote:()=>{}});
 vm.runInContext(extract('function manualOrderAvailability(','function manualSettlePlan('),ctx);
 const up=manualQuote(market,now,'UP',now),down=manualQuote(market,now,'DOWN',now);
 assert.equal(ctx.manualOrderAvailability(null,up,down,{}).ready,false);
 assert.equal(ctx.manualOrderAvailability(market,up,down,{}).status,'WAITING FOR BOOK');
 assert.equal(ctx.manualOrderAvailability(market,up,down,{yes_asks_top:[[.62,10]]}).ready,true);
 ctx.syncManualRollover({...market,ticker:'KXBTC15M-NEXT-02'});
 assert.equal(nodes.manualOrderForm.open,true);assert.equal(ctx.manualSelectedTicker,null);assert.equal(ctx.manualSelectedDirection,null);assert.equal(nodes.manualLimitEnabled.checked,false);assert.equal(ctx.manualTrades.length,1);
 assert.equal(ctx.manualReceiptLabel({status:'SETTLED',won:true,result:'YES'}),'SETTLED · WON');
 assert.equal(ctx.manualReceiptLabel({status:'SETTLED',won:false,result:'NO'}),'SETTLED · LOST');
 assert.ok(html.includes('id="manualNewTrade"'));
});
test('live spot readout only accepts a fresh independent spot snapshot, not completed-candle ticker fallback',()=>{
 const ctx=vm.createContext({Date,Number,Math});
 vm.runInContext(extract('function verifiedChartSpot(','function renderChartSpot('),ctx);
 const data={timestamp:new Date(now).toISOString(),coinbase:{ok:true,price:90100,observed_at:new Date(now).toISOString()},kraken:{ok:true,price:90000,observed_at:new Date(now).toISOString(),source:'Kraken latest completed 1-minute candle (ticker fallback)'}};
 assert.equal(ctx.verifiedChartSpot(data,now).price,90100);
 assert.equal(ctx.verifiedChartSpot({...data,coinbase:{ok:false}},now),null);
 assert.equal(ctx.verifiedChartSpot(data,now+11000),null);
 assert.equal(ctx.verifiedChartSpot({...data,timestamp:new Date(now+11000).toISOString()},now+11000),null);
 const official_index={ok:true,symbol:"BRTI",kind:"OFFICIAL_BRTI",price:90200,time_ms:now-1000};
 assert.equal(ctx.verifiedChartSpot({...data,official_index},now).kind,"OFFICIAL_BRTI");
 const kalshi_reference={ok:true,kind:"KALSHI_PERPS_REFERENCE",symbol:"BRTI",price:90123,time_ms:now,resolution_usd:1};
 assert.equal(ctx.verifiedChartSpot({...data,kalshi_reference},now).kind,"KALSHI_PERPS_REFERENCE");
 assert.equal(ctx.verifiedChartSpot({...data,official_index,kalshi_reference},now).kind,"OFFICIAL_BRTI");
 assert.equal(ctx.verifiedChartSpot({...data,kalshi_reference:{...kalshi_reference,time_ms:now-10001}},now).kind,"EXCHANGE_PROXY");

 assert.equal(ctx.verifiedChartSpot({...data,official_index:{...official_index,time_ms:now-21000}},now).kind,"EXCHANGE_PROXY");
 assert.equal(ctx.verifiedChartSpot({...data,official_index:{...official_index,symbol:"BTCUSD"}},now).kind,"EXCHANGE_PROXY");
 assert.equal(ctx.verifiedChartSpot({...data,coinbase:{ok:true,price:91000}},now),null);

 assert.ok(html.includes('id="chartSpotTick"'));assert.ok(script.includes('scrollToRealTime()'));
});

test('production-shaped listing strings moved away from numeric best book; manual fill uses coherent executable book while scorecard keeps listing gate',()=>{
 const listing={...market,yes_bid_dollars:undefined,yes_ask_dollars:undefined,no_bid_dollars:undefined,no_ask_dollars:undefined,yes_bid:'0.5500',yes_ask:'0.6000',no_bid:'0.3500',no_ask:'0.4500'};
 const book={yes_bids_top:[[.59,20]],yes_asks_top:[[.62,10],[.62,10],[.65,100]],no_bids_top:[[.38,40]],no_asks_top:[[.41,40],[.43,200]]};
 const oldUp=manualQuote(listing,now,'UP',now),oldDown=manualQuote(listing,now,'DOWN',now);
 assert.equal(manualTopDepth(book,'UP','BUY',oldUp.ask),0);assert.equal(manualTopDepth(book,'DOWN','BUY',oldDown.ask),0);
 const up=manualExecutableQuote(listing,book,now,'UP',now),down=manualExecutableQuote(listing,book,now,'DOWN',now);
 assert.equal(up.valid,true);assert.equal(up.ask,.62);assert.equal(up.bid,.59);assert.equal(up.askDepth,20);assert.equal(up.listingMismatch,true);
 assert.equal(down.valid,true);assert.equal(down.ask,.41);assert.equal(down.bid,.38);assert.equal(down.listingMismatch,true);
 const upPlan=manualTicketPlan(up,'DOLLARS',10,99.9,200,up.askDepth),downPlan=manualTicketPlan(down,'DOLLARS',10,99.9,200,down.askDepth);
 assert.equal(upPlan.valid,true);assert.equal(upPlan.entry,.62);assert.equal(downPlan.valid,true);assert.equal(downPlan.entry,.41);
 assert.equal(manualExecutableQuote(listing,book,now-20000,'UP',now).valid,false);
 assert.equal(manualExecutableQuote(listing,{...book,yes_bids_top:[[.64,5]]},now,'UP',now).valid,false);
 assert.equal(manualExecutableQuote(listing,{...book,yes_asks_top:[]},now,'UP',now).valid,false);
 assert.equal(manualExecutableQuote(listing,{...book,yes_asks_top:[[62,20]]},now,'UP',now).valid,false);
 const scored=localDecisionCandidate(listing,{direction:'UP',paper_entry:{eligible:true,direction:'UP',ask:.6}},'BUY UP',now,now);assert.equal(scored.ask,.6);
});
test('dollar spend-up-to can take verified available whole liquidity, while exact contracts never silently partial-fill',()=>{
 const book={yes_bids_top:[[.59,10]],yes_asks_top:[[.62,2.5],[.62,2.5],[.63,1000]]};
 const q=manualExecutableQuote(market,book,now,'UP',now);assert.equal(q.askDepth,5);
 const p=manualTicketPlan(q,'DOLLARS',10,99.9,200,q.askDepth);
 assert.equal(p.valid,true);assert.equal(p.qty,5);assert.equal(p.limitedByDepth,true);assert.ok(Math.abs(p.cost-3.2)<1e-9);assert.ok(Math.abs(p.unspent-6.8)<1e-9);
 assert.equal(manualTicketPlan(q,'CONTRACTS',6,99.9,200,q.askDepth).valid,false);
 assert.equal(manualTicketPlan(q,'DOLLARS',10,61,200,q.askDepth).valid,false);
});

test('live spot recorder never mixes sources, contracts, stale/duplicate samples or fabricated samples',()=>{
 const ctx=vm.createContext({Date,Number,Math,Map});
 vm.runInContext(extract('function recordLiveSpot(','function renderLiveSpot('),ctx);
 const sample={price:90100,at:now,source:'Coinbase'};
 let state=ctx.recordLiveSpot(null,market,sample,now);assert.equal(state.points.length,1);
 state=ctx.recordLiveSpot(state,market,sample,now);assert.equal(state.points.length,1);
 state=ctx.recordLiveSpot(state,market,{price:90120,at:now-15000,source:'Coinbase'},now);assert.equal(state.points.length,1);
 state=ctx.recordLiveSpot(state,market,{price:90104,at:now+3000,source:'Coinbase'},now+3000);assert.equal(state.points.length,2);
 const switched=ctx.recordLiveSpot(state,market,{price:90106,at:now+4000,source:'Kraken'},now+4000);assert.equal(switched.points.length,1);assert.equal(switched.source,'Kraken');
 const next=ctx.recordLiveSpot(switched,{...market,ticker:'KXBTC15M-NEW'},null,now+4000);assert.equal(next.points.length,0);
 assert.ok(html.includes('id="liveSpotChart"'));assert.ok(script.includes('>10000)segments.push([])'));
 assert.ok(html.includes('data-market-chart="5M"'));assert.ok(html.includes('data-market-chart="15M"'));assert.ok(html.includes('data-market-chart="1H"'));
});
test('market pills label executable book midpoint and gross ask payout, not bot probability',()=>{
 const ctx=vm.createContext({Number});vm.runInContext(extract('function marketQuoteDisplay(','function manualEntryPlan('),ctx);
 const q=ctx.marketQuoteDisplay({valid:true,bid:.59,ask:.62});
 assert.ok(Math.abs(q.chance-60.5)<1e-9);assert.ok(Math.abs(q.multiplier-1/.62)<1e-9);
 assert.equal(ctx.marketQuoteDisplay({valid:false}),null);
 assert.ok(html.includes('not bot probability'));assert.ok(html.includes('inputmode="decimal"'));
});
test('paper ticket hides routine visible depth and fee breakdown while retaining fee-aware total and blocked reason',()=>{
 assert.ok(!html.includes('Fees &amp; net outcomes'));
 assert.ok(!script.includes('contracts visible at this best ask'));
 assert.ok(html.includes('Total cost (incl. fees)'));
 assert.ok(html.includes('id="manualFeeBreakdown" hidden'));
 assert.ok(script.includes('entryEstimate.hidden=plan.valid&&!plan.limitedByDepth'));
 assert.ok(script.includes('plan.fee*plan.qty'));
 assert.ok(script.includes('Liquidity-limited order'));
});
test('release banner only appears for a confirmed differing nonempty release, never market movement',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(extract('function normalizeReleaseVersion(','let releaseState='),ctx);
 const first=ctx.observeReleaseVersion({baseline:null,available:false},null);assert.equal(first.baseline,null);assert.equal(first.available,false);
 const baseline=ctx.observeReleaseVersion(first,'release-old');assert.equal(baseline.baseline,'release-old');assert.equal(baseline.available,false);
 assert.equal(ctx.observeReleaseVersion(baseline,'release-old').available,false);
 assert.equal(ctx.observeReleaseVersion(baseline,'').available,false);
 assert.equal(ctx.observeReleaseVersion(baseline,123).available,false);
 const changed=ctx.observeReleaseVersion(baseline,'release-new');assert.equal(changed.available,true);assert.equal(changed.baseline,'release-old');
 assert.equal(ctx.observeReleaseVersion(changed,'release-old').available,true);
 assert.ok(html.includes('id="releaseBanner" class="release-banner" hidden'));
 assert.ok(script.includes("document.querySelector('meta[name=\"btc-release-version\"]')"));
 assert.ok(script.includes('checkReleaseVersion(d);'));
 assert.ok(script.includes('addEventListener("click",refreshUpdatedDashboard)'));
 assert.ok(script.includes('manualTrades.length&&!saveManualTrades()'));
});
test('strict WAIT displays its actual concise abstention reason without fabricating a side or changing entry',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(extract('function directionalContextDisplay(','function renderSimpleOverview('),ctx);
 const actual={bias:'NEUTRAL',directional_lean:{direction:null,basis:'UNCONFIRMED_CONTEXT_ONLY',strength:'LOW',reason:"Short-term or live spot pressure conflicts with the chart's signed evidence."}};
 const result=ctx.directionalContextDisplay(actual,{direction:'WAIT',paper_entry:{eligible:false}});
 assert.equal(result.direction,null);assert.equal(result.line,'Conflicting live pressure');assert.match(result.detail,/live spot pressure conflicts/);
 assert.equal(ctx.directionalContextDisplay(actual,{direction:'UP',paper_entry:{eligible:true}}),null);
 assert.equal(ctx.directionalContextDisplay({...actual,bias:'UP'},{}),null);
 assert.equal(ctx.directionalContextDisplay({bias:'NEUTRAL'},{}),null);
 assert.equal(ctx.directionalContextDisplay({bias:'NEUTRAL',directional_lean:{direction:'INVALID',basis:'UNCONFIRMED_CONTEXT_ONLY',reason:'invalid'}},{}),null);
 assert.equal(ctx.directionalContextDisplay({bias:'NEUTRAL',directional_lean:{direction:null,basis:'UNCONFIRMED_CONTEXT_ONLY',reason:{}}},{}),null);
 const lean=ctx.directionalContextDisplay({bias:'NEUTRAL',directional_lean:{direction:'DOWN',basis:'UNCONFIRMED_CONTEXT_ONLY',reason:'Actual evidence',strength:'LOW'}},{});
 assert.equal(lean.line,'DOWN LEAN · unconfirmed');assert.match(lean.detail,/Not a confirmed forecast or BUY/);
 assert.ok(script.includes('$("forecastHint").textContent=context.line'));
});

test('intermittent HTTP and explicit stale snapshots preserve last verified chart but disable every quote until recovery',()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??=({textContent:"",style:{},setAttribute(){},getBoundingClientRect(){return{width:700};}})});
 const fixtureMarket={...market,floor_strike:90000};
 const ctx=vm.createContext({Date,Math,Number,Map,JSON,money:String,chartDollarLabel:String,$:k=>nodes[k],window:{},liveSpotState:null,liveSpotMarket:null,latestChartReference:null,latestCoreChart:null,latestDisplayedTick:null,chartSourceHistories:new Map(),serverClockSample:null,snapshotDisplayStale:false,chartDisplayStale:false,manualMarket:null,manualOrderBook:null,manualQuoteAt:null,closeMs:null,openMs:null,localStorage:{setItem(){throw Error("Private source must never persist");}},renderManualSimulator(){nodes.manualOpenTrade.disabled=true;nodes.chartBuyUp.disabled=true;},renderResearchCandidate(){},tick(){nodes.countdown.textContent="11:00";}});
 vm.runInContext(extract('function experimentalPricePresentation(','function renderSimpleOverview(')+extract('function chartMonotonicNow(','function lightweightFeedDescription('),ctx);
 const fresh={timestamp:new Date(now).toISOString(),kalshi:{ok:true,market:fixtureMarket},kalshi_reference:{ok:true,kind:'KALSHI_PERPS_REFERENCE',symbol:'BRTI',price:90123,time_ms:now,resolution_usd:1}};
 assert.equal(ctx.snapshotFresh(fresh,now),true);
 assert.equal(ctx.snapshotFresh({...fresh,snapshot_stale:true},now),false);
 assert.equal(ctx.snapshotFresh({...fresh,timestamp:'no timestamp'},now),false);
 assert.equal(ctx.snapshotFresh(fresh,now+10001),false);
 assert.equal(ctx.snapshotFresh({...fresh,kalshi:{ok:false,market:fixtureMarket}},now),false);
 ctx.latestChartReference={kalshi_reference:fresh.kalshi_reference};ctx.renderChartSpot(fresh);assert.equal(nodes.chartNowLabel.textContent,'Now · reference');
 assert.equal(ctx.liveSpotState.points.length,1);assert.equal(nodes.liveSpotChart.style.opacity,'1');
 ctx.markSnapshotUnavailable('Snapshot unavailable',null,now+500);
 ctx.latestChartReference={kalshi_reference:{...fresh.kalshi_reference,price:90124,time_ms:now+500}};ctx.renderIndependentChart(now+500);
 assert.equal(nodes.chartNowLabel.textContent,'Now · reference');assert.match(nodes.chartSpotSource.textContent,/contract last verified/);assert.equal(nodes.manualOpenTrade.disabled,true);
 ctx.latestChartReference=null;ctx.markSnapshotUnavailable('Snapshot unavailable',null,now+1000);
 assert.equal(nodes.chartNowLabel.textContent,'Last · reference');assert.match(nodes.chartSpotTick.textContent,/90124/);
 assert.equal(ctx.liveSpotState.points.length,2);assert.equal(nodes.liveSpotChart.style.opacity,'.55');
 assert.equal(ctx.manualQuoteAt,null);assert.equal(ctx.manualOrderBook,null);assert.equal(nodes.manualOpenTrade.disabled,true);
 assert.equal(nodes.simpleAction.textContent,'WAIT');assert.match(nodes.entryPlan.textContent,/NO ENTRY/);assert.match(nodes.countdownCaption.textContent,/last verified/);
 assert.equal(nodes.countdown.textContent,'11:00');assert.equal(nodes.chartTargetGap.textContent,'—');
 ctx.markSnapshotUnavailable('Snapshot stale',{...fresh,snapshot_stale:true},now+1000);
 assert.equal(ctx.liveSpotState.points.length,2);
 ctx.latestChartReference={kalshi_reference:{...fresh.kalshi_reference,price:90125,time_ms:now+1000}};ctx.snapshotDisplayStale=false;ctx.renderChartSpot(fresh);
 assert.equal(nodes.chartNowLabel.textContent,'Now · reference');assert.equal(nodes.liveSpotChart.style.opacity,'1');
 assert.equal(ctx.liveSpotState.points.length,3);
 ctx.latestChartReference=null;ctx.renderChartSpot({...fresh,coinbase:{ok:true,price:90100,observed_at:new Date(now+1000).toISOString()}});
 assert.equal(ctx.liveSpotState.kind,'EXCHANGE_PROXY');assert.equal(ctx.liveSpotState.points.length,1);
 ctx.latestChartReference={kalshi_reference:{...fresh.kalshi_reference,price:90126,time_ms:now+1500}};ctx.renderIndependentChart(now+1500);
 assert.equal(ctx.liveSpotState.kind,'KALSHI_PERPS_REFERENCE');assert.equal(ctx.liveSpotState.points.length,4);
 ctx.markSnapshotUnavailable('Snapshot stale',null,Date.parse(fixtureMarket.close_time)+1);
 assert.equal(ctx.manualMarket,null);assert.match(nodes.countdownCaption.textContent,/Previous window/);
});

test('forecast summary uses actual directional status, hides unset levels, and regresses to pending on stale data',()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={textContent:"",hidden:false}});
 const ctx=vm.createContext({Date,Number,Math,money:String,$:k=>nodes[k]});
 vm.runInContext(extract('function compactForecastState(','function renderSimpleOverview('),ctx);
 ctx.renderCompactForecast({bias:'NEUTRAL',reason:'Conflicting live pressure',trigger:null,invalidation:null,strength:'LOW'});
 assert.equal(nodes.simpleForecastDirection.textContent,'Awaiting confirmation');assert.equal(nodes.simpleForecastScore.textContent,'Conflicting live pressure');assert.equal(nodes.forecastLevels.hidden,true);
 ctx.renderCompactForecast({bias:'UP',reason:'Verified directional alignment',trigger:90100,invalidation:89900,strength:'MODERATE'});
 assert.equal(nodes.simpleForecastDirection.textContent,'UP forecast');assert.equal(nodes.forecastLevels.hidden,false);assert.equal(nodes.forecastTriggerLevel.hidden,false);assert.equal(nodes.simpleTrigger.textContent,'90100');assert.equal(nodes.forecastInvalidationLevel.hidden,false);
 ctx.renderCompactForecast({bias:'DOWN',trigger:null,invalidation:89900});assert.equal(nodes.forecastTriggerLevel.hidden,true);assert.equal(nodes.forecastInvalidationLevel.hidden,false);
 ctx.renderCompactForecast({bias:'UP',trigger:90100,invalidation:89900},'Snapshot stale');assert.equal(nodes.simpleForecastDirection.textContent,'Data temporarily unavailable');assert.equal(nodes.forecastLevels.hidden,true);
 assert.match(html,/forecastLevels" hidden/);assert.match(html,/@media\(max-width:850px\)\{#forecastWorkspace/);assert.match(html,/opacity:\.40!important;filter:brightness\(\.84\)/);
});


test('reference clock and core age use server time plus conservative latency, never browser wall time as proof of freshness',()=>{
 const ctx=vm.createContext({Date,Number,Math,serverClockSample:null,performance:{now:()=>500}});
 vm.runInContext(extract('function chartMonotonicNow(','function verifiedChartSpot('),ctx);
 const payload={server_time_ms:now,snapshot_age_ms:500,timestamp:new Date(now-400).toISOString()};
 const sample=ctx.updateServerClock(payload,0,500,now+90000);assert.equal(sample.unsafe,true);
 assert.equal(ctx.chartServerNow(),now+500);
 assert.equal(ctx.snapshotAgeAtReceipt(payload,sample),1000);
 assert.equal(ctx.snapshotAgeAtReceipt({...payload,snapshot_age_ms:9900},sample),10400);
 assert.equal(ctx.snapshotAgeAtReceipt({...payload,timestamp:'bad'},sample),Infinity);
 assert.equal(ctx.updateServerClock(payload,0,500,now+200).unsafe,false);
 // The server already accounts for a slow request in the verified snapshot age.
 const worked={...payload,request_received_ms:now-5000,snapshot_age_ms:5000,timestamp:new Date(now-5000).toISOString()};
 const slow=ctx.updateServerClock(worked,0,5500,now+200);
 assert.equal(slow.processing,5000);assert.equal(slow.transport,501);
 assert.equal(ctx.snapshotAgeAtReceipt(worked,slow),5501);assert.ok(ctx.snapshotAgeAtReceipt(worked,slow)<10000);
 const trulyOld={...worked,snapshot_age_ms:9700,timestamp:new Date(now-9700).toISOString()};
 assert.equal(ctx.snapshotAgeAtReceipt(trulyOld,slow),10201);
 const impossible=ctx.updateServerClock({...worked,request_received_ms:now-6000},0,5500,now);
 assert.equal(impossible.processing,null);assert.equal(impossible.transport,5500);
 const backwards=ctx.updateServerClock({...worked,request_received_ms:now+1000},0,5500,now);
 assert.equal(backwards.processing,null);assert.equal(backwards.transport,5500);
 const networkDelay=ctx.updateServerClock({...worked,request_received_ms:now-1000},0,5500,now);
 assert.equal(networkDelay.transport,4501);assert.equal(ctx.snapshotAgeAtReceipt(worked,networkDelay),9501);

});

test('history candle renderer never reads live spot opacity variables',()=>{
 const occurrences=script.match(/svg\.style\.opacity=fresh\?"1":last\?"\.55":"1"/g)||[];
 assert.equal(occurrences.length,1);
 assert.doesNotMatch(extract('function drawCandles(','function setMarketChartMode('),/style\.opacity=fresh/);
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={checked:false,style:{},textContent:"",innerHTML:"",getBoundingClientRect(){return{width:700};},setAttribute(){}}});
 const ctx=vm.createContext({Date,Number,Math,Map,JSON,$:k=>nodes[k],document:{querySelectorAll:()=>[]},chartMarket:{},chartMetrics:{},chartSeries:[],chartOffset:0,chartWindow:30,chartFrame:null,chartHoverTime:null,paperLogs:[],updateLightweightChart(){},showChartCandle(){}});
 vm.runInContext(script.split('\n').find(l=>l.startsWith('function emaSeries('))+extract('function cleanChartSeries(','function lightweightRows(')+extract('function chartDollarLabel(','function showChartCandle('),ctx);
 const candles=[{time:now-120000,open:90100,high:90110,low:90090,close:90102,volume:2},{time:now-60000,open:90102,high:90112,low:90095,close:90105,volume:3}];
 assert.doesNotThrow(()=>ctx.drawCandles(candles,{floor_strike:90100},{}));
 assert.equal(ctx.chartFrame.data.length,2);assert.match(nodes.priceChart.innerHTML,/pricePlotClip/);assert.match(nodes.chartLastPrice.textContent,/90,105/);

});

test('decision fields separate proxy settlement lean, live pressure and paper-only eligible entry; cutoff and stale cannot signal entry',()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={textContent:"",hidden:false}});
 const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract('function directionalContextDisplay(','function compactForecastState('),ctx);
 const eligible={direction:"UP",paper_entry:{eligible:true,direction:"UP",ask:.62,reason:"Valid quote; profitability unestablished"},settlement_forecast:{source:"UNVERIFIED",direction:"UNAVAILABLE",probability:null}};
 const f={bias:"UP",strength:"MODERATE",live_bias:"DOWN",live_pressure:"Live selling pressure",next_check_at:new Date(now+60000).toISOString()};
 const v=ctx.renderDecisionFields(eligible,f,{fresh:true,remaining:400,now});
 assert.equal(v.forecastLabel,"UP");assert.match(v.forecastHint,/Spot proxy/);assert.equal(v.pressureLabel,"DOWN PRESSURE");assert.equal(v.entryLabel,"ENTER NOW");assert.match(v.entryHint,/UP · paper at 62¢/);
 assert.equal(ctx.decisionPresentation(eligible,f,{fresh:true,remaining:60,now}).entryLabel,"NO ENTRY");
 assert.equal(ctx.decisionPresentation(eligible,f,{fresh:true,remaining:60,now}).nextCheck,"Next contract");
 assert.equal(ctx.decisionPresentation(eligible,f,{fresh:false,remaining:400,now}).entryLabel,"NO ENTRY");
 assert.equal(ctx.decisionPresentation({...eligible,direction:"WAIT"},f,{remaining:400,now}).entryLabel,"NO ENTRY");
 assert.equal(ctx.decisionPresentation({...eligible,paper_entry:{eligible:true,direction:"DOWN",ask:.62}},f,{remaining:400,now}).entryLabel,"NO ENTRY");
 const wait={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No live entry setup."},reasons:["No setup passed directional and momentum checks."],metrics:{down_shadow:{eligible:false,checks:{macd_histogram:false,volume_ratio:false,trend:true}}}};
 const w=ctx.decisionPresentation(wait,{bias:"DOWN",strength:"LOW",next_check_at:new Date(now+60000).toISOString()},{remaining:200,now});
 assert.equal(w.entryLabel,"NO ENTRY");assert.match(w.entryHint,/Strict DOWN: macd histogram, volume ratio/);assert.match(w.nextCheck,/Recheck.*CT/);
 const neutral=ctx.decisionPresentation(wait,{bias:"NEUTRAL",reason:"Mixed evidence"},{remaining:200,now});assert.equal(neutral.forecastLabel,"UNCLEAR");assert.equal(neutral.pressureLabel,"MIXED");
 assert.equal(ctx.decisionPresentation({...eligible,settlement_forecast:{direction:"UP",source:"VERIFIED",probability:.81}},f,{remaining:400,now}).forecastHint,"Official forecast · uncalibrated");
 assert.match(html,/Paper trade entry/);assert.match(script,/const decisionEligible=presented\.eligible===true/);assert.doesNotMatch(script,/DOWN requires 1m, 3m, 5m and 15m/);assert.match(script,/Strict DOWN path:/);assert.match(script,/recordLocalDecision\(manualMarket,s,\$\("signalDirection"\)\.textContent==="ENTER NOW"/);
});

test('market midpoint outlook only supplements neutral model on fresh coherent two-sided quotes',()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:""}});
 const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract('function directionalContextDisplay(','function compactForecastState('),ctx);
 const q=(bid,ask,bidDepth=5,askDepth=5)=>({valid:true,bid,ask,bidDepth,askDepth});
 const up=ctx.marketMidpointOutlook(q(.54,.58),q(.42,.46));assert.equal(up.side,"UP");assert.equal(up.implied,56);assert.match(up.line,/Market leans UP/);
 const down=ctx.marketMidpointOutlook(q(.42,.46),q(.54,.58));assert.equal(down.side,"DOWN");assert.equal(down.implied,56);
 assert.equal(ctx.marketMidpointOutlook(q(.50,.54),q(.46,.50)).side,"UP");assert.equal(ctx.marketMidpointOutlook(q(.46,.50),q(.50,.54)).side,"DOWN");assert.equal(ctx.marketMidpointOutlook(q(.4999,.54),q(.46,.5001)).side,null);assert.equal(ctx.marketMidpointOutlook(q(.46,.5001),q(.4999,.54)).side,null);
 for(const [a,b] of [[q(.54,.58),q(.40,.46)],[q(0,.10),q(.90,1)],[q(.55,.55),q(.45,.45)],[q(.54,.58,0,5),q(.42,.46)],[{valid:false},q(.42,.46)]])assert.equal(ctx.marketMidpointOutlook(a,b),null);
 const base={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION"}},neutral={bias:"NEUTRAL"};
 const d=ctx.renderDecisionFields(base,neutral,{fresh:true,marketOutlook:up});assert.equal(d.forecastLabel,"UNCLEAR");assert.equal(d.entryLabel,"NO ENTRY");assert.equal(nodes.marketOutlookLine.hidden,false);assert.match(nodes.marketOutlookLine.title,/not a calibrated probability/);
 ctx.renderDecisionFields(base,{bias:"UP"},{fresh:true,marketOutlook:down});assert.equal(nodes.marketOutlookLine.hidden,true);
 ctx.renderDecisionFields(base,{bias:"NEUTRAL",directional_lean:{direction:"DOWN",basis:"UNCONFIRMED_CONTEXT_ONLY",reason:"evidence agrees"}},{fresh:true,marketOutlook:up});assert.equal(nodes.marketOutlookLine.hidden,true);
 ctx.renderDecisionFields(base,neutral,{fresh:false,marketOutlook:up});assert.equal(nodes.marketOutlookLine.hidden,true);assert.equal(nodes.marketOutlookLine.textContent,"");
 assert.match(html,/marketOutlookLine" hidden/);assert.match(html,/<span>Forecast Outlook<\/span><strong id="simpleDirection"/);
});

test("owner admin shortcut uses accessible local lock SVG, hidden default and a 40-pixel hit target",()=>{
 assert.match(html,/<a id="ownerAdminLink" hidden class="button admin-link" href="\/admin" aria-label="Owner admin" title="Owner admin"><svg aria-hidden="true" focusable="false"/);
 assert.match(html,/#ownerAdminLink\{[^}]*width:40px!important;[^}]*height:40px!important/);
 assert.match(html,/#ownerAdminLink\[hidden\]\{display:none!important\}/);
 assert.match(html,/#ownerAdminLink:focus-visible\{outline:2px solid/);
});

test("fixed experimental 12m call is owner-only, matching active window, distinct from model and gate",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:""}});
 const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract('function experimentalPricePresentation(','function decisionPresentation('),ctx);
 const open=Math.floor(now/1000)*1000-240000,end=open+900000,m={ticker:"KXBTC15M-FIXTURE",open_time:new Date(open).toISOString(),close_time:new Date(end).toISOString()};
 const field={model:"INDEPENDENT_PRICE_FORECAST_V1",mode:"FORECAST_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"AVAILABLE",available:true,ticker:m.ticker,decision_ts:(end-720000)/1000,direction:"UP",estimated_model_confidence:.63,reason:"research only"};
 const o={owner:true,fresh:true,now};
 const v=ctx.experimentalPricePresentation(field,m,o);assert.equal(v.line,"Experimental 12m call · UP");assert.match(v.meta,/score 0.63 uncal./);assert.match(v.detail,/not a live settlement probability, current call or BUY/);
 for(const invalid of [{...field,estimated_model_confidence:.51},{...field,ticker:"OTHER"},{...field,decision_ts:field.decision_ts+60},{...field,source:"other"},{...field,status:"UNAVAILABLE"}])assert.equal(ctx.experimentalPricePresentation(invalid,m,o),null);
 const missing=ctx.experimentalPricePresentation({...field,status:"UNAVAILABLE",available:false,direction:null,estimated_model_confidence:null,reason:"Exact Binance.US completed candle source unavailable; fallback sources are not used."},m,o);assert.equal(missing.line,"Experimental 12m call · unavailable");assert.match(missing.meta,/Exact Binance.US source unavailable/);
 assert.equal(ctx.experimentalPricePresentation({...field,status:"UNAVAILABLE",available:false,direction:null,reason:"A fresh verified core snapshot is required."},m,o),null);
 assert.equal(ctx.experimentalPricePresentation(field,m,{...o,owner:false}),null);assert.equal(ctx.experimentalPricePresentation(field,m,{...o,fresh:false}),null);assert.equal(ctx.experimentalPricePresentation(field,m,{...o,now:end}),null);
 const pending=ctx.experimentalPricePresentation({...field,status:"WAIT_FOR_WINDOW",available:false,direction:null},m,{...o,now:open+60000});assert.match(pending.line,/pending/);
 const strict={forecastLabel:"DOWN",forecastSide:"DOWN",forecastHint:"Spot proxy",forecastDetail:"Strict model rationale"};
 const promoted=ctx.ownerForecastOutlookPresentation(strict,field,m,o);assert.equal(promoted.label,"UP");assert.equal(promoted.primary,true);assert.equal(promoted.reference,"Strict reference · DOWN");assert.match(promoted.hint,/Experimental research · fixed 12m/);assert.match(promoted.experimentalMeta,/As of.*score 0.63 uncal.*not live/);assert.equal(promoted.experimentalLine,"");assert.equal(strict.forecastLabel,"DOWN");
 const missingPrimary=ctx.ownerForecastOutlookPresentation(strict,{...field,status:"UNAVAILABLE",available:false,direction:null,estimated_model_confidence:null,reason:"Exact Binance.US completed candle source unavailable."},m,o);assert.equal(missingPrimary.label,"DOWN");assert.match(missingPrimary.hint,/Strict reference/);assert.match(missingPrimary.experimentalMeta,/Exact Binance.US source unavailable/);
 const pendingPrimary=ctx.ownerForecastOutlookPresentation(strict,{...field,status:"WAIT_FOR_WINDOW",available:false,direction:null},m,{...o,now:open+60000});assert.equal(pendingPrimary.primary,false);assert.match(pendingPrimary.experimentalLine,/pending/);assert.equal(pendingPrimary.label,"DOWN");
 for(const freshInvalid of [{...field,ticker:"OLD"},null,{...field,decision_ts:field.decision_ts+60}]){const q=ctx.ownerForecastOutlookPresentation(strict,freshInvalid,m,o);assert.equal(q.label,"DOWN");assert.equal(q.primary,false);assert.match(q.hint,/Strict reference/);assert.equal(q.experimentalLine,"Experimental 12m call · unavailable");}
 const stalePrimary=ctx.ownerForecastOutlookPresentation({...strict,forecastLabel:"UNCLEAR",forecastSide:null},field,m,{...o,fresh:false});assert.equal(stalePrimary.label,"UNCLEAR");assert.equal(stalePrimary.primary,false);assert.equal(stalePrimary.experimentalMeta,"");
 const visitor=ctx.ownerForecastOutlookPresentation(strict,field,m,{...o,owner:false});assert.equal(visitor.label,"DOWN");assert.equal(visitor.hint,"Spot proxy");assert.equal(visitor.experimentalLine,"");assert.equal(visitor.reference,"");

 ctx.renderExperimentalPriceForecast(field,m,o);assert.equal(nodes.experimentalPriceLine.hidden,false);
 ctx.renderExperimentalPriceForecast(field,m,{...o,fresh:false});assert.equal(nodes.experimentalPriceLine.hidden,true);assert.equal(nodes.experimentalPriceLine.textContent,"");
});
test("bot decision is paper action, not an experimental or market-only forecast",()=>{
 const ctx=vm.createContext({Date,Number,Math});
 vm.runInContext(extract('function directionalContextDisplay(','function experimentalPricePresentation(')+extract('function decisionPresentation(','function renderDecisionFields('),ctx);
 const eligible={direction:"UP",paper_entry:{eligible:true,direction:"UP",ask:.62,reason:"Valid quote"},experimental_price_forecast:{direction:"DOWN"}};
 let v=ctx.decisionPresentation(eligible,{bias:"DOWN",live_bias:"DOWN"},{fresh:true,remaining:400,now});
 assert.equal(v.actionLabel,"BUY UP");assert.equal(v.pressureLabel,"DOWN PRESSURE");assert.equal(v.entryLabel,"ENTER NOW");
 v=ctx.decisionPresentation({direction:"WAIT",paper_entry:{eligible:false,reason:"No setup"}},{bias:"NEUTRAL",live_bias:"UP"},{fresh:true,remaining:400,now});
 assert.equal(v.actionLabel,"WATCH UP");assert.equal(v.entryLabel,"NO ENTRY");
 v=ctx.decisionPresentation({direction:"WAIT",paper_entry:{eligible:false,reason:"No setup"}},{bias:"NEUTRAL"},{fresh:true,remaining:400,now});
 assert.equal(v.actionLabel,"NO TRADE");assert.equal(v.actionHint,"No setup");assert.equal(v.entryLabel,"NO ENTRY");
 assert.equal(ctx.decisionPresentation(eligible,{bias:"UP"},{fresh:false,remaining:400,now}).actionLabel,"WAIT");
});

test("owner-only existing experimental entry research shows fixed hypothetical quote without modifying primary entry",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:""}}),ctx=vm.createContext({Date,Number,Math,price:n=>String(n),$:k=>nodes[k]});
 vm.runInContext(extract('function researchCandidatePresentation(','function renderSignalLifecycle('),ctx);
 const open=Math.floor(now/1000)*1000-240000,end=open+900000,m={ticker:"KXBTC15M-FIXTURE",open_time:new Date(open).toISOString(),close_time:new Date(end).toISOString()};
 const candidate={model:"BINANCE_US_BOTH_12M_20261225_V1",mode:"SHADOW_ONLY",status:"EXPLORATORY_CANDIDATE",eligible:true,available:true,direction:"DOWN",decision_ts:(end-720000)/1000,down:{ask:.41}};
 const opts={owner:true,fresh:true,market:m,now};
 const v=ctx.researchCandidatePresentation(candidate,opts);assert.match(v,/Experimental paper candidate · DOWN/);assert.match(v,/fixed 12m hypothetical ask/);assert.match(v,/73.3%/);assert.match(v,/not live proof/);assert.match(extract("function markSnapshotUnavailable(","function verifiedReferenceTick("),/renderResearchCandidate\(null\)/);
 assert.equal(ctx.researchCandidatePresentation(candidate,{...opts,owner:false}),null);assert.equal(ctx.researchCandidatePresentation(candidate,{...opts,fresh:false}),null);
 assert.match(ctx.researchCandidatePresentation({...candidate,decision_ts:candidate.decision_ts+60},opts),/no research entry/);
 ctx.renderResearchCandidate(candidate,opts);assert.equal(nodes.researchCandidate.hidden,false);assert.equal(nodes.researchCandidateDisclosureHint.hidden,false);
 ctx.renderResearchCandidate(candidate,{...opts,owner:false});assert.equal(nodes.researchCandidate.hidden,true);assert.equal(nodes.researchCandidateDisclosureHint.hidden,true);assert.equal(nodes.researchCandidateText.textContent,"");
});

test("fixed owner volatility result retained only for same fresh verified contract with moved source window",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:"",setAttribute(name,value){this[name]=value;}}});
 const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k],localStorage:{getItem:()=>null,setItem(){}}});
 vm.runInContext(extract('let retainedOwnerVolatility=null;','function decisionPresentation('),ctx);
 const open=Math.floor(now/1000)*1000-240000,end=open+900000,m={ticker:"KXBTC15M-FIXTURE",open_time:new Date(open).toISOString(),close_time:new Date(end).toISOString()},opts={owner:true,fresh:true,now};
 const field={model:"BINANCE_US_TECHNICAL_VOLATILITY_DIAGNOSTICS_V1",mode:"DESCRIPTIVE_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"AVAILABLE",available:true,ticker:m.ticker,decision_ts:(end-720000)/1000,normal_down:true,regime:"NORMAL",technical_direction:"DOWN",executable:false};
 const moved={...field,status:"HISTORY_WINDOW_MOVED",available:false,normal_down:null,regime:null,technical_direction:null};
 ctx.renderOwnerVolatilityResearch(field,m,opts);assert.match(nodes.ownerVolatilityLine.textContent,/MATCH.*81.8%/);assert.match(nodes.ownerVolatilityLine.title,/Not live proof/);
 ctx.renderOwnerVolatilityResearch(moved,m,opts);assert.match(nodes.ownerVolatilityLine.title,/retained as-of/);assert.match(nodes.ownerVolatilityLine.textContent,/MATCH/);
 ctx.renderOwnerVolatilityResearch({...moved,status:"UNAVAILABLE",reason:"Exact source unavailable"},m,opts);assert.match(nodes.ownerVolatilityLine.textContent,/not evaluated/);
 ctx.renderOwnerVolatilityResearch(moved,m,opts);assert.match(nodes.ownerVolatilityLine.textContent,/not evaluated/);
 ctx.renderOwnerVolatilityResearch(field,m,opts);
 ctx.renderOwnerVolatilityResearch(moved,m,{...opts,fresh:false});assert.equal(nodes.ownerVolatilityLine.hidden,true);
 ctx.renderOwnerVolatilityResearch(moved,m,opts);assert.match(nodes.ownerVolatilityLine.textContent,/not evaluated/);
 for(const invalid of [{...field,ticker:"OTHER"},{...field,source:"OTHER"},{...field,normal_down:false},{...field,executable:true}])assert.equal(ctx.ownerVolatilityPresentation(invalid,m,opts),null);
 assert.equal(ctx.ownerVolatilityPresentation(field,m,{...opts,owner:false}),null);assert.equal(ctx.ownerVolatilityPresentation(field,m,{...opts,now:end}),null);
 assert.match(ctx.ownerVolatilityPresentation({...field,normal_down:false,technical_direction:"WAIT"},m,opts).line,/NO MATCH/);
});

test("owner volatility display preference persists, does not expose visitor controls, and server omission overrides ON",()=>{
 const storage=new Map(),nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:"",setAttribute(name,value){this[name]=value;}}});
 const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 const make=()=>{const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k],localStorage,chartServerNow:()=>now,snapshotDisplayStale:false});vm.runInContext(extract('let retainedOwnerVolatility=null;','function decisionPresentation('),ctx);return ctx;};
 let ctx=make();
 const open=Math.floor(now/1000)*1000-240000,end=open+900000,m={ticker:"KXBTC15M-FIXTURE",open_time:new Date(open).toISOString(),close_time:new Date(end).toISOString()},opts={owner:true,fresh:true,now};
 const field={model:"BINANCE_US_TECHNICAL_VOLATILITY_DIAGNOSTICS_V1",mode:"DESCRIPTIVE_RESEARCH_ONLY",source:"Binance.US BTCUSDT",status:"AVAILABLE",available:true,ticker:m.ticker,decision_ts:(end-720000)/1000,normal_down:true,regime:"NORMAL",technical_direction:"DOWN",executable:false};
 ctx.renderOwnerVolatilityResearch(field,m,opts);assert.equal(nodes.ownerVolatilityLine.hidden,false);assert.equal(nodes.ownerVolatilityToggle["aria-checked"],"true");
 ctx.toggleOwnerVolatilityDisplay();assert.equal(nodes.ownerVolatilityToggle["aria-checked"],"false");assert.equal(nodes.ownerVolatilityLine.hidden,true);assert.equal(nodes.ownerVolatilityControl.hidden,false);assert.match(nodes.ownerVolatilityState.textContent,/tracker unchanged/);
 ctx=make();ctx.renderOwnerVolatilityResearch(field,m,opts);assert.equal(nodes.ownerVolatilityToggle["aria-checked"],"false");assert.equal(nodes.ownerVolatilityLine.hidden,true);
 ctx.toggleOwnerVolatilityDisplay();assert.equal(nodes.ownerVolatilityToggle["aria-checked"],"true");assert.equal(nodes.ownerVolatilityLine.hidden,false);
 ctx.renderOwnerVolatilityResearch(undefined,m,opts);assert.equal(nodes.ownerVolatilityLine.hidden,true);assert.match(nodes.ownerVolatilityState.textContent,/server research unavailable/);assert.equal(nodes.ownerVolatilityControl.hidden,false);
 ctx.renderOwnerVolatilityResearch(field,m,{...opts,owner:false});assert.equal(nodes.ownerVolatilityControl.hidden,true);assert.equal(nodes.ownerVolatilityLine.hidden,true);
 ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k],localStorage:{getItem(){throw Error("blocked")},setItem(){throw Error("blocked")}},chartServerNow:()=>now,snapshotDisplayStale:false});vm.runInContext(extract('let retainedOwnerVolatility=null;','function decisionPresentation('),ctx);
 ctx.renderOwnerVolatilityResearch(field,m,opts);ctx.toggleOwnerVolatilityDisplay();assert.equal(nodes.ownerVolatilityToggle["aria-checked"],"false");assert.match(nodes.ownerVolatilityState.textContent,/This session only/);
});

test("specific terminal reversal, feed and order-book blockers take precedence over generic early checks; strict neutral keeps separate midpoint",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={textContent:"",hidden:false}}),ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract('function directionalContextDisplay(','function compactForecastState('),ctx);
 const entry={direction:"UP",paper_entry:{eligible:true,direction:"UP",ask:.62}},opts={fresh:true,remaining:400,now};
 assert.equal(ctx.renderDecisionFields(entry,{bias:"UP"},opts).entryLabel,"ENTER NOW");
 const reversal="Kalshi reversed from UP to DOWN on a completed minute; BTC movement and current quote agree. Opposite entries are invalidated. This is not an automatic BUY.";
 const forecast={bias:"UP",live_bias:"DOWN",up_timeframes:3,down_timeframes:1,reason:"Full-window UP proxy remains separate."};
 const early={eligible:false,reason:"Requires 5m/15m bullish alignment and volume."};
 const flip={status:"CONFIRMED",confirmed_direction:"DOWN",reason:reversal};
 const wait={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No live UP or DOWN entry setup is available."},metrics:{up_early:early},reasons:[reversal,"Provisional UP setup"],market_flip:flip};
 const v=ctx.renderDecisionFields(wait,forecast,opts);assert.equal(v.entryLabel,"NO ENTRY");assert.equal(v.actionLabel,"WATCH DOWN");assert.match(v.entryHint,/Confirmed reversal invalidated/);assert.match(v.reason,/reversed from UP to DOWN/);assert.equal(v.forecastLabel,"UP");
 for(const reason of ["Fewer than two independent BTC spot feeds are healthy; new entries are suppressed.","Kalshi order-book pressure strongly conflicts with UP.","Independent Coinbase/Kraken/Binance spot feeds diverge by more than 0.35%; signals are suppressed."]){
  const w=ctx.renderDecisionFields({...wait,market_flip:null,reasons:["No setup passed directional and momentum checks.",reason]},forecast,opts);assert.equal(w.entryLabel,"NO ENTRY");assert.match(w.entryHint,new RegExp(reason.slice(0,20)));assert.doesNotMatch(w.entryHint,/Early UP/);
 }
 const quoteBlock=ctx.renderDecisionFields({...entry,paper_entry:{eligible:false,status:"BLOCKED",reason:"Kalshi spread is wider than the 12¢ paper-entry limit."}},forecast,opts);assert.match(quoteBlock.entryHint,/spread is wider/);
 const inconsistent=ctx.renderDecisionFields({...entry,paper_entry:{eligible:true,direction:"DOWN",ask:.62}},forecast,opts);assert.equal(inconsistent.entryLabel,"NO ENTRY");assert.match(inconsistent.entryHint,/Entry data inconsistent/);
 const mid=ctx.marketMidpointOutlook({valid:true,bid:.59,ask:.62,bidDepth:5,askDepth:5},{valid:true,bid:.38,ask:.41,bidDepth:5,askDepth:5});
 const neutral={bias:"NEUTRAL",up_timeframes:2,down_timeframes:2,reason:"Mixed higher-timeframe evidence",directional_lean:{direction:"DOWN",basis:"UNCONFIRMED_CONTEXT_ONLY",reason:"Chart and quote support unconfirmed lean."}};
 const n=ctx.renderDecisionFields(entry,neutral,{...opts,marketOutlook:mid});assert.equal(n.forecastLabel,"UNCLEAR");assert.equal(n.entryLabel,"ENTER NOW");assert.equal(n.marketOutlook.side,"UP");assert.match(n.forecastHint,/2\/4 UP, 2\/4 DOWN/);assert.match(nodes.marketOutlookLine.title,/not a calibrated probability/);
 ctx.renderDecisionFields(entry,neutral,{...opts,fresh:false,marketOutlook:mid});assert.equal(nodes.marketOutlookLine.hidden,true);assert.equal(nodes.signalDirection.textContent,"NO ENTRY");assert.match(nodes.forecastHint.title,/stale/);
});

 test("owner exact 5m preview is separately labelled, never current or executable, clears on stale and visitor",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={hidden:false,textContent:"",title:""}});
 const ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract("function latePreviewPresentation(","// Retain only a verified fixed result"),ctx);
 const open=Math.floor(now/1000)*1000-660000,end=open+900000,m={ticker:"KXBTC15M-FIXTURE",open_time:new Date(open).toISOString(),close_time:new Date(end).toISOString()},opts={owner:true,fresh:true,now};
 const c={side:"DOWN",confidence:.87,ask:.74,estimated_fee:.02,estimated_cost:.76};
 const field={model:"LATE_5M_ENTRY_CONVERSION_V1",mode:"OWNER_PAPER_RESEARCH_ONLY",source:"Binance.US BTCUSDT",ticker:m.ticker,decision_ts:(end-300000)/1000,status:"AVAILABLE",available:true,executable:false,forecast:"DOWN",confidence:.87,all_high:c,cost_cap_80:c};
 ctx.renderLatePreview(field,m,opts);assert.match(nodes.latePreviewLine.textContent,/DOWN · both cohorts match/);assert.match(nodes.latePreviewMeta.textContent,/as-of cost 76.0¢ · not live/);assert.match(nodes.latePreviewLine.title,/Not current price, BUY/);
 ctx.renderLatePreview({...field,cost_cap_80:null},m,opts);assert.match(nodes.latePreviewLine.textContent,/all-high match · ≤80¢ no match/);
 ctx.renderLatePreview({...field,confidence:.75,all_high:null,cost_cap_80:null},m,opts);assert.equal(nodes.latePreviewLine.hidden,true);assert.equal(nodes.latePreviewMeta.textContent,"");
 ctx.renderLatePreview({...field,all_high:null,cost_cap_80:null},m,opts);assert.equal(nodes.latePreviewLine.hidden,true);assert.equal(nodes.latePreviewLine.textContent,"");
 for(const x of [{...opts,fresh:false},{...opts,owner:false},{...opts,now:end}]){ctx.renderLatePreview(field,m,x);assert.equal(nodes.latePreviewLine.hidden,true);assert.equal(nodes.latePreviewMeta.textContent,"");}
 assert.equal(ctx.latePreviewPresentation({...field,executable:true},m,opts),null);assert.equal(ctx.latePreviewPresentation({...field,ticker:"KXBTC15M-OTHER"},m,opts),null);
 const pending={...field,status:"WAIT_FOR_WINDOW",available:false,forecast:null,confidence:null,all_high:null,cost_cap_80:null};
 assert.equal(ctx.latePreviewPresentation(pending,m,{...opts,now:(end-300000)-1000}),null);
 assert.equal(ctx.latePreviewPresentation({...pending,status:"UNAVAILABLE",reason:"MISSING_EXACT_QUOTE"},m,opts),null);
 });

test("WATCH DOWN distinguishes forecast-only and pressure, displays actual failed developing checks rather than generic requirements",()=>{
 const nodes=new Proxy({}, {get:(o,k)=>o[k]??={textContent:"",hidden:false}}),ctx=vm.createContext({Date,Number,Math,$:k=>nodes[k]});
 vm.runInContext(extract('function directionalContextDisplay(','function compactForecastState('),ctx);
 const opts={fresh:true,remaining:400,now},path={passed:false,checks:{"5m/15m bearish trend":true,"price below EMA9":false,"bearish 1m body":false,"close in lower 45%":false,"negative MACD":true,"volume ≥0.65×":false}};
 const wait={direction:"WAIT",paper_entry:{eligible:false,status:"NO_DIRECTION",reason:"No setup"},reasons:["No setup passed directional and momentum checks."],metrics:{down_early:{eligible:false,reason:"Generic requirements"}},entry_path_diagnostics:{DOWN:{DEVELOPING:path,EARLY:{passed:false,checks:{"volume ≥0.85×":false}}}}};
 const f={bias:"DOWN",reason:"Strict spot forecast"};
 const v=ctx.renderDecisionFields(wait,f,opts);assert.equal(v.actionLabel,"WATCH DOWN");assert.equal(v.actionHint,"Forecast only · awaiting setup");assert.equal(v.entryLabel,"NO ENTRY");
 assert.match(v.entryHint,/Developing DOWN: need price below EMA9, bearish 1m body/);assert.match(v.reason,/close in lower 45%/);assert.match(v.reason,/volume ≥0.65×/);assert.match(v.reason,/alternatives, not all required/);assert.doesNotMatch(v.entryHint,/Generic requirements/);
 const p=ctx.renderDecisionFields(wait,{...f,live_bias:"DOWN"},opts);assert.equal(p.actionLabel,"WATCH DOWN");assert.equal(p.actionHint,"Live pressure · not an entry");
 const q=ctx.renderDecisionFields({...wait,direction:"DOWN",paper_entry:{eligible:false,status:"BLOCKED",reason:"Two-sided book missing, inconsistent or below one contract."}},f,opts);assert.equal(q.entryLabel,"NO ENTRY");assert.match(q.entryHint,/Two-sided book missing/);
 const b=ctx.renderDecisionFields({...wait,reasons:["Kalshi order-book pressure strongly conflicts with DOWN."]},f,opts);assert.match(b.entryHint,/order-book pressure strongly conflicts/);
 const buy=ctx.renderDecisionFields({...wait,direction:"UP",paper_entry:{eligible:true,direction:"UP",ask:.62}},f,opts);assert.equal(buy.actionLabel,"BUY UP");assert.equal(buy.entryLabel,"ENTER NOW");assert.equal(buy.forecastLabel,"DOWN");
 ctx.renderDecisionFields(wait,f,{...opts,fresh:false});assert.equal(nodes.entryHint.textContent,"Fresh quote required");
});


test('owner scanner reads only fresh verified existing decisions and reports actual settled sample',()=>{
 const ctx=vm.createContext({Date,Math,Number,decisionPresentation:context.decisionPresentation,manualExecutableQuote,price:n=>String(n)});
 vm.runInContext(extract('function validMarketWindow(','function snapshotFresh(')+extract('function ownerScannerScore(','let ownerScannerStarted='),ctx);
 const quote={yes_bids_top:[[.59,20]],yes_asks_top:[[.62,20]],no_bids_top:[[.38,20]],no_asks_top:[[.41,20]],observed_at:now};
 const m={...market,floor_strike:90000},forecast={bias:'UP',reason:'Fixture trend'},signal={direction:'UP',paper_entry:{eligible:true,direction:'UP',ask:.62},forecast,metrics:{volume_ratio:1.2},reasons:['Fixture volume confirmed']};
 const input={owner:true,started:true,market:m,signal,forecast,book:quote,quoteAt:now,deviceNow:now,now,ageMs:100,stale:false};
 assert.equal(ctx.ownerScannerPresentation({...input,owner:false}),null);
 assert.equal(ctx.ownerScannerPresentation({...input,started:false}).status,'Ready to scan');
 const v=ctx.ownerScannerPresentation(input);assert.equal(v.action,'BUY UP');assert.equal(v.forecast,'UP');assert.equal(v.target,90000);assert.match(v.evidence.join(' '),/Volume ratio: 1.20×/);assert.match(v.actionHint,/no order/);
 const capped=ctx.ownerScannerPresentation({...input,signal:{...signal,paper_entry:{...signal.paper_entry,max_ask:.71,decision_at:now}}});assert.match(capped.actionHint,/0.62 · max 0.71 · no order/);assert.match(capped.nextCheck,/Decision as of.*CT/);
 const conflict=ctx.ownerScannerPresentation({...input,signal:{...signal,paper_entry:{...signal.paper_entry,max_ask:.60}}});assert.equal(conflict.action,'NO ENTRY');assert.match(conflict.actionHint,/exceeds the entry cap/);assert.match(conflict.nextCheck,/next verified snapshot/);
 for(const x of [{...input,ageMs:10001},{...input,stale:true},{...input,market:{...m,close_time:new Date(now-1).toISOString()}},{...input,market:{...m,floor_strike:null}}]){const v=ctx.ownerScannerPresentation(x);assert.equal(v.status,'Data unavailable');assert.equal(v.action,'NO ENTRY');assert.equal(v.forecast,'—');assert.equal(v.ticker,'Awaiting active contract');assert.equal(v.evidence.length,0);}
 for(const x of [{...input,book:null},{...input,quoteAt:now-11000},{...input,signal:{...signal,paper_entry:{...signal.paper_entry,ask:.58}}},{...input,now:Date.parse(m.close_time)-30000,deviceNow:now}])assert.equal(ctx.ownerScannerPresentation(x).action,'NO ENTRY');
 const neutral=ctx.ownerScannerPresentation({...input,signal:{direction:'WAIT',paper_entry:{status:'NO_DIRECTION',eligible:false,reason:'No confirmed technical setup'}},forecast:{bias:'NEUTRAL'}});assert.equal(neutral.action,'NO ENTRY');assert.match(neutral.reason,/No confirmed technical setup/);assert.match(neutral.actionHint,/Wait · No confirmed technical setup/);assert.match(neutral.nextCheck,/Next check: Next verified snapshot/);
 const reversal='Kalshi reversed from UP to DOWN on a completed minute; opposite entries invalidated.';const nx=new Date(now+60000).toISOString();const invalid=ctx.ownerScannerPresentation({...input,signal:{direction:'WAIT',paper_entry:{eligible:false,status:'NO_DIRECTION',reason:'Opposite entry invalidated'},market_flip:{status:'CONFIRMED',confirmed_direction:'DOWN',reason:reversal},reasons:[reversal]},forecast:{bias:'DOWN',next_check_at:nx}});assert.equal(invalid.action,'NO ENTRY');assert.match(invalid.actionHint,/Confirmed reversal invalidated the opposite setup/);assert.match(invalid.nextCheck,/Next check: Recheck.*CT/);
 assert.match(html,/EXISTING STRATEGY · PAPER REFERENCE/);assert.match(html,/Independent scanner model<\/span><b id="scannerPatternModelStatus">Frozen research · live unproven/);
 const rows=[{status:'RESOLVED',won:1},{status:'RESOLVED',won:false},{status:'RESOLVED',won:null},{status:'PENDING',won:1},{status:'VOID',won:true}];
 const score=ctx.ownerScannerScore(rows,now,'SETTLEMENT VERIFIED');assert.equal(score.value,'50.0%');assert.match(score.scope,/1\/2 correct.*latest reported paper calls/);assert.match(ctx.ownerScannerScore(rows,now,'LAST VERIFIED · STALE').scope,/last verified/);assert.equal(ctx.ownerScannerScore(rows,null,'TRACKING UNAVAILABLE').value,'—');assert.equal(ctx.ownerScannerScore([],now,'SETTLEMENT VERIFIED').value,'—');
});

test('scanner indicator table uses all whitelist states and historical correct/total, never invented live confidence',()=>{
 const ctx=vm.createContext({Date,Math,Number});vm.runInContext(extract('const SCANNER_INDICATOR_LABELS=','let latestScannerIndicatorStates='),ctx);
 const field={version:1,status:'AVAILABLE',ticker:market.ticker,decision_at:now,states:{ema1:'up',ema3:'down',ema5:'neutral',ema15:'conflict',volume:'neutral',atr:'up',unknown:'up'}};
 const data={ok:true,indicator_outcomes_v1:{version:1,status:'FORWARD_ONLY',as_of:new Date(now).toISOString(),finalized:6,captured:4,indicators:{ema1:{by_direction:{UP:{correct:3,wrong:1,calls:4,accuracy:.99},DOWN:{correct:0,wrong:0,calls:0}}},ema3:{by_direction:{DOWN:{correct:1,wrong:1,calls:2}}},ema5:{by_direction:{UP:{correct:10,wrong:0,calls:10}}}}}};
 const history=ctx.scannerIndicatorHistory(data),v=ctx.scannerIndicatorRows(field,market,true,now,history);assert.deepEqual(Array.from(v.rows,x=>x.key),INDICATOR_KEYS);assert.equal(v.rows.length,22);assert.equal(v.rows[0].state,'up');assert.equal(v.rows[0].up,'3/4 · 75.0% · small n');assert.equal(v.rows[0].down,'—');assert.equal(v.rows[1].down,'1/2 · 50.0% · small n');assert.equal(v.rows[2].up,'—');assert.equal(v.rows[3].state,'conflict');assert.equal(v.rows.find(x=>x.key==='volume').state,'input');assert.equal(v.rows.find(x=>x.key==='volume').up,'Input only');assert.equal(v.rows.find(x=>x.key==='atr').state,'unavailable');
 for(const [f,fresh,n] of [[field,false,now],[field,true,now+10001],[{...field,ticker:'KXBTC15M-WRONG'},true,now]]){const stale=ctx.scannerIndicatorRows(f,market,fresh,n,history);assert.ok(stale.rows.every(x=>x.state==='unavailable'));assert.equal(stale.rows[0].up,'3/4 · 75.0% · small n');}
 assert.equal(ctx.scannerIndicatorHistory({ok:false}),null);assert.match(html,/Independent 12\/9\/6m fixed forecasts appear above/);for(const t of ['12m','9m','6m'])assert.ok(html.includes('<span>'+t+' remaining</span>'));
});

test('scanner independent forecast uses exact owner checkpoint, uncalibrated estimate, no old-window carry or paper action',()=>{
 const ctx=vm.createContext({Date,Math,Number});vm.runInContext(extract('const SCANNER_PATTERN_ID=','function renderOwnerPatternScanner('),ctx);
 const v=JSON.parse(fs.readFileSync(new URL('./fixtures/pattern/pattern-portable-v1.json',import.meta.url))).vectors.find(x=>x.elapsed===9&&x.case==='DOWN_HIGH');
 const at=(v.market.open_ts+v.elapsed*60)*1000,now=at+1000,m={ticker:v.market.ticker,open_time:new Date(v.market.open_ts*1000).toISOString(),close_time:new Date(v.market.close_ts*1000).toISOString(),floor_strike:v.market.strike};
 const s={snapshot_status:'LIVE',snapshot_started_at:new Date(now-500).toISOString(),timestamp:new Date(now-499).toISOString(),kalshi:{ok:true,market:m},candles:{ok:true,source:'Binance BTCUSDT 1-minute klines via api.binance.us',latest_completed_at:new Date(at).toISOString(),series:v.candles},signal:{paper_entry:{decision_at:now-100}}};
 const f=ownerPatternScanner(s,now),view=ctx.scannerPatternPresentation(f,m,true,now);assert.equal(view.current.available,true);assert.equal(view.current.reading,'DOWN');assert.equal(view.current.high,true);assert.equal(view.current.remaining,6);assert.ok(Math.abs(view.current.estimate-(1-v.expected_up_probability))<1e-12);assert.equal(view.rows.length,3);assert.deepEqual(Array.from(view.rows,x=>x.history.selected.correct),[714,799,1539]);assert.deepEqual(Array.from(view.rows,x=>x.history.all.total),[6586,6586,6586]);
 for(const [field,market,fresh,n] of [[f,m,false,now],[f,{...m,ticker:'KXBTC15M-OTHER'},true,now],[f,m,true,now+11000],[null,m,true,now]]){const x=ctx.scannerPatternPresentation(field,market,fresh,n);assert.ok(x.rows.every(r=>!r.available));}
 const broken=structuredClone(f);broken.current_minute.available=false;broken.current_minute.status='UNAVAILABLE';const latest=ctx.scannerPatternPresentation(broken,m,true,now);assert.equal(latest.current.elapsed,9);assert.equal(latest.current.available,false);assert.equal(latest.rows[0].available,true);
 for(const mutate of [x=>x.executable=true,x=>x.checkpoints[2].direction='UP',x=>x.checkpoints[2].as_of_completed_at+=1,x=>x.checkpoints[2].captured_at=now+5000,x=>x.checkpoints[2].confidence_high=false]){const bad=structuredClone(f);mutate(bad);assert.equal(ctx.scannerPatternPresentation(bad,m,true,now).rows[2].available,false);}
});
