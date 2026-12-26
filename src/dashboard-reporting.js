// Read-only dashboard summaries are produced by the scheduled collector, never by a visitor reload.
// Keep the last genuine report in memory and, where available, the Cloudflare edge cache.
// D1 remains the source of truth. Staleness is measured from generated_at, not the last HTTP request.
export const REPORT_POLICIES = Object.freeze({
 performance: {refreshMs:900000,maxAgeMs:1020000,readMs:60000},
 backtest: {refreshMs:21600000,maxAgeMs:22200000,readMs:300000}
});
const CACHE_ORIGIN="https://autumn-dawn-7169.psmth16.workers.dev";
function edgeRequest(key){return new Request(CACHE_ORIGIN+"/__dashboard_reporting_v1/"+key);}
function validRecord(record){
 return record&&record.data?.ok===true&&Number.isFinite(Date.parse(record.generated_at));
}
function unpack(row){
 if(!row)return null;
 try{const record={generated_at:row.generated_at,data:JSON.parse(row.payload_json)};return validRecord(record)?record:null;}catch{return null;}
}
function newest(a,b){return !a?b:!b?a:Date.parse(a.generated_at)>=Date.parse(b.generated_at)?a:b;}
function present(record,policy,now,error=null){
 if(!validRecord(record))return {ok:false,error:error||"No verified dashboard report has been generated yet; waiting for the next collector run.",stale:true,generated_at:null,refresh_interval_ms:policy.refreshMs};
 const age=Math.max(0,now-Date.parse(record.generated_at)),stale=Boolean(error)||age>policy.maxAgeMs;
 return {...record.data,generated_at:record.generated_at,cache_age_ms:age,refresh_interval_ms:policy.refreshMs,stale,...(stale?{warning:"Showing the last verified "+(record.data.backtest?"historical backtest":"paper tracking")+" report; newer database data is unavailable or delayed.",...(error?{database_error:error}:{})}:{})};
}
export function createDashboardReportReader({now=Date.now,edge=null}={}){
 const local=new Map(),inFlight=new Map();
 return {
  async read(env,key){
   const policy=REPORT_POLICIES[key];if(!policy)throw new Error("Unknown dashboard report.");
   const ts=now(),previous=local.get(key);
   if(previous&&ts-previous.checkedAt<policy.readMs)return present(previous.record,policy,ts,previous.error);
   if(inFlight.has(key))return inFlight.get(key);
   const work=(async()=>{
    let prior=previous?.record||null;
    try{
     const response=await edge?.match(edgeRequest(key));
     const cached=response?await response.json():null;
     if(validRecord(cached?.record)){
      prior=newest(prior,cached.record);
      if(ts-Number(cached.checkedAt)<policy.readMs&&prior===cached.record){
       local.set(key,{record:prior,checkedAt:Number(cached.checkedAt),error:null});
       return present(prior,policy,ts);
      }
     }
    }catch{/* Edge cache is best-effort; never an authority for fills. */}
    try{
     if(!env?.DB)throw new Error("Persistent database is unavailable.");
     const row=await env.DB.prepare("SELECT generated_at,payload_json FROM dashboard_reports WHERE cache_key=?").bind(key).first();
     const record=unpack(row);
     if(!record)throw new Error("No verified dashboard report has been generated yet; waiting for the next collector run.");
     const checkedAt=now();
     local.set(key,{record,checkedAt,error:null});
     try{await edge?.put(edgeRequest(key),new Response(JSON.stringify({record,checkedAt}),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=604800"}}));}catch{}
     return present(record,policy,checkedAt);
    }catch(err){
     const error=String(err?.message||err),checkedAt=now();
     local.set(key,{record:prior,checkedAt,error});
     return present(prior,policy,checkedAt,error);
    }
   })();
   inFlight.set(key,work);
   try{return await work;}finally{inFlight.delete(key);}
  }
 };
}
export async function refreshDashboardReport(env,key,build,now=Date.now()){
 const policy=REPORT_POLICIES[key];if(!policy||!env?.DB)throw new Error("Dashboard report database unavailable.");
 const previous=await env.DB.prepare("SELECT generated_at FROM dashboard_reports WHERE cache_key=?").bind(key).first();
 if(previous&&Number.isFinite(Date.parse(previous.generated_at))&&now-Date.parse(previous.generated_at)<policy.refreshMs-60000)return false;
 const data=await build();
 if(!data||data.ok!==true)throw new Error(data?.error||"Could not generate a verified report.");
 const payload=JSON.stringify(data);
 if(new TextEncoder().encode(payload).length>1700000)throw new Error("Dashboard report exceeds the safe D1 payload size; retaining last verified report.");
 const generated=new Date(now).toISOString();
 await env.DB.prepare("INSERT INTO dashboard_reports(cache_key,generated_at,payload_json) VALUES(?,?,?) ON CONFLICT(cache_key) DO UPDATE SET generated_at=excluded.generated_at,payload_json=excluded.payload_json WHERE excluded.generated_at>dashboard_reports.generated_at").bind(key,generated,payload).run();
 return true;
}
// Once per 15-minute settlement window, two minutes after quarter-hour close.
// The collector itself remains every minute; only expensive materialization changes.
export function isReportRefreshSlot(scheduledAt){return new Date(scheduledAt).getUTCMinutes()%15===2;}
// Run heavy backtest only every six hours, after the UTC 00:10 recovery window.
export function isBacktestRefreshSlot(scheduledAt){
 const d=new Date(scheduledAt);return d.getUTCHours()%6===0&&d.getUTCMinutes()===14;
}
export function isMaintenanceSlot(scheduledAt){
 const date=new Date(scheduledAt);return date.getUTCHours()===0&&[20,50].includes(date.getUTCMinutes());
}
export function validVisitorId(id){return typeof id==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);}
export const ACTIVE_VISITOR_MS=120000;
