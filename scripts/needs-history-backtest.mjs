import {execFileSync} from "node:child_process";
import {appendFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

// Only known presentation files can skip the network history gate. Never
// make a source/configuration/unknown file change eligible for a faster deploy.
const UI_ONLY = new Set(["public/index.html", "public/rain-glass.webm", "tests/dashboard-ui.test.js"]);
const sha = x => typeof x === "string" && /^[0-9a-f]{40}$/i.test(x) && !/^0+$/.test(x);
export function requiresFreshHistory({event,before,after,changedPaths}){
 if(event!=="push"||!sha(before)||!sha(after)||before===after||!Array.isArray(changedPaths)||!changedPaths.length)return true;
 return changedPaths.some(path=>!UI_ONLY.has(path));
}

export function determineFreshHistory({event,before,after,runGit=execFileSync}){
 if(event!=="push"||!sha(before)||!sha(after)||before===after)return true;
 try{
  // Full checkout + local Git diff avoids API/path-filter truncation. A force
  // push, missing commit, malformed diff or unexpected git failure runs the gate.
  runGit("git",["merge-base","--is-ancestor",before,after],{stdio:"ignore"});
  const diff=runGit("git",["diff","--name-only","--no-renames","-z",before,after],{encoding:"utf8",maxBuffer:4*1024*1024});
  if(typeof diff!=="string"||!diff||!diff.endsWith("\0"))return true;
  return requiresFreshHistory({event,before,after,changedPaths:diff.slice(0,-1).split("\0")});
 }catch{return true;}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const required=determineFreshHistory({event:process.env.GITHUB_EVENT_NAME,before:process.env.BEFORE_SHA,after:process.env.AFTER_SHA});
 console.log(required?"Fresh historical backtest required.":"UI-only push: full deterministic tests required; skip duplicate network history read.");
 if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,"required="+required+"\n");
}
