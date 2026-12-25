const finite = value => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const dollars = value => { const n=finite(value); return n===null?null:(n>1?n/100:n); };
export function estimateTakerFee(price) {
  const p=dollars(price);
  if(p===null||p<=0||p>=1)return null;
  return Math.ceil((.07*p*(1-p)-1e-10)*100)/100;
}
export function evaluateExitAdvisor({position,market,signal}={}) {
  if(!position||position.status!=="PENDING")return {status:"NO_OPEN_POSITION",label:"NO OPEN POSITION",reason:"There is no open paper position to manage.",can_estimate:false};
  const direction=position.direction;
  if(!["UP","DOWN"].includes(direction))return {status:"UNAVAILABLE",label:"UNAVAILABLE",reason:"Position direction is not valid.",can_estimate:false};
  if(!market||market.ticker!==position.ticker)return {status:"WAITING_FOR_QUOTE",label:"WAITING FOR LIVE QUOTE",reason:"This position's contract is not the currently quoted market. No stale price is used.",can_estimate:false,ticker:position.ticker,direction};
  const bid=dollars(direction==="UP"?(market.yes_bid_dollars??market.yes_bid):(market.no_bid_dollars??market.no_bid));
  const entry=dollars(position.entry_ask),entryFee=finite(position.fee_per_contract);
  if(bid===null||bid<=0||bid>=1||entry===null||entryFee===null)return {status:"WAITING_FOR_QUOTE",label:"WAITING FOR TWO-SIDED QUOTE",reason:"A valid live bid, entry price, and entry fee are required before estimating an exit.",can_estimate:false,ticker:position.ticker,direction};
  const exitFee=estimateTakerFee(bid),netPerContract=bid-exitFee-entry-entryFee;
  const diagnostic=typeof position.diagnostic_json==="string"?(()=>{try{return JSON.parse(position.diagnostic_json)}catch{return {}}})():(position.diagnostic_json||{});
  const metrics=signal?.metrics||{};
  const up=finite(metrics.up_timeframes),down=finite(metrics.down_timeframes);
  const macRaw=metrics.macd_1m?.histogram??metrics.macd_1m;
  const macd=finite(macRaw);
  const rsi=finite(metrics.rsi_1m);
  const opposingFrames=direction==="UP"?(down??0):(up??0);
  const macdOpposes=macd!==null&&(direction==="UP"?macd<0:macd>0);
  const fakeoutAgainst=direction==="UP"?!!metrics.up_fakeout:!!metrics.down_fakeout;
  const rsiExtreme=rsi!==null&&(direction==="UP"?rsi<42:rsi>58);
  const confirmations=[opposingFrames>=3,macdOpposes,fakeoutAgainst,rsiExtreme].filter(Boolean).length;
  let status="HOLD",label="HOLD",reason="No confirmed reversal. Continue monitoring the live contract bid; this panel does not force an exit.";
  if(netPerContract>0&&confirmations>=2){status="TAKE_PROFIT";label="TAKE PROFIT";reason="The position is currently profitable after estimated entry and exit fees, and at least two reversal warnings oppose the position. Consider protecting the available gain.";}
  else if(netPerContract<=0&&confirmations>=2){status="EXIT_WARNING";label="EXIT RISK";reason="The position is below break-even after estimated fees and multiple market signals oppose it. Review the risk rather than assuming a recovery.";}
  else if(netPerContract>0){status="PROFIT_OPEN";label="PROFIT AVAILABLE";reason="The position is currently above break-even after estimated fees, but a confirmed reversal has not appeared. You can choose to protect the gain; this is not a prediction that price will keep rising.";}
  const qty=Math.max(1,finite(position.contracts)||finite(diagnostic.contracts)||1);
  return {status,label,can_estimate:true,ticker:position.ticker,direction,contracts:qty,entry_price:entry,entry_fee:entryFee,live_bid:bid,estimated_exit_fee:exitFee,net_per_contract:Number(netPerContract.toFixed(4)),estimated_net_total:Number((netPerContract*qty).toFixed(2)),return_pct:Number((netPerContract/(entry+entryFee)*100).toFixed(2)),reversal_confirmations:confirmations,signals:{opposing_timeframes:opposingFrames,macd_opposes:macdOpposes,fakeout_against:fakeoutAgainst,rsi_extreme:rsiExtreme},reason,advisory_only:true,automatic_exit:false};
}
export function buildExitAdvisor({positions=[],market,signal}={}) {
  return {as_of:new Date().toISOString(),advisory_only:true,automatic_exit:false,positions:positions.filter(x=>x.status==="PENDING").map(position=>{
    let diagnostic={};try{diagnostic=JSON.parse(position.diagnostic_json||"{}")}catch{}
    return evaluateExitAdvisor({position:{...position,contracts:diagnostic.contracts||1},market,signal});
  })};
}
