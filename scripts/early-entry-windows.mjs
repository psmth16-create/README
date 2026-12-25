// Index only complete, quarter-hour-aligned BTC windows with enough actual
// preceding one-minute candles for the ATR and five-minute momentum baselines.
export function* earlyEntryWindowIndices(candles) {
  const minute = 60_000;
  const duration = 15 * minute;
  for (let i = 14; i + 15 < candles.length; i++) {
    const start = candles[i]?.time;
    if (!Number.isFinite(start) || start % duration !== 0) continue;
    let contiguous = true;
    for (let j = -14; j <= 15; j++) {
      if (candles[i + j]?.time !== start + j * minute) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) yield i;
  }
}
