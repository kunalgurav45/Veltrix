import assert from "node:assert/strict";
import test from "node:test";
import {
  ADVANCED_CHART_TYPES, averageTrueRange, baselineReference, heikinAshiCandles, isAdvancedChartType, niceBoxSize,
  renkoBoxSize, renkoBricks, renkoIndexFromTime, renkoSeriesData, renkoTime,
} from "../src/chart/advancedCharts.js";

const bar = (time, close, spread = 1) => ({ time, open: close, high: close + spread, low: close - spread, close, volume: 10 });
const closes = (values) => values.map((value, i) => bar(`d${i}`, value));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !== ${b}`);

test("chart type list and guard", () => {
  assert.deepEqual(ADVANCED_CHART_TYPES.map(([key]) => key), ["heikinashi", "renko", "baseline"]);
  assert.equal(isAdvancedChartType("renko"), true);
  assert.equal(isAdvancedChartType("candles"), false);
});

test("Heikin-Ashi follows the standard formulas and keeps time and volume", () => {
  const candles = [
    { time: "a", open: 10, high: 14, low: 8, close: 12, volume: 5 },
    { time: "b", open: 12, high: 16, low: 11, close: 15, volume: 7 },
  ];
  const [first, second] = heikinAshiCandles(candles);
  near(first.close, 11); near(first.open, 11); near(first.high, 14); near(first.low, 8);
  near(second.close, 13.5); near(second.open, 11); near(second.high, 16); near(second.low, 11);
  assert.equal(second.time, "b"); assert.equal(second.volume, 7);
  assert.deepEqual(heikinAshiCandles([]), []);
});

test("Heikin-Ashi high/low always bracket open and close", () => {
  const data = Array.from({ length: 50 }, (_, i) => bar(`d${i}`, 100 + Math.sin(i) * 8, 2));
  for (const c of heikinAshiCandles(data)) {
    assert.ok(c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close));
  }
});

test("ATR and box size", () => {
  assert.equal(averageTrueRange([bar("a", 10)]), null);
  near(averageTrueRange(closes([10, 10, 10])), 2);
  assert.equal(niceBoxSize(3.14159), 3.1);
  assert.equal(niceBoxSize(0.0456), 0.046);
  assert.equal(niceBoxSize(0), null);
  assert.equal(renkoBoxSize(closes([100])), 1); // single bar: 1% of the close
  assert.equal(renkoBoxSize([]), null);
});

test("Renko: trend bricks, two-box reversal, multi-brick jump", () => {
  const { bricks, boxSize } = renkoBricks(closes([100, 101, 103, 104.2, 102, 100, 98, 99, 97.5, 101, 106]), 2);
  assert.equal(boxSize, 2);
  assert.deepEqual(bricks.map((b) => [b.direction, b.open, b.close, b.time]), [
    [1, 100, 102, "d2"], [1, 102, 104, "d3"],
    [-1, 102, 100, "d5"], [-1, 100, 98, "d6"],
    [1, 100, 102, "d10"], [1, 102, 104, "d10"], [1, 104, 106, "d10"],
  ]);
  bricks.forEach((b, i) => { assert.equal(b.index, i); assert.equal(b.high, Math.max(b.open, b.close)); assert.equal(b.low, Math.min(b.open, b.close)); });
});

test("Renko: a single box of reversal is ignored, moves inside a box add nothing", () => {
  assert.equal(renkoBricks(closes([100, 100.5, 99.5, 101.9, 98.1]), 2).bricks.length, 0);
  const { bricks } = renkoBricks(closes([100, 102, 101, 100.5]), 2);
  assert.equal(bricks.length, 1); // 100 -> 102 only; 100.5 is within one box of the brick open
});

test("Renko: bricks are contiguous and never exceed the cap", () => {
  const wave = closes(Array.from({ length: 400 }, (_, i) => 100 + Math.sin(i / 5) * 30 + i * 0.1));
  const { bricks } = renkoBricks(wave, 1);
  for (let i = 1; i < bricks.length; i += 1) {
    const prev = bricks[i - 1]; const cur = bricks[i];
    near(Math.abs(cur.close - cur.open), 1);
    if (cur.direction === prev.direction) near(cur.open, prev.close); else near(cur.open, prev.open);
  }
  const capped = renkoBricks(wave, 1, 50);
  assert.ok(capped.bricks.length <= 50 && capped.boxSize > 1);
});

test("Renko: empty or invalid input gives no bricks; synthetic time slots round-trip", () => {
  assert.deepEqual(renkoBricks([], 2), { boxSize: null, bricks: [] });
  assert.deepEqual(renkoBricks(closes([1, 2]), 0), { boxSize: null, bricks: [] });
  const { bricks } = renkoBricks(closes([100, 103, 106]), 2);
  const data = renkoSeriesData(bricks);
  assert.ok(data.every((d, i) => i === 0 || d.time > data[i - 1].time));
  assert.equal(renkoIndexFromTime(renkoTime(7)), 7);
});

test("Baseline reference is the first close on screen", () => {
  assert.equal(baselineReference(closes([250, 260])), 250);
  assert.equal(baselineReference([]), null);
});
