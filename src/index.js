import { analyzeMarket } from "./strategy.js";

const BASE = "https://external-api.kalshi.com/trade-api/v2";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {
  status, headers: { ...CORS, "Content-Type": "application/json" }
});
async function getJson(url, init={}) {
  const r=await fetch(url,{...init,headers:{"Accept":"application/json",...(init.headers||{})}});
  if(!r.ok) throw new Error("HTTP "+r.status+" from "+new URL(url).hostname);
  return r.json();
}
function toCandle(row){
  // Coinbase Exchange candle: [time, low, high, open, close, volume]
  return {time:Number(row[0])*1000,low:Number(row[1]),high:Number(row[2]),open:Number(row[3]),close:Number(row[4]),volume:Number(row[5])};
}
function bestBid(levels){
  if(!Array.isArray(levels)||!levels.length)return null;
  const x=levels.reduce((best,row)=>Number(row[0])>Number(best[0])?row:best,levels[0]);
  return Number(x[0]);
}
function topSize(levels){
  if(!Array.isArray(levels)||!levels.length)return null;
  const x=levels.reduce((best,row)=>Number(row[0])>Number(best[0])?row:best,levels[0]);
  return Number(x[1]);
}
async function snapshot(){
  const results=await Promise.allSettled([
    getJson(BASE+"/markets?series_ticker=KXBTC15M&status=open&limit=100"),
    getJson("https://api.coinbase.com/v2/prices/BTC-USD/spot"),
    getJson("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT"),
    getJson("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60",{headers:{"User-Agent":"BTC-Kalshi-PaperBot/1.0"}})
  ]);
  const out={timestamp:new Date().toISOString(),kalshi:{ok:false,error:null,market:null,orderbook:null},coinbase:{ok:false,price:null,error:null},binance:{ok:false,price:null,error:null},signal:{direction:"WAIT",setup:"NONE",confidence:null,reasons:["Signal not evaluated."],executable:false,mode:"PAPER_ONLY"}};
  let candles=[];
  if(results[0].status==="fulfilled"){
    try{
      const markets=results[0].value.markets||[];
      const now=Date.now();
      const market=markets.filter(m=>m&&(!m.status||m.status==="open"||m.status==="active"))
        .map(m=>({...m,_close:Date.parse(m.close_time||m.expiration_time||m.latest_expiration_time||"")}))
        .filter(m=>Number.isFinite(m._close)&&m._close>now)
        .sort((a,b)=>a._close-b._close)[0];
      if(!market) out.kalshi.error="No future open KXBTC15M contract returned.";
      else {
        const bookData=await getJson(BASE+"/markets/"+encodeURIComponent(market.ticker)+"/orderbook");
        const book=bookData.orderbook_fp||bookData.orderbook||{};
        const yes=book.yes_dollars||book.yes||[];
        const no=book.no_dollars||book.no||[];
        const yesBid=bestBid(yes),noBid=bestBid(no);
        const orderbook={yes_bids:yes,no_bids:no,yes_bid_size:topSize(yes),no_bid_size:topSize(no),yes_ask:noBid===null?null:1-noBid,no_ask:yesBid===null?null:1-yesBid};
        out.kalshi={ok:true,market:{
          ticker:market.ticker,title:market.title||market.subtitle||market.ticker,
          close_time:market.close_time||market.expiration_time||market.latest_expiration_time||null,
          open_time:market.open_time||null,floor_strike:market.floor_strike??null,cap_strike:market.cap_strike??null,
          yes_bid:market.yes_bid_dollars??market.yes_bid??yesBid,
          yes_ask:market.yes_ask_dollars??market.yes_ask??orderbook.yes_ask,
          no_bid:market.no_bid_dollars??market.no_bid??noBid,
          no_ask:market.no_ask_dollars??market.no_ask??orderbook.no_ask,
          last_price:market.last_price_dollars??market.last_price??null,
          volume:market.volume_fp??market.volume??null,
          open_interest:market.open_interest_fp??market.open_interest??null,
          rules_primary:market.rules_primary||null,rules_secondary:market.rules_secondary||null
        },orderbook};
      }
    }catch(e){out.kalshi.error=String(e.message||e);}
  }else out.kalshi.error=String(results[0].reason);
  if(results[1].status==="fulfilled"){out.coinbase.ok=true;out.coinbase.price=Number(results[1].value.data?.amount);}
  else out.coinbase.error=String(results[1].reason);
  if(results[2].status==="fulfilled"){out.binance.ok=true;out.binance.price=Number(results[2].value.price);}
  else out.binance.error=String(results[2].reason);
  if(results[3].status==="fulfilled"){
    candles=(results[3].value||[]).map(toCandle).filter(c=>Object.values(c).every(Number.isFinite)).filter(c=>c.time+60000<=Date.now()).sort((a,b)=>a.time-b.time);
    out.candles={ok:true,source:"Coinbase Exchange BTC-USD 1m",count:candles.length};
  }else out.candles={ok:false,error:String(results[3].reason),count:0};
  out.signal=analyzeMarket({candles,market:out.kalshi.market,now:Date.now()});
  return out;
}
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
    if(url.pathname==="/api/health")return json({ok:true,service:"btc-kalshi-paper-bot",time:new Date().toISOString(),mode:"PAPER_ONLY"});
    if(url.pathname==="/api/snapshot"||url.pathname==="/api/signal"){
      try{return json(await snapshot());}
      catch(e){return json({ok:false,error:String(e.message||e),timestamp:new Date().toISOString()},502);}
    }
    if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
    return env.ASSETS.fetch(request);
  }
};
