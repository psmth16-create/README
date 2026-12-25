import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const script=html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>'));
const context=vm.createContext({Date,Number,Math,Map,Set,price:n=>String(n),money:n=>String(n)});
const extract=(start,end)=>script.slice(script.indexOf(start),script.indexOf(end));
vm.runInContext('const MANUAL_FRESH_MS=10000,LOCAL_DECISION_MAX=200;'+script.split('\n').filter(l=>l.startsWith('function asDollars(')||l.startsWith('function takerFeePerContract(')).join('\n')+extract('function manualQuote(','function manualNote(')+extract('function localDecisionCandidate(','let localDecisionStorage')+extract('function compactDecisionLabel(','function renderSimpleOverview('),context);
const {manualQuote,manualEntryPlan,manualClosePlan,manualSettlePlan,localDecisionCandidate,localDecisionFirst,localDecisionOutcome,localDecisionTotals,manualTopDepth,manualTicketPlan,manualExitPlan,compactDecisionLabel,manualPositionMark,manualFocusTrade}=context;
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
 const result={ok:true,ticker:market.ticker,status:'settled',result:'yes'};
 assert.equal(localDecisionOutcome(call,result,now),null);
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
 for(const id of ['simpleDirection','simpleAction','signalDirection','countdown','topUpAsk','topDownAsk'])assert.ok(summary.includes('id="'+id+'"'),id);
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
 const vmctx=vm.createContext({Date,Math,Map,Set,Number,money:n=>String(n),price:n=>String(n),$:(id)=>nodes[id],renderManualSimulator:()=>{renders++;},saveManualTrades:()=>{persisted++;return true;},manualNote:(s)=>{note=s;},manualQuote,manualExitPlan,manualTopDepth,updateManualEntry:()=>({plan:{valid:true,qty:10,entry:.62,fee:.02,cost:6.4}}),manualMarket:market,manualOrderBook:{yes_bids_top:[[.59,10]]},manualQuoteAt:now,manualSelectedDirection:'UP',manualSelectedTicker:market.ticker,manualTrades:[],manualFocusId:null,manualSettlementBusy:new Map()});
 vm.runInContext(extract('function openManualTrade(','async function settleManualTrade('),vmctx);
 vmctx.openManualTrade();
 assert.equal(vmctx.manualTrades.length,1);const trade=vmctx.manualTrades[0];
 assert.equal(vmctx.manualFocusId,trade.id);assert.equal(nodes.manualOrderForm.open,false);assert.equal(trade.status,'OPEN');assert.match(note,/Simulated BUY UP/);assert.equal(renders,1);assert.equal(persisted,1);
 vmctx.closeManualTrade(trade.id);assert.equal(trade.status,'CLOSED');assert.equal(renders,2);assert.equal(persisted,2);assert.match(note,/Cashed out/);
 vmctx.closeManualTrade(trade.id);assert.equal(renders,2);assert.equal(persisted,2);
});
test('TradingView widget is isolated from the private parent and internal chart stays available',()=>{
 const frame=html.match(/<iframe id="tradingViewFrame"[^>]+>/)?.[0];
 assert.ok(frame);assert.match(frame,/sandbox="allow-scripts"/);assert.match(frame,/credentialless/);assert.match(frame,/referrerpolicy="no-referrer"/);
 assert.doesNotMatch(frame,/allow-same-origin|allow-top-navigation|allow-forms/);
 assert.match(frame,/embed-widget-advanced-chart\.js/);assert.match(frame,/COINBASE:BTCUSD/);assert.match(frame,/&quot;interval&quot;:&quot;1&quot;/);assert.match(frame,/&quot;theme&quot;:&quot;dark&quot;/);
 assert.ok(!script.includes('tradingview.com'));assert.ok(html.includes('id="internalChartPanel" hidden'));
 assert.ok(script.includes('setChartSource("internal")'));
 assert.ok(html.includes('Kalshi quotes, target, settlement and paper fills remain independently verified'));
});
