import test from "node:test";
import assert from "node:assert/strict";
import { supertrend } from "../src/chart/indicators.js";
import { computeIndicators, indicatorNotes, sliceIndicators, supertrendSeriesData, buildLegend } from "../src/chart/chartData.js";
import { TIMEFRAMES, effectiveTimeframe, intervalForPeriod, intervalQuery, periodForTimeframe } from "../src/chart/timeframes.js";

const bar = (time, close, spread = 1) => ({ time, open: close, high: close + spread, low: close - spread, close, volume: 100 });
// Rising for 20 bars, then falling for 20 bars.
const candles = [...Array.from({ length: 20 }, (_, i) => bar(`2026-01-${String(i + 1).padStart(2, "0")}`, 100 + i * 2)),
  ...Array.from({ length: 20 }, (_, i) => bar(`2026-02-${String(i + 1).padStart(2, "0")}`, 138 - i * 3))];

test("first value appears at index period - 1, nothing is back-filled", () => {
  const { line, direction } = supertrend(candles, 10, 3);
  assert.ok(line.slice(0, 9).every((v) => v === null));
  assert.ok(Number.isFinite(line[9]));
  assert.ok(direction.slice(0, 9).every((v) => v === null));
});

test("uptrend line sits below price, downtrend line above, and it flips", () => {
  const { line, direction } = supertrend(candles, 10, 3);
  assert.equal(direction[15], 1);
  assert.ok(line[15] < candles[15].close);
  assert.equal(direction.at(-1), -1);
  assert.ok(line.at(-1) > candles.at(-1).close);
  assert.ok(direction.includes(1) && direction.includes(-1));
});

test("the active band only ratchets in the trend's favour", () => {
  const { line, direction } = supertrend(candles, 10, 3);
  for (let i = 11; i < candles.length; i += 1) {
    if (direction[i] === 1 && direction[i - 1] === 1) assert.ok(line[i] >= line[i - 1] - 1e-9);
    if (direction[i] === -1 && direction[i - 1] === -1) assert.ok(line[i] <= line[i - 1] + 1e-9);
  }
});

test("matches a hand-computed ATR seed on constant bars", () => {
  const flat = Array.from({ length: 12 }, (_, i) => bar(i + 1, 100, 1)); // TR = 2 every bar -> ATR 2
  const { line, direction } = supertrend(flat, 10, 3);
  assert.equal(direction[9], -1); // close === hl2, not above it -> downtrend start
  assert.equal(line[9], 100 + 3 * 2); // hl2 + mult * ATR
});

test("short history and bad bars give gaps, not invented values", () => {
  assert.ok(supertrend(candles.slice(0, 5), 10, 3).line.every((v) => v === null));
  const bad = candles.map((c) => ({ ...c }));
  bad[12].close = NaN;
  assert.equal(supertrend(bad, 10, 3).line[12], null);
  assert.ok(Number.isFinite(supertrend(bad, 10, 3).line[13]));
  assert.throws(() => supertrend(candles, 0, 3), RangeError);
});

test("computeIndicators / sliceIndicators carry supertrend", () => {
  const all = computeIndicators(candles);
  const cut = sliceIndicators(all, 5, 30);
  assert.equal(cut.supertrend.line.length, 25);
  assert.equal(cut.supertrend.direction[0], all.supertrend.direction[5]);
});

test("series data splits trends and uses whitespace to break the line", () => {
  const { up, down } = supertrendSeriesData(candles, computeIndicators(candles).supertrend);
  assert.equal(up.length, down.length);
  assert.ok(up.some((p) => "value" in p) && up.some((p) => !("value" in p)));
  up.forEach((p, i) => assert.ok(("value" in p) !== ("value" in down[i])));
});

test("legend and notes understand supertrend", () => {
  const indicators = computeIndicators(candles);
  const legend = buildLegend({ candle: candles[15], previousClose: 98, indicators, index: 15, enabled: { supertrend: true }, currency: "INR" });
  assert.match(legend.studies[0].text, /Up$/);
  const notes = indicatorNotes({ enabled: { supertrend: true }, candleCount: 5, indicators, visibleStart: 0, visibleEnd: 5, visibleCandles: candles.slice(0, 5) });
  assert.match(notes[0].text, /Supertrend \(10, 3\) needs at least 10 bars/);
});

test("timeframes: dropdown shows what is on screen", () => {
  assert.deepEqual(TIMEFRAMES.map((t) => t.key), ["5m", "15m", "1h", "1D"]);
  assert.equal(effectiveTimeframe(null, "1D"), "5m");
  assert.equal(effectiveTimeframe(null, "1W"), "15m");
  assert.equal(effectiveTimeframe("1h", "1W"), "1h");
  assert.equal(effectiveTimeframe(null, "3M"), "1D");
});

test("timeframes: choosing one picks a sensible range", () => {
  assert.equal(periodForTimeframe("15m", "3M"), "1W");
  assert.equal(periodForTimeframe("1h", "1D"), "1D");
  assert.equal(periodForTimeframe("1D", "1W"), "3M");
  assert.equal(periodForTimeframe("1D", "1Y"), "1Y");
  assert.equal(intervalForPeriod("1h", "1W"), "1h");
  assert.equal(intervalForPeriod("1h", "3M"), null);
  assert.equal(intervalQuery(null), "");
  assert.equal(intervalQuery("1h"), "&interval=1h");
});
