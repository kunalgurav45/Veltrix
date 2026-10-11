import assert from "node:assert/strict";
import test from "node:test";
import { bollinger, ema, macd, rsi, sma } from "../src/chart/indicators.js";

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

// Closing prices of the classic 14-period RSI worked example. The expected values below were
// produced by an independent Python implementation of Wilder smoothing (not copied from the JS code).
const WILDER = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28,
  46.28, 46.00, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57,
  43.42, 42.66, 43.13];

test("sma matches hand-computed values and leaves warm-up as null", () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(sma([1, 2], 3), [null, null]);
  assert.deepEqual(sma([], 3), []);
});

test("sma refuses an invalid period and ignores windows holding bad data", () => {
  assert.throws(() => sma([1, 2, 3], 0), RangeError);
  assert.throws(() => sma([1, 2, 3], 2.5), RangeError);
  assert.deepEqual(sma([1, 2, NaN, 4, 5, 6], 2), [null, 1.5, null, null, 4.5, 5.5]);
});

test("ema is seeded with the SMA and then recursive", () => {
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  const values = [10, 11, 12, 13, 12, 11];
  const result = ema(values, 3);
  close(result[2], 11);
  close(result[3], 12);
  close(result[4], 12);
  close(result[5], 11.5);
  assert.deepEqual(ema([1, 2], 3), [null, null]);
});

test("rsi matches an independent Wilder-smoothing calculation", () => {
  const result = rsi(WILDER, 14);
  assert.equal(result.slice(0, 14).every((value) => value === null), true);
  close(result[14], 70.46, 0.01);
  close(result[15], 66.25, 0.01);
  close(result[16], 66.48, 0.01);
  close(result[17], 69.35, 0.01);
  close(result[18], 66.29, 0.01);
  close(result[19], 57.92, 0.01);
});

test("rsi edge cases: monotonic rise, flat line, too little data", () => {
  const rising = Array.from({ length: 30 }, (_, i) => 100 + i);
  assert.equal(rsi(rising, 14)[29], 100);
  assert.equal(rsi(new Array(30).fill(50), 14)[29], 50);
  const falling = Array.from({ length: 30 }, (_, i) => 100 - i);
  assert.equal(rsi(falling, 14)[29], 0);
  assert.equal(rsi(rising.slice(0, 14), 14).every((value) => value === null), true);
  assert.ok(rsi(rising, 14).filter((value) => value !== null).every((value) => value >= 0 && value <= 100));
});

test("macd starts at the right bars and histogram = macd - signal", () => {
  const values = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.2);
  const { macd: line, signal, histogram } = macd(values);
  assert.equal(line.findIndex((v) => v !== null), 25);
  assert.equal(signal.findIndex((v) => v !== null), 33);
  assert.equal(histogram.findIndex((v) => v !== null), 33);
  for (let i = 33; i < 80; i += 1) close(histogram[i], line[i] - signal[i]);
  const fast = ema(values, 12);
  const slow = ema(values, 26);
  close(line[40], fast[40] - slow[40]);
});

test("macd of a flat series is zero and of a rising series is positive", () => {
  const flat = macd(new Array(60).fill(10));
  assert.ok(flat.macd.filter((v) => v !== null).every((v) => Math.abs(v) < 1e-12));
  const rising = macd(Array.from({ length: 60 }, (_, i) => 10 + i));
  assert.ok(rising.macd[59] > 0);
  assert.throws(() => macd([1, 2, 3], 26, 12, 9), RangeError);
});

test("macd with fewer than 26 bars has no values at all", () => {
  const result = macd(Array.from({ length: 25 }, (_, i) => 10 + i));
  for (const series of Object.values(result)) assert.ok(series.every((v) => v === null));
});

test("bollinger bands use the population standard deviation", () => {
  const result = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
  close(result.middle[7], 5);
  close(result.upper[7], 9);
  close(result.lower[7], 1);
  assert.equal(result.upper[6], null);
});

test("bollinger bands collapse onto the average for a flat series", () => {
  const result = bollinger(new Array(25).fill(7), 20, 2);
  assert.equal(result.upper[24], 7);
  assert.equal(result.lower[24], 7);
  assert.equal(result.middle[18], null);
});
