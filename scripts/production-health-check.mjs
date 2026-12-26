import {createHmac} from "node:crypto";
import {activeQuarter,bookQuote} from "../src/market-integrity.js";
import {classifyIndicators,classifyResearchHealth,safeHistoryIssue,classifyTapeHealth} from "./health-status.mjs";
import {sanitizeWindowAudit} from "../src/paper-tape.js";
import {sanitizeCoinbaseTrialMonitor} from "../src/coinbase-flow-trial.js";
import {sealModelAudit,PREFIX} from "./model-audit-envelope.mjs";
const base = process.env.DASHBOARD_URL || "https://autumn-dawn-7169.psmth16.workers.dev";
const timeoutMs = 45000;
const monitorToken=process.env.CLOUDFLARE_API_TOKEN?createHmac("sha256",process.env.CLOUDFLARE_API_TOKEN).update("btc-dashboard-health-monitor-v1").digest("hex"):null;

async function read(path) {
  const response = await fetch(new URL(path, base), {
    cache: "no-store",
    headers: { accept: "application/json", ...(monitorToken?{Authorization:"Bearer "+monitorToken}:{}) },
    signal: AbortSignal.timeout(timeoutMs)
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(path+" returned HTTP "+response.status+(path==="/api/performance"?": "+safeHistoryIssue(body):""));
  if (!body || typeof body !== "object") throw new Error(path + " did not return JSON.");
  return body;
}

const failures = [];
const warnings = [];
const report = { checked_at: new Date().toISOString(), target: new URL(base).origin, checks: [] };
function check(name, ok, detail) {
  report.checks.push({ name, status: ok ? "PASS" : "FAIL", detail });
  if (!ok) failures.push(name + ": " + detail);
}
function warn(name, detail) {
  report.checks.push({ name, status: "WARN", detail });
  warnings.push(name + ": " + detail);
}

try {
  const health = await read("/api/health");
  check("Worker health", health.ok === true && health.service === "btc-kalshi-auto-analysis-bot", "service health returned");
  check("D1 database", health.database === true, health.database===true?"Database binding present":"Database binding missing");

  const indicators=classifyIndicators(health.paper_tape?.indicator_health);
  if(indicators.status==="WARN")warn("Live indicator activations",indicators.detail);
  else check("Live indicator activations",indicators.status==="PASS",indicators.detail);
  if(health.latest_run?.status!=="HEALTHY"&&health.latest_run?.status!=="OK"&&health.latest_run?.status!=="SUCCESS")warn("Minute collector","Tracking is unavailable or degraded.");
  const tape=classifyTapeHealth(health.paper_tape);
  if(tape.status==="WARN")warn("Independent paper decision tape",tape.detail);
  else check("Independent paper decision tape",tape.status==="PASS",tape.detail);

  // The existing one-row health call carries only model-only sample metadata.
  // Do not copy arbitrary payloads, raw market/quote data or user records.
  const recentModel=sanitizeWindowAudit(health.paper_tape?.recent_finalized_model_window);
  // Repository workflow logs may be public; never publish the private audit.
  // A privately authenticated health consumer can read the validated digest.
  report.recent_model_audit_available=Boolean(recentModel&&recentModel.verified_at<=Date.now()&&Date.now()-recentModel.close_at<=3*86400000);

  const trial=sanitizeCoinbaseTrialMonitor(health.paper_tape?.coinbase_trial_monitor);
  const trialAvailable=Boolean(trial&&trial.as_of<=Date.now()&&Date.now()-trial.as_of<=300000);
  // Only ciphertext in public logs; no trial state/result values, plaintext artifacts or errors.
  if((report.recent_model_audit_available||trialAvailable)&&monitorToken&&process.env.GITHUB_ACTIONS==="true"){
    try{let envelope;try{envelope=sealModelAudit(report.recent_model_audit_available?recentModel:null,{runId:process.env.GITHUB_RUN_ID,trialMonitor:trialAvailable?trial:null});}catch{if(!trialAvailable)throw Error("Private audit unavailable");envelope=sealModelAudit(null,{runId:process.env.GITHUB_RUN_ID,trialMonitor:trial});}console.log(PREFIX+JSON.stringify(envelope));report.private_model_audit_envelope_available=true;}catch{report.private_model_audit_envelope_available=false;}
  }

  const snapshot = await read("/api/snapshot");
  check("Snapshot response", !!snapshot.timestamp && !!snapshot.signal && !!snapshot.kalshi, "Snapshot structure returned");
  const current=activeQuarter(snapshot.kalshi?.market,Date.now())&&snapshot.kalshi?.ok&&Number(snapshot.kalshi.market.floor_strike??snapshot.kalshi.market.cap_strike)>0;
  check("Kalshi active contract",!!current,current?"Current quarter and target verified":"Current contract or target unavailable");
  const validBook=!!bookQuote(snapshot.kalshi?.orderbook,"UP");
  if(validBook)check("Kalshi order book",true,"Verified two-sided depth.");
  else if(snapshot.signal?.paper_entry?.eligible)check("Kalshi order book",false,"Eligible entry without valid depth.");
  else warn("Kalshi order book","Missing, inconsistent or thin book. Entries blocked.");
  check("Snapshot freshness",snapshot.snapshot_status==="LIVE"&&snapshot.snapshot_age_ms<=10000,"Live snapshot within age limit required.");
  if(typeof snapshot.release_version==="string"&&/^[0-9a-f-]{36}$/i.test(snapshot.release_version))report.serving_version=snapshot.release_version;
  check("Coinbase spot", snapshot.coinbase?.ok === true && Number.isFinite(snapshot.coinbase.price), snapshot.coinbase?.ok?"Coinbase connected":"Coinbase unavailable");
  check("Kraken spot", snapshot.kraken?.ok === true && Number.isFinite(snapshot.kraken.price), snapshot.kraken?.ok?"Kraken connected":"Kraken unavailable");
  check("Binance spot", snapshot.binance?.ok === true && Number.isFinite(snapshot.binance.price), snapshot.binance?.ok?"Binance connected":"Binance unavailable");
  check("Completed candle feed", snapshot.candles?.ok === true && Number(snapshot.candles.count) >= 330, "count=" + (Number(snapshot.candles?.count)||0) + "; " + (snapshot.candles?.ok?"available":"source unavailable"));
  check("Signal engine", !!snapshot.signal && ["UP", "DOWN", "WAIT"].includes(snapshot.signal.direction), "Signal engine response verified");

  const researchHealth=classifyResearchHealth(snapshot.signal?.research_candidate);
  if(researchHealth.status==="WARN")warn("Research candidate",researchHealth.detail);
  else check("Research candidate",researchHealth.status==="PASS",researchHealth.detail);

  // Performance history is a secondary D1-backed feature. A quota or temporary
  // history failure must not hide a healthy live market feed, but it is reported.
  try {
    const performance = await read("/api/performance");
    if(performance.ok===true&&performance.summary)check("Performance endpoint",true,performance.stale?"Last verified summary returned; stale.":"Verified summary returned.");
    else warn("Performance endpoint",safeHistoryIssue(performance.error));
    if(performance.stale)warn("Performance freshness","Last verified history is stale; current results are not confirmed.");
    if (performance.ok === true && performance.summary) {
      check("Learning feedback", performance.learning?.model === "SETTLEMENT_FEEDBACK_V2", performance.learning?.model==="SETTLEMENT_FEEDBACK_V2"?"Expected model returned":"Expected learning model missing");
    } else {
      warn("Learning feedback", "Skipped because the performance summary is unavailable.");
    }
  } catch (error) {
    warn("Performance / learning history", safeHistoryIssue(String(error?.message || error)));
  }
} catch (error) {
  const message=String(error?.message||"");
  const safe=/^\/api\/(health|snapshot) returned HTTP \d{3}$/.test(message)?message:"Monitor request or response unavailable.";
  failures.push("Monitor execution: "+safe);
  report.execution_error=safe;
}

report.ok = failures.length === 0;
report.degraded = warnings.length > 0;
console.log(JSON.stringify(report, null, 2));
if (warnings.length) console.warn("\nPRODUCTION HEALTH CHECK DEGRADED\n" + warnings.join("\n"));
if (failures.length) {
  console.error("\nPRODUCTION HEALTH CHECK FAILED\n" + failures.join("\n"));
  process.exitCode = 1;
}
