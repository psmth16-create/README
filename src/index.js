import { analyzeMarket } from "./strategy.js";

const BASE="https://external-api.kalshi.com/trade-api/v2";
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Cache-Control":"no-store"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...CORS,"Content-Type":"application/json"}});
async function getJson(url,init={}){
  const r=await fetch(url,{...init,headers:{"Accept":"application/json",...(init.headers||{})}});
  if(!r.ok)throw new Error("HTTP "+r.status+" from "+new URL(url).hostname);
  return r.json();
}
function binanceCandle(row){return {time:Number(row[0]),open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[5])};}
function coinbaseCandle(row){return {time:Number(row[0])*1000,low:Number(row[1]),high:Number(row[2]),open:Number(row[3]),close:Number(row[4]),volume:Number(row[5])};}
function krakenCandle(row){return {time:Number(row[0])*1000,open:Number(row[1]),high:Number(row[2]),low:Number(row[3]),close:Number(row[4]),volume:Number(row[6])};}
function firstKrakenResult(result){return result?.result?Object.entries(result.result).find(([key])=>key!=="last")?.[1]:null;}
function bestBid(levels){if(!Array.isArray(levels)||!levels.length)return null;return Number(levels.reduce((a,b)=>Number(b[0])>Number(a[0])?b:a,levels[0])[0]);}
function topSize(levels){if(!Array.isArray(levels)||!levels.length)return null;return Number(levels.reduce((a,b)=>Number(b[0])>Number(a[0])?b:a,levels[0])[1]);}
function depthSize(levels,n=5){if(!Array.isArray(levels))return 0;return levels.slice().sort((a,b)=>Number(b[0])-Number(a[0])).slice(0,n).reduce((sum,row)=>sum+Number(row[1]||0),0);}
async function snapshot(){
  const results=await Promise.allSettled([
    getJson(BASE+"/markets?series_ticker=KXBTC15M&status=open&limit=100"),
    getJson("https://api.coinbase.com/v2/prices/BTC-USD/spot"),
    getJson("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT"),
    getJson("https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=500"),
    getJson("https://api.kraken.com/0/public/Ticker?pair=XBTUSD"),
    getJson("https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1")
  ]);
  const out={timestamp:new Date().toISOString(),kalshi:{ok:false,error:null,market:null,orderbook:null},coinbase:{ok:false,price:null,error:null},binance:{ok:false,price:null,error:null},kraken:{ok:false,price:null,error:null},candles:{ok:false,count:0,source:null,error:null},signal:{direction:"WAIT",setup:"NONE",confidence:null,reasons:["Signal not evaluated."],executable:false,mode:"PAPER_ONLY"}};
  if(results[0].status==="fulfilled"){
    try{
      const markets=results[0].value.markets||[],now=Date.now();
      // Kalshi's status filter is "open", but returned market.status is normally "active".
      const market=markets.filter(m=>m&&["active","open"].includes(String(m.status||"").toLowerCase()))
        .map(m=>({...m,_close:Date.parse(m.close_time||m.expiration_time||m.latest_expiration_time||"")}))
        .filter(m=>Number.isFinite(m._close)&&m._close>now)
        .sort((a,b)=>a._close-b._close)[0];
      if(!market)out.kalshi.error="No future active KXBTC15M contract returned. Verify the series ticker and market listing.";
      else{
        const bookData=await getJson(BASE+"/markets/"+encodeURIComponent(market.ticker)+"/orderbook");
        const book=bookData.orderbook_fp||bookData.orderbook||{};
        const yes=book.yes_dollars||book.yes||[],no=book.no_dollars||book.no||[];
        const yb=bestBid(yes),nb=bestBid(no);
        const orderbook={yes_bids:yes,no_bids:no,yes_bid_size:depthSize(yes),no_bid_size:depthSize(no),yes_best_size:topSize(yes),no_best_size:topSize(no),yes_ask:nb===null?null:1-nb,no_ask:yb===null?null:1-yb};
        out.kalshi={ok:true,market:{
          ticker:market.ticker,title:market.title||market.subtitle||market.ticker,
          close_time:market.close_time||market.expiration_time||market.latest_expiration_time||null,open_time:market.open_time||null,
          floor_strike:market.floor_strike??null,cap_strike:market.cap_strike??null,
          yes_bid:market.yes_bid_dollars??market.yes_bid??yb,yes_ask:market.yes_ask_dollars??market.yes_ask??orderbook.yes_ask,
          no_bid:market.no_bid_dollars??market.no_bid??nb,no_ask:market.no_ask_dollars??market.no_ask??orderbook.no_ask,
          last_price:market.last_price_dollars??market.last_price??null,volume:market.volume_fp??market.volume??null,
          open_interest:market.open_interest_fp??market.open_interest??null,rules_primary:market.rules_primary||null,
          rules_secondary:market.rules_secondary||null,reference_price:market.reference_price||null
        },orderbook};
      }
    }catch(e){out.kalshi.error=String(e.message||e);}
  }else out.kalshi.error=String(results[0].reason);
  if(results[1].status==="fulfilled"){out.coinbase.ok=true;out.coinbase.price=Number(results[1].value.data?.amount);}else out.coinbase.error=String(results[1].reason);
  if(results[2].status==="fulfilled"){out.binance.ok=true;out.binance.price=Number(results[2].value.price);}else out.binance.error=String(results[2].reason);
  if(results[4].status==="fulfilled"){const ticker=firstKrakenResult(results[4].value);out.kraken.ok=!!ticker;out.kraken.price=ticker?Number(ticker.c?.[0]):null;if(!ticker||!Number.isFinite(out.kraken.price))out.kraken.error="Kraken returned no usable BTC/USD ticker";}else out.kraken.error=String(results[4].reason);
  let candles=[];
  if(results[3].status==="fulfilled"){
    candles=(results[3].value||[]).map(binanceCandle).filter(c=>Object.values(c).every(Number.isFinite)&&c.time+60000<=Date.now()).sort((a,b)=>a.time-b.time);
    out.candles={ok:candles.length>=35,count:candles.length,source:"Binance BTCUSDT 1-minute klines",error:null};
  }else{
    out.candles.error=String(results[3].reason);
    try{
      if(results[5].status!=="fulfilled")throw new Error(String(results[5].reason));
      const rows=firstKrakenResult(results[5].value)||[];
      candles=rows.map(krakenCandle).filter(c=>Object.values(c).every(Number.isFinite)&&c.time+60000<=Date.now()).sort((a,b)=>a.time-b.time);
      out.candles={ok:candles.length>=35,count:candles.length,source:"Kraken XBT/USD 1-minute OHLC",error:null};
    }catch(krakenError){
      try{
        const fallback=await getJson("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60",{headers:{"User-Agent":"BTC-Kalshi-PaperBot/1.0"}});
        candles=(fallback||[]).map(coinbaseCandle).filter(c=>Object.values(c).every(Number.isFinite)&&c.time+60000<=Date.now()).sort((a,b)=>a.time-b.time);
        out.candles={ok:candles.length>=35,count:candles.length,source:"Coinbase Exchange BTC-USD 1-minute candles (fallback)",error:null};
      }catch(e){out.candles={ok:false,count:0,source:null,error:"Kraken: "+String(krakenError.message||krakenError)+"; Coinbase: "+String(e.message||e)};}
    }
  }
  if(!out.kraken.ok&&candles.length&&String(out.candles.source||"").startsWith("Kraken")){out.kraken.ok=true;out.kraken.price=candles[candles.length-1].close;out.kraken.source="Kraken latest completed 1-minute candle (ticker fallback)";out.kraken.error=null;}
  out.candles.series=candles.slice(-180);
  out.signal=analyzeMarket({candles,market:out.kalshi.market,orderbook:out.kalshi.orderbook,spotFeeds:{coinbase:out.coinbase,kraken:out.kraken},now:Date.now()});
  return out;
}
export default {async fetch(request,env){
  const url=new URL(request.url);
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(url.pathname==="/api/health")return json({ok:true,service:"btc-kalshi-auto-analysis-bot",time:new Date().toISOString(),mode:"PAPER_ONLY"});
  if(url.pathname==="/api/market-result"){
    const ticker=url.searchParams.get("ticker")||"";
    if(!/^KXBTC15M-[A-Z0-9-]+$/i.test(ticker))return json({ok:false,error:"Invalid BTC 15-minute market ticker."},400);
    try{const data=await getJson(BASE+"/markets/"+encodeURIComponent(ticker));const m=data.market||{};return json({ok:true,ticker:m.ticker||ticker,status:m.status||null,result:m.result||null,settlement_value_dollars:m.settlement_value_dollars??null,settlement_ts:m.settlement_ts||m.settled_time||null});}
    catch(e){return json({ok:false,ticker,error:String(e.message||e)},502);}
  }
  if(url.pathname==="/api/snapshot"||url.pathname==="/api/signal"){
    try{return json(await snapshot());}catch(e){return json({ok:false,error:String(e.message||e),timestamp:new Date().toISOString()},502);}
  }
  if(url.pathname.startsWith("/api/"))return json({error:"Not found"},404);
  return env.ASSETS.fetch(request);
}};
