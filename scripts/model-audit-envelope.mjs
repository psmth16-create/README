import {createPublicKey,createPrivateKey,createHash,publicEncrypt,privateDecrypt,createCipheriv,createDecipheriv,randomBytes,constants} from "node:crypto";
import {sanitizeWindowAudit} from "../src/paper-tape.js";
import {sanitizeCoinbaseTrialMonitor} from "../src/coinbase-flow-trial.js";

// Public key only. Private counterpart must never enter this repository,
// workflow secrets, log output or artifact storage.
export const MONITOR_AUDIT_PUBLIC_KEY=`-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAkmUemPkoGFu97Yq9vCC6
s8EJbAb2P3y4D4FEUkrgXcqL5Oi7a7bbYBm5jrz/6NmMQEOp2Ddk4XuA0M09F92n
63It34YQSOrR5IhvgvFx+6iphEOaDow7iV7qhAc73ikH2n6EyA2FBFgeXv5KCNKC
t08OXgwkT0hKcUGThxJTPb58BfOGOG63q0wzmLk9ryqrBqa2wvqSrkqoB/HMHPnC
jHvZEJuzkdnMLaV3s8tTOsf3bHsSgNjjP9YvCJKZwT1kieBtXO/Vnsn1n3ZMjF8N
ASgg4mm34g7EvkCVtJmxS+u0cHQgvX+xo37ddquu92+53lpf0fRk+1mzlTWVzxgY
TAVPk7yV9NDsOt+nOyB6QLHh7zE52ag2S9ofvAfGlvSNj43hL9UhX20fdA95Xu3s
iipBna2Ayb4WNapGlcapyYvgXF9R41N8xCnOnaxvTPK4QkcjPWSOEm5rqap87PiT
MBtvdogQQKXhaks3bRbsW4O59+/i8N7fabPxh6xU5ZXdAgMBAAE=
-----END PUBLIC KEY-----
`;
export const MONITOR_AUDIT_KEY_ID="15a5f9e975ae4ebd2aabb4162c90afd22b51442ab3e4eaf1c7def401f18ab591";
export const PREFIX="BTC_PRIVATE_MODEL_AUDIT_V1 ";
const MAX_BYTES=8192,MAX_ENVELOPE=16000,VERSION=1,ALGORITHM="RSA-OAEP-SHA256+A256GCM";
const runIdValid=v=>typeof v==="string"&&/^\d{1,20}$/.test(v);
const validDate=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const aad=id=>Buffer.from("btc-paper-model-audit:v1:"+id,"utf8");
const rsa={padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"};
function validPublic(key){
 const k=key?.type==="public"?key:createPublicKey(key);
 if(k.asymmetricKeyType!=="rsa"||k.asymmetricKeyDetails?.modulusLength!==3072)throw Error("Invalid audit public key");
 return k;
}
export function auditKeyId(key){
 return createHash("sha256").update(validPublic(key).export({type:"spki",format:"der"})).digest("hex");
}
function decode(v,n,exact=false){
 if(typeof v!=="string"||v.length>Math.ceil(n/3)*4||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(v))throw Error("Invalid audit envelope");
 const b=Buffer.from(v,"base64");
 if((exact?b.length!==n:b.length<1||b.length>n)||b.toString("base64")!==v)throw Error("Invalid audit envelope");
 return b;
}
export function sealModelAudit(model,{publicKey=MONITOR_AUDIT_PUBLIC_KEY,expectedKeyId=MONITOR_AUDIT_KEY_ID,runId,checkedAt=new Date().toISOString(),trialMonitor=null}={}){
 const digest=model==null?null:sanitizeWindowAudit(model),trial=trialMonitor==null?null:sanitizeCoinbaseTrialMonitor(trialMonitor),checked=Date.parse(checkedAt);
 if((model!=null&&!digest)||(trialMonitor!=null&&!trial)||(!digest&&!trial)||!runIdValid(runId)||!validDate(checkedAt)||(digest&&(digest.verified_at>checked||checked-digest.close_at>3*86400000))||(trial&&(trial.as_of>checked||checked-trial.as_of>300000)))throw Error("Invalid private audit");
 const pub=validPublic(publicKey),kid=auditKeyId(pub);
 if(kid!==expectedKeyId)throw Error("Invalid audit key ID");
 const plaintext=Buffer.from(JSON.stringify({version:VERSION,run_id:runId,checked_at:checkedAt,model_window:digest,coinbase_trial_monitor:trial}),"utf8");
 if(plaintext.length>MAX_BYTES)throw Error("Invalid model audit size");
 const k=randomBytes(32),iv=randomBytes(12);
 try{
  const cipher=createCipheriv("aes-256-gcm",k,iv,{authTagLength:16});
  cipher.setAAD(aad(kid));
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return {version:VERSION,algorithm:ALGORITHM,key_id:kid,wrapped_key:publicEncrypt({key:pub,...rsa},k).toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")};
 }finally{k.fill(0);plaintext.fill(0);}
}

// For private local consumer only. Pass known GitHub run ID from connector,
// never accept arbitrary public ciphertext as proof of a legitimate reading.
export function openModelAudit(line,{privateKey,expectedRunId}={}){
 if(typeof line!=="string"||line.length>MAX_ENVELOPE||!line.startsWith(PREFIX)||!runIdValid(expectedRunId))throw Error("Invalid audit envelope");
 let e;
 try{e=JSON.parse(line.slice(PREFIX.length));}catch{throw Error("Invalid audit envelope");}
 if(e?.version!==VERSION||e.algorithm!==ALGORITHM||typeof e.key_id!=="string"||!/^[a-f0-9]{64}$/.test(e.key_id))throw Error("Invalid audit envelope");
 const priv=privateKey?.type==="private"?privateKey:createPrivateKey(privateKey);
 const kid=auditKeyId(createPublicKey(priv));
 if(kid!==e.key_id)throw Error("Invalid audit key ID");
 const iv=decode(e.iv,12,true),tag=decode(e.tag,16,true),wrapped=decode(e.wrapped_key,384,true),ciphertext=decode(e.ciphertext,MAX_BYTES);
 const k=privateDecrypt({key:priv,...rsa},wrapped);
 let plain;
 try{
  if(k.length!==32)throw Error("Invalid audit key");
  const decipher=createDecipheriv("aes-256-gcm",k,iv,{authTagLength:16});
  decipher.setAAD(aad(kid));decipher.setAuthTag(tag);
  plain=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  const p=JSON.parse(plain.toString("utf8")),digest=p?.model_window==null?null:sanitizeWindowAudit(p.model_window),trial=p?.coinbase_trial_monitor==null?null:sanitizeCoinbaseTrialMonitor(p.coinbase_trial_monitor),checked=Date.parse(p?.checked_at);
  if(p?.version!==VERSION||p.run_id!==expectedRunId||!validDate(p.checked_at)||(p.model_window!=null&&!digest)||(p.coinbase_trial_monitor!=null&&!trial)||(!digest&&!trial)||(digest&&(digest.verified_at>checked||checked-digest.close_at>3*86400000))||(trial&&(trial.as_of>checked||checked-trial.as_of>300000)))throw Error("Invalid private audit");
  return {version:VERSION,run_id:p.run_id,checked_at:p.checked_at,model_window:digest,coinbase_trial_monitor:trial};
 }finally{k.fill(0);plain?.fill(0);}
}
