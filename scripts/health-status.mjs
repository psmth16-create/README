// Only fixed descriptions are returned: no contract identifiers, prices, directions,
// raw provider URLs, tokens, or private prediction reasons are printed in Actions logs.
export function classifyResearchHealth(candidate){
 if(!candidate||candidate.mode!=="SHADOW_ONLY")return {status:"FAIL",detail:"Research shadow status is missing or invalid."};
 switch(candidate.status){
  case "WAIT_FOR_WINDOW":return {status:"PASS",detail:"Research decision window has not opened yet."};
  case "SHADOW_ENTRY":case "SHADOW_WAIT":case "SHADOW_CONFLICT":
   return {status:"PASS",detail:"Research decision available (shadow only)."};
  case "COLLECTING":
   return {status:"WARN",detail:candidate.source_error==="Research storage unavailable"?"Independent research storage unavailable; waiting to retry.":candidate.source_error?"Research provider unavailable; waiting to retry.":"Research decision inputs not yet complete."};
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
