export function paperDirectionFromStrategy(signal={}) {
  return signal && (signal.direction === "UP" || signal.direction === "DOWN") ? signal.direction : null;
}

export function evaluatePaperEntry({direction,market,secondsRemaining,maximumSpread=0.12,blockedReason=null}={}) {
  const side = direction === "UP" || direction === "DOWN" ? direction : null;
  const result = (status,reason,extra={}) => ({status,eligible:false,direction:side,reason,...extra});
  if (!side) return result("NO_DIRECTION","No live UP or DOWN entry setup is available.");
  if (blockedReason) return result("BLOCKED",String(blockedReason));
  if (!market?.ticker) return result("BLOCKED","No verified active Kalshi contract is available.");
  if (!Number.isFinite(Number(secondsRemaining)) || Number(secondsRemaining) <= 60)
    return result("BLOCKED","More than 60 seconds must remain in the contract.");
  const dollars = value => {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return n > 1 ? n / 100 : n;
  };
  const ask = dollars(side === "UP" ? (market.yes_ask_dollars ?? market.yes_ask) : (market.no_ask_dollars ?? market.no_ask));
  const bid = dollars(side === "UP" ? (market.yes_bid_dollars ?? market.yes_bid) : (market.no_bid_dollars ?? market.no_bid));
  if (ask === null || bid === null || ask <= 0 || ask >= 1 || bid <= 0 || bid >= 1)
    return result("BLOCKED","A valid two-sided Kalshi quote is required.",{bid,ask});
  if (bid >= ask) return result("BLOCKED","Kalshi bid/ask is crossed or locked; no simulated fill.",{bid,ask});
  const spread = Number((ask - bid).toFixed(4));
  if (spread > maximumSpread)
    return result("BLOCKED","Kalshi spread is wider than the 12¢ paper-entry limit.",{bid,ask,spread,maximum_spread:maximumSpread});
  const fee = Math.ceil((0.07 * ask * (1 - ask) - 1e-10) * 100) / 100;
  if (ask + fee >= 1)
    return result("BLOCKED","Entry price plus estimated taker fee leaves no positive maximum payout.",{bid,ask,spread,fee});
  return {status:"ELIGIBLE",eligible:true,direction:side,bid,ask,spread,fee,unit_cost:Number((ask+fee).toFixed(2)),maximum_spread:maximumSpread,price_quality:"TWO_SIDED_QUOTE_VALIDATED_NOT_EDGE_VALIDATED",reason:"Valid two-sided quote and spread; profitability is not established because calibrated win probabilities are unavailable."};
}
