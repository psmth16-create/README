// Only fixed descriptions are returned: no contract identifiers, prices, directions,
// raw provider URLs, tokens, or private prediction reasons are printed in Actions logs.
export function classifyResearchHealth(candidate){
 if(!candidate||candidate.mode!=="SHADOW_ONLY")return {status:"FAIL",detail:"Research shadow status is missing or invalid."};
 switch(candidate.status){
  case "WAIT_FOR_WINDOW":return {status:"PASS",detail:"Research decision window has not opened yet."};
  case "EXPLORATORY_CANDIDATE":case "EXPLORATORY_WAIT":case "SHADOW_ENTRY":case "SHADOW_WAIT":case "SHADOW_CONFLICT":
   return {status:"PASS",detail:"Research decision available (shadow only)."};
  case "COLLECTING":
   return {status:"WARN",detail:candidate.source_error?"Research provider unavailable; waiting to retry.":"Research decision inputs not yet complete."};
  case "EXPIRED":return {status:"WARN",detail:"Research window expired; waiting for next active contract."};
  case "UNAVAILABLE":return {status:"WARN",detail:"Research contract, strike or timing unavailable."};
  default:return {status:"FAIL",detail:"Research status not recognized."};
 }
}
export function safeHistoryIssue(value){
 const message=typeof value==="string"?value:JSON.stringify(value||{});
 if(/no such table:\s*dashboard_reports|dashboard report table not yet created/i.test(message))return "Dashboard report table not yet created; migration retry pending.";
 if(/quota|daily.*limit|row reads|rows_read|free tier|too many requests/i.test(message))return "Database quota or rate limit; retry after reset.";
 if(/no verified dashboard report|next verified dashboard report/i.test(message))return "Waiting for next verified dashboard report.";
 return "History unavailable; inspect authorized deployment diagnostics.";
}
// Fixed messages only; never echo contract data, errors or the DO response.
export function classifyTapeHealth(tape,now=Date.now()){
 if(!tape||tape.ok!==true)return {status:"WARN",detail:"Independent paper decision tape unavailable."};
 if(tape.status==="COLLECTING")return {status:"WARN",detail:"Independent tape started; waiting for its first observation."};
 if(tape.status==="EMPTY"||!Number.isFinite(tape.latest_observation_at))return {status:"WARN",detail:"Independent tape has no confirmed observations after startup."};
 if(tape.status==="STALE"||now-tape.latest_observation_at>=180000||tape.latest_observation_at>now+60000)return {status:"WARN",detail:"Independent paper tape observation is stale or invalid."};
 if(tape.status==="GAP")return {status:"WARN",detail:"Independent tape recorded a missing or invalid market snapshot."};
 if(tape.status!=="HEALTHY")return {status:"WARN",detail:"Independent paper tape status is unrecognized."};
 return {status:"PASS",detail:"Independent paper tape observation is fresh."};
}

// Never pass raw indicator names or observations to a public workflow.
export function classifyIndicators(audit,now=Date.now()){
 if(!audit||!Number.isSafeInteger(audit.samples)||audit.samples<=0||!Number.isSafeInteger(audit.last)||audit.last>now+60000||now-audit.last>=180000)
  return {status:"WARN",detail:"Live indicator counters missing or delayed."};
 const values=Object.values(audit.counts||{});
 if(values.length<22||!Array.isArray(audit.flags)||values.some(x=>!x||["up","down","neutral","conflict","unavailable"].reduce((a,k)=>a+(Number.isSafeInteger(x[k])&&x[k]>=0?x[k]:NaN),0)!==audit.samples))
  return {status:"FAIL",detail:"Indicator counter integrity check failed."};
 const n=audit.flags.length;
 return {status:n?"WARN":"PASS",detail:audit.samples+" scheduled samples. "+(n?n+" missing-input or zero-activation reviews in owner console.":audit.samples<200?"Collecting toward 200 valid observations.":"No activation alerts.")};
}
