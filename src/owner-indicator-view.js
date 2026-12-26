// Owner-only descriptive view of already-captured inputs. No provider or storage work.
import {indicatorSample,INDICATOR_KEYS} from './indicator-health.js';
import {sanitizeIndicatorStates} from './indicator-outcomes.js';
import {captureResearchFeatures,sanitizeResearchFeatures} from './tape-features.js';
const empty=()=>Object.fromEntries(INDICATOR_KEYS.map(key=>[key,null]));
export function ownerIndicatorView(snapshot,now=Date.now()){
 const unavailable={version:1,status:'UNAVAILABLE',ticker:null,decision_at:null,states:empty()};
 if(snapshot?.snapshot_status!=='LIVE'||snapshot?.snapshot_stale===true||snapshot?.kalshi?.ok!==true)return unavailable;
 const start=Date.parse(snapshot.snapshot_started_at),decision=snapshot.signal?.paper_entry?.decision_at,market=snapshot.kalshi.market;
 const features=sanitizeResearchFeatures(captureResearchFeatures(snapshot,now),{start,decision,observed:now});
 if(!features||!market?.ticker)return unavailable;
 return {version:1,status:'AVAILABLE',ticker:market.ticker,decision_at:decision,states:sanitizeIndicatorStates(indicatorSample(snapshot.signal),features)||empty()};
}
