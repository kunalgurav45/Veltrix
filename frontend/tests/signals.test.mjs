import test from "node:test";
import assert from "node:assert/strict";
import { computeIndicators } from "../src/chart/chartData.js";
import {
  DEFAULT_WATCHLIST, forecastSignal, formatPercent, marketStats, parseWatchlist, quoteFromHistory,
  signalAgreement, technicalSignals,
} from "../src/chart/signals.js";

const series = (closes) => closes.map((close, index) => ({
  time: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10),
  open: close, high: close + 1, low: close - 1, close, volume: 1000 + index,
}));
// Mildly accelerating moves: a perfectly linear series has a constant MACD line,
// which would sit exactly on its own signal line.
const rising = series(Array.from({ length: 80 }, (_, i) => 100 + i + (i * i) / 50));
const falling = series(Array.from({ length: 80 }, (_, i) => 300 - i - (i * i) / 50));
const linear = series(Array.from({ length: 80 }, (_, i) => 100 + i));

test("formatPercent signs and rounds", () => {
  assert.equal(formatPercent(1.234), "+1.23%");
  assert.equal(formatPercent(-0.456), "-0.46%");
  assert.equal(formatPercent(0), "0.00%");
  assert.equal(formatPercent(null), "--");
  assert.equal(formatPercent(-0.001), "0.00%");
});

test("forecastSignal uses a +/-0.5% neutral band", () => {
  assert.equal(forecastSignal(2).key, "bullish");
  assert.equal(forecastSignal(0.5).key, "bullish");
  assert.equal(forecastSignal(0.49).key, "neutral");
  assert.equal(forecastSignal(-0.5).key, "bearish");
  assert.equal(forecastSignal(undefined), null);
});

test("a steady uptrend reads bullish on trend signals and overbought on RSI", () => {
  const signals = technicalSignals(rising, computeIndicators(rising));
  const byKey = Object.fromEntries(signals.map((item) => [item.key, item]));
  assert.equal(byKey["price-sma20"].tone, "bullish");
  assert.equal(byKey["price-sma50"].tone, "bullish");
  assert.equal(byKey["sma-cross"].tone, "bullish");
  assert.equal(byKey.macd.tone, "bullish");
  assert.equal(byKey.rsi.tone, "bearish");
  assert.match(byKey.rsi.reading, /overbought/);
});

test("a steady downtrend reads bearish and RSI oversold", () => {
  const byKey = Object.fromEntries(technicalSignals(falling, computeIndicators(falling)).map((item) => [item.key, item]));
  assert.equal(byKey["price-sma20"].tone, "bearish");
  assert.equal(byKey["sma-cross"].tone, "bearish");
  assert.equal(byKey.macd.tone, "bearish");
  assert.equal(byKey.rsi.tone, "bullish");
  assert.match(byKey.rsi.reading, /oversold/);
});

test("short history marks signals unavailable instead of guessing", () => {
  const short = series([10, 11, 12, 13, 14]);
  const signals = technicalSignals(short, computeIndicators(short));
  assert.ok(signals.length > 0);
  assert.ok(signals.every((item) => item.tone === "na"));
  assert.deepEqual(technicalSignals([], null), []);
});

test("signalAgreement counts only directional signals and ignores neutral forecasts", () => {
  const signals = [
    { tone: "bullish" }, { tone: "bullish" }, { tone: "bearish" }, { tone: "neutral" }, { tone: "na" },
  ];
  assert.deepEqual(signalAgreement("bullish", signals), { agree: 2, total: 3 });
  assert.deepEqual(signalAgreement("bearish", signals), { agree: 1, total: 3 });
  assert.equal(signalAgreement("neutral", signals), null);
  assert.equal(signalAgreement("bullish", [{ tone: "neutral" }]), null);
});

test("marketStats reports real change, range and average volume", () => {
  const stats = marketStats(linear);
  assert.equal(stats.last, 179);
  assert.equal(stats.change, 1);
  assert.ok(Math.abs(stats.changePercent - (1 / 178) * 100) < 1e-9);
  assert.equal(stats.high, 180);
  assert.equal(stats.low, 99);
  assert.equal(stats.windowBars, 80);
  assert.equal(stats.windowLabel, "80D");
  assert.equal(marketStats(series(Array.from({ length: 300 }, (_, i) => 50 + i))).windowLabel, "52W");
  assert.equal(marketStats([]), null);
  assert.equal(marketStats(series([5])).change, null);
});

test("quoteFromHistory uses the last two valid daily closes", () => {
  const quote = quoteFromHistory({ currency: "INR", history: linear.map((c) => ({ date: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })) });
  assert.equal(quote.price, 179);
  assert.equal(quote.change, 1);
  assert.equal(quote.currency, "INR");
  assert.equal(quoteFromHistory({ history: [] }), null);
  assert.equal(quoteFromHistory(null), null);
});

test("parseWatchlist keeps valid symbols and falls back on bad data", () => {
  assert.deepEqual(parseWatchlist('["AAPL","TCS.BO","AAPL","bad symbol","<x>"]'), ["AAPL", "TCS.BO"]);
  assert.deepEqual(parseWatchlist("not json"), DEFAULT_WATCHLIST);
  assert.deepEqual(parseWatchlist('{"a":1}'), DEFAULT_WATCHLIST);
  assert.deepEqual(parseWatchlist("[]"), []);
});
