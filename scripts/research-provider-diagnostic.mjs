import {createHmac} from "node:crypto";
const base="https://autumn-dawn-7169.psmth16.workers.dev";
if(!process.env.CLOUDFLARE_API_TOKEN)throw Error("Monitor credential not configured");
const token=createHmac("sha256",process.env.CLOUDFLARE_API_TOKEN).update("btc-dashboard-health-monitor-v1").digest("hex");
const allowed=new Set(["data-api.binance.vision","api.binance.com","api1.binance.com","api2.binance.com","api3.binance.com","external-api.kalshi.com"]);
const statuses=new Set(["WAIT_FOR_WINDOW","COLLECTING","UNAVAILABLE","EXPIRED"]);
for(let i=0;i<8;i++){
 try{
  const res=await fetch(base+"/api/snapshot",{headers:{Authorization:"Bearer "+token,Accept:"application/json"},signal:AbortSignal.timeout(45_000),cache:"no-store"});
  if(!res.ok){console.log("snapshot: HTTP "+res.status);break;}
  const candidate=(await res.json()).signal?.research_candidate;
  const status=candidate?.status;
  if(["SHADOW_WAIT","SHADOW_ENTRY","SHADOW_CONFLICT"].includes(status)){console.log("Research: completed shadow decision");break;}
  if(!statuses.has(status)){console.log("Research: unrecognized status");break;}
  console.log("Research lifecycle: "+status);
  if(candidate?.source_error){
   const issue=String(candidate.source_error);
   const found=[...issue.matchAll(/([a-z0-9.-]+) HTTP (\d{3})/gi)].filter(m=>allowed.has(m[1]));
   for(const [,host,code] of found)console.log(host+" HTTP "+code);
   if(/timeout|timed out|aborted/i.test(issue))console.log("provider timeout/abort");
   if(!found.length&&!/timeout|timed out|aborted/i.test(issue))console.log("provider transport or parse error");
   break;
  }
 }catch{console.log("snapshot transport/parse failure");break;}
 await new Promise(r=>setTimeout(r,12_000));
}
