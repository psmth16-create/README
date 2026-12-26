import {CHECKPOINT_MODEL,contractCheckpointForecast} from "./checkpoint-forecast-score.js";
import {contractCheckpointQuote,quoteFeeTicks} from "./checkpoint-quote-attribution.js";

// Fixed, prospective research hypothesis. No entry recommendation, position,
// simulated fill, auto tuning or model change. Never use settlement to select.
export const CHECKPOINT_POLICY_ID="EARLIEST_HIGH_12_9_COST80_V1";
const HORIZONS=Object.freeze([3,6]),COST_CAP=8000,SLIPPAGE=100,MAX_AGE=10000;
const directions=["UP","DOWN"],directional=x=>directions.includes(x);
const reasons=["FORECAST_MISSING","FORECAST_LATE","FORECAST_UNAVAILABLE","FORECAST_UNVERIFIED","NEUTRAL","NOT_HIGH","QUOTE_MISSING","QUOTE_LATE","QUOTE_UNAVAILABLE","QUOTE_UNVERIFIED","COST_ABOVE_80","SELECTED","NOT_CONSIDERED_AFTER_ENTRY"];
const reject=(prefix,status)=>prefix+"_"+(["MISSING","LATE","UNAVAILABLE","UNVERIFIED"].includes(status)?status:"UNVERIFIED");
export function chooseCheckpointPolicy(contract){
 const considered={};let selected=null;
 for(const h of HORIZONS){
  if(selected){considered[h]="NOT_CONSIDERED_AFTER_ENTRY";continue;}
  const p=contractCheckpointForecast(contract,h);
  if(p?.status!=="CAPTURED"){considered[h]=reject("FORECAST",p?.status);continue;}
  if(!directional(p.direction)){considered[h]="NEUTRAL";continue;}
  if(!p.confidence_high){considered[h]="NOT_HIGH";continue;}
  const q=contractCheckpointQuote(contract,h);
  if(q?.status!=="CAPTURED"){considered[h]=reject("QUOTE",q?.status);continue;}
  const side=q.sides[p.direction],cost=side.ask_ticks+side.estimated_fee_ticks;
  // A valid quote record has already verified book clock, exact timestamps,
  // complementary normalized prices, depth and the same estimated fee formula.
  if(!Number.isSafeInteger(cost)||cost<=0){considered[h]="QUOTE_UNVERIFIED";continue;}
  if(cost>COST_CAP){considered[h]="COST_ABOVE_80";continue;}
  considered[h]="SELECTED";
  selected={elapsed_minutes:h,direction:p.direction,ask_ticks:side.ask_ticks,fee_ticks:side.estimated_fee_ticks,cost_ticks:cost};
 }
 return {considered,selected};
}
const priceTicks=p=>typeof p==="number"&&Number.isFinite(p)&&p>0&&p<1&&Math.abs(p-Math.round(p*10000)/10000)<1e-7?Math.round(p*10000):null;
const centsTicks=p=>typeof p==="number"&&Number.isFinite(p)&&p>=0&&p<=1&&Math.abs(p-Math.round(p*10000)/10000)<1e-7?Math.round(p*10000):null;
// Comparator is only earliest existing observed PRE-D1 quote-eligible signal;
// not an actual ledger position or execution. If first marked eligible record
// lacks exact verified cost/timing evidence, do not select a later replacement.
export function chooseObservedBenchmark(contract){
 const o=(contract.observations||[]).filter(x=>x.quote_eligible===true).slice().sort((a,b)=>a.observed_at-b.observed_at)[0];
 if(!o)return {status:"NO_OBSERVED_ELIGIBLE_SIGNAL",selected:null};
 const q=o.quote,side=o.strategy,bookAt=o.research_features_v1?.book?.at,times=[o.snapshot_started_at,o.snapshot_at,o.decision_at,o.observed_at];
 const bid=priceTicks(q?.bid),ask=priceTicks(q?.ask),fee=centsTicks(q?.estimated_fee);
 if(o.scoring_policy!=="FRESH_BOOK_V1"||o.open!==contract.open||o.close!==contract.close||o.ticker!==contract.ticker||o.eligible!==true||!directional(side)||o.decision!=="BUY "+side||
  !times.every(Number.isSafeInteger)||times.some(t=>t<contract.open||t>=contract.close)||o.snapshot_started_at>o.snapshot_at||o.snapshot_at>o.decision_at||o.decision_at>o.observed_at||o.observed_at-o.snapshot_started_at>MAX_AGE||
  !Number.isSafeInteger(bookAt)||bookAt<o.snapshot_started_at||bookAt>o.decision_at||o.observed_at-bookAt>MAX_AGE||q?.source!=="NORMALIZED_ORDER_BOOK"||!Number.isSafeInteger(q.depth)||q.depth<1||
  bid===null||ask===null||bid>=ask||fee!==quoteFeeTicks(ask))return {status:"UNVERIFIED_FIRST_SIGNAL",selected:null};
 return {status:"OBSERVED_ELIGIBLE_QUOTE",selected:{direction:side,ask_ticks:ask,fee_ticks:fee,cost_ticks:ask+fee}};
}
const economics=()=>({entries:0,correct:0,ask_ticks:0,fee_ticks:0,payout_ticks:0});
const sides=()=>({UP:economics(),DOWN:economics()});
const checkpoints=()=>Object.fromEntries(HORIZONS.map(h=>[h,Object.fromEntries(reasons.map(k=>[k,0]))]));
const newBucket=()=>({version:1,policy:CHECKPOINT_POLICY_ID,model:CHECKPOINT_MODEL,finalized:0,no_entry:0,by_direction:sides(),checkpoints:checkpoints(),
 benchmark:{statuses:{NO_OBSERVED_ELIGIBLE_SIGNAL:0,UNVERIFIED_FIRST_SIGNAL:0,OBSERVED_ELIGIBLE_QUOTE:0},by_direction:sides()}});
function economic(row,p,result){row.entries++;if(p.direction===result){row.correct++;row.payout_ticks+=10000;}row.ask_ticks+=p.ask_ticks;row.fee_ticks+=p.fee_ticks;}
// Caller already owns the existing exact-ticker finalization dedup transaction.
export function scoreCheckpointPolicyContract(bucket,contract,start){
 if(!Number.isFinite(start)||!Number.isSafeInteger(contract.open)||contract.open<start||contract.official_status!=="finalized"||!directional(contract.result))return;
 const versions=bucket.checkpoint_policy_versions??={},r=versions[CHECKPOINT_POLICY_ID]??=newBucket();
 r.finalized++;
 const {considered,selected}=chooseCheckpointPolicy(contract);
 for(const h of HORIZONS)r.checkpoints[h][considered[h]]++;
 if(selected)economic(r.by_direction[selected.direction],selected,contract.result);else r.no_entry++;
 const benchmark=chooseObservedBenchmark(contract);
 r.benchmark.statuses[benchmark.status]++;
 if(benchmark.selected)economic(r.benchmark.by_direction[benchmark.selected.direction],benchmark.selected,contract.result);
}
const fraction=(a,b)=>b?a/b:null;
function add(a,b){for(const k of Object.keys(a))if(typeof a[k]==="number"){if(Number.isSafeInteger(b?.[k])&&b[k]>=0)a[k]+=b[k];}else add(a[k],b?.[k]);}
function money(n,entries){return entries?n/10000:null;}
function describe(r,windows){
 const cost=r.ask_ticks+r.fee_ticks,net=r.payout_ticks-cost,stressCost=cost+SLIPPAGE*r.entries,stressNet=r.payout_ticks-stressCost;
 return {entries:r.entries,correct:r.correct,wrong:r.entries-r.correct,accuracy:fraction(r.correct,r.entries),coverage:fraction(r.entries,windows),
  total_quoted_ask:money(r.ask_ticks,r.entries),estimated_fees:money(r.fee_ticks,r.entries),total_estimated_cost:money(cost,r.entries),hypothetical_settlement_value:money(r.payout_ticks,r.entries),hypothetical_net:money(net,r.entries),net_roi:fraction(net,cost),
  slippage_1c_same_sample:{additional_cost:money(SLIPPAGE*r.entries,r.entries),total_estimated_cost:money(stressCost,r.entries),hypothetical_net:money(stressNet,r.entries),net_roi:fraction(stressNet,stressCost)}};
}
function combine(rows,windows){const total=economics();for(const d of directions)add(total,rows[d]);return {...describe(total,windows),by_direction:Object.fromEntries(directions.map(d=>[d,describe(rows[d],windows)]))};}
export function checkpointPolicySummary(buckets,start,now){
 const total=newBucket();
 if(Number.isFinite(start))for(const b of buckets){
  const c=b?.checkpoint_policy_versions?.[CHECKPOINT_POLICY_ID];
  if(c?.version!==1||c.policy!==CHECKPOINT_POLICY_ID||c.model!==CHECKPOINT_MODEL)continue;
  if(Number.isSafeInteger(c.finalized)&&c.finalized>=0)total.finalized+=c.finalized;
  if(Number.isSafeInteger(c.no_entry)&&c.no_entry>=0)total.no_entry+=c.no_entry;
  add(total.by_direction,c.by_direction);add(total.checkpoints,c.checkpoints);add(total.benchmark,c.benchmark);
 }
 const result=combine(total.by_direction,total.finalized);
 return {version:1,policy:CHECKPOINT_POLICY_ID,model:CHECKPOINT_MODEL,status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,as_of:new Date(now).toISOString(),retention_days:30,
  validation_status:"FIXED_HYPOTHESIS_NOT_PROMOTED",
  scope:"Pre-registered prospective paper research, not entry recommendation or confirmed fill. First qualifying observed high-confidence directional +3 or +6 forecast with same-time verified one-unit quote, total ask plus estimated fee <= $0.80; never later reselect or enter twice. Held to official binary settlement. Observed finalized cohort only; VOID, unseen and unresolved excluded. Missing/late/unverified skipped, never imputed. Net ROI is total hypothetical net divided by total estimated cost across the nonoverlapping selected entries, not a per-entry guarantee. 1c slippage on same sample, no reselection. No tuning or promotion in this cohort; new rules need independently frozen validation and adequate fresh samples.",
  max_estimated_unit_cost:COST_CAP/10000,elapsed_minutes:HORIZONS,finalized:total.finalized,no_entry:total.no_entry,...result,
  considered_by_checkpoint:HORIZONS.map(h=>({elapsed_minutes:h,remaining_minutes:15-h,considered:total.finalized-total.checkpoints[h].NOT_CONSIDERED_AFTER_ENTRY,selected:total.checkpoints[h].SELECTED,counts:total.checkpoints[h]})),
  observed_pre_d1_benchmark:{scope:"Separate same-cohort earliest existing pre-D1 quote-eligible signal with verified normalized one-unit cost and clock; not actual recorded trades, fills or D1 risk-approved positions. Unverified first marked signal stays unverified; no later replacement.",statuses:total.benchmark.statuses,...combine(total.benchmark.by_direction,total.finalized)}};
}
