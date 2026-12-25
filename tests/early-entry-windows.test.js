import test from "node:test";
import assert from "node:assert/strict";
import { earlyEntryWindowIndices } from "../scripts/early-entry-windows.mjs";
const minute = 60_000;
const aligned = Date.UTC(2026, 11, 1, 0, 0);
function candles(start, length) {
  return Array.from({length}, (_, i) => ({time: start + i * minute}));
}
test("an exactly aligned history start cannot access negative candle indices", () => {
  assert.deepEqual([...earlyEntryWindowIndices(candles(aligned, 46))], [15, 30]);
});
test("a near-boundary history start excludes the insufficient previous candles", () => {
  assert.deepEqual([...earlyEntryWindowIndices(candles(aligned - minute, 50))], [16, 31]);
});
test("a missing candle cannot silently misalign a settlement or momentum sample", () => {
  const rows = candles(aligned, 76);
  rows.splice(25, 1);
  assert.deepEqual([...earlyEntryWindowIndices(rows)], [44, 59]);
});
test("the current incomplete 15-minute window is not evaluated", () => {
  assert.deepEqual([...earlyEntryWindowIndices(candles(aligned, 30))], []);
});
