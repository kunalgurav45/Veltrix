import assert from "node:assert/strict";
import test from "node:test";
import {
  RANGES, buildLegend, candleSeriesData, computeIndicators, forecastLineData, formatChartTime, formatPrice,
  histogramData, indicatorLineData, indicatorNotes, intradayViewStart, normalizeDailyCandles, normalizeIntradayCandles,
  normalizeTimeKey, rangeStartDate, resolveDailyRange, sliceIndicators, volumeSeriesData,
} from "../src/chart/chartData.js";

function dailyHistory(count, start = "2025-01-01") {
  const first = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + i + Math.sin(i / 4) * 3;
    return { date: new Date(first + i * 86400000).toISOString().slice(0, 10), open: close - 1, high: close + 2, low: close - 2, close, volume: 1000 + i };
  });
}

test("range list matches the requested selectors", () => {
  assert.deepEqual(RANGES.filter((r) => r.key !== "CUSTOM").map((r) => r.key), ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "MAX"]);
  assert.deepEqual(RANGES.filter((r) => r.kind === "intraday").map((r) => r.key), ["1D", "1W"]);
});

test("normalizeDailyCandles drops invalid rows, de-duplicates and sorts", () => {
  const rows = [
    { date: "2025-01-03", open: 3, high: 4, low: 2, close: 3.5, volume: 30 },
    { date: "2025-01-01", open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { date: "2025-01-02", open: 2, high: 3, low: 1, close: Number.NaN, volume: 20 },
    { date: "2025-01-04", open: 2, high: 3, low: 1, close: 0, volume: 20 },
    { date: "bad-date", open: 1, high: 1, low: 1, close: 1, volume: 1 },
    { date: "2025-01-01", open: 1, high: 2, low: 0.5, close: 1.75, volume: null },
    null,
  ];
  const result = normalizeDailyCandles(rows);
  assert.deepEqual(result.map((c) => c.time), ["2025-01-01", "2025-01-03"]);
  assert.equal(result[0].close, 1.75);
  assert.equal(result[0].volume, 0);
});

test("normalizeIntradayCandles requires integer epoch seconds and ascending order", () => {
  const result = normalizeIntradayCandles([
    { time: 200, open: 1, high: 2, low: 1, close: 2, volume: 5 },
    { time: 100, open: 1, high: 2, low: 1, close: 1.5, volume: 5 },
    { time: "x", open: 1, high: 2, low: 1, close: 1.5, volume: 5 },
    { time: 150.5, open: 1, high: 2, low: 1, close: 1.5, volume: 5 },
  ]);
  assert.deepEqual(result.map((c) => c.time), [100, 200]);
});

test("rangeStartDate uses calendar months and clamps month ends", () => {
  assert.equal(rangeStartDate("2026-03-31", 1), "2026-02-28");
  assert.equal(rangeStartDate("2024-03-31", 1), "2024-02-29");
  assert.equal(rangeStartDate("2026-10-12", 12), "2025-10-12");
  assert.equal(rangeStartDate("2026-10-12", 60), "2021-10-12");
  assert.equal(rangeStartDate("", 3), "");
  assert.equal(rangeStartDate("2026-10-12", null), "");
});

test("resolveDailyRange: MAX, 1M, custom and an inverted custom range", () => {
  const candles = normalizeDailyCandles(dailyHistory(150));
  assert.deepEqual(resolveDailyRange(candles, "MAX"), { from: "", to: candles.at(-1).time, start: 0, end: 150, invalid: false });
  const month = resolveDailyRange(candles, "1M");
  assert.equal(candles[month.start].time >= month.from, true);
  assert.equal(candles[month.start - 1].time < month.from, true);
  assert.equal(month.end, 150);
  const custom = resolveDailyRange(candles, "CUSTOM", "2025-01-10", "2025-01-20");
  assert.equal(custom.end - custom.start, 11);
  assert.equal(resolveDailyRange(candles, "CUSTOM", "2025-02-01", "2025-01-20").invalid, true);
  assert.equal(resolveDailyRange(candles, "CUSTOM", "2030-01-01", "").end - resolveDailyRange(candles, "CUSTOM", "2030-01-01", "").start, 0);
});

test("indicators computed on full history give a warmed-up SMA 50 inside a 1M view", () => {
  const candles = normalizeDailyCandles(dailyHistory(150));
  const full = computeIndicators(candles);
  const view = resolveDailyRange(candles, "1M");
  const visible = sliceIndicators(full, view.start, view.end);
  assert.equal(visible.sma50.length, view.end - view.start);
  assert.equal(visible.sma50[0] !== null, true, "first visible bar must already have an SMA 50");
  const manual = candles.slice(view.start - 49, view.start + 1).reduce((sum, c) => sum + c.close, 0) / 50;
  assert.ok(Math.abs(visible.sma50[0] - manual) < 1e-9);
  const isolated = computeIndicators(candles.slice(view.start, view.end));
  assert.equal(isolated.sma50[0], null, "computing on the slice alone would be wrong (no warm-up)");
});

test("series builders never invent points for warm-up bars", () => {
  const candles = normalizeDailyCandles(dailyHistory(30));
  const { sma20 } = computeIndicators(candles);
  const points = indicatorLineData(candles, sma20);
  assert.equal(points.length, 11);
  assert.equal(points[0].time, candles[19].time);
  assert.deepEqual(candleSeriesData(candles)[0], { time: candles[0].time, open: candles[0].open, high: candles[0].high, low: candles[0].low, close: candles[0].close });
});

test("volume bars are coloured by candle direction", () => {
  const data = volumeSeriesData([
    { time: "2025-01-01", open: 1, close: 2, volume: 10 }, { time: "2025-01-02", open: 2, close: 1, volume: 20 },
  ], "UP", "DOWN");
  assert.deepEqual(data.map((d) => d.color), ["UP", "DOWN"]);
  assert.deepEqual(data.map((d) => d.value), [10, 20]);
});

test("histogramData colours by sign and skips nulls", () => {
  const candles = [{ time: "a" }, { time: "b" }, { time: "c" }];
  assert.deepEqual(histogramData(candles, [null, 1, -1], "U", "D"), [
    { time: "b", value: 1, color: "U" }, { time: "c", value: -1, color: "D" },
  ]);
});

test("forecastLineData starts at the last real close and only moves forward", () => {
  const last = { time: "2025-06-10", close: 200 };
  const result = forecastLineData(last, [
    { date: "2025-06-09", predicted: 1 }, { date: "2025-06-11", predicted: 201 },
    { date: "2025-06-11", predicted: 202 }, { date: "2025-06-12", predicted: Number.NaN }, { date: "2025-06-13", predicted: 203 },
  ]);
  assert.deepEqual(result, [{ time: "2025-06-10", value: 200 }, { time: "2025-06-11", value: 201 }, { time: "2025-06-13", value: 203 }]);
  assert.deepEqual(forecastLineData({ time: 1700000000, close: 5 }, [{ date: "2025-06-11", predicted: 1 }]), []);
  assert.deepEqual(forecastLineData(last, []), []);
  assert.deepEqual(forecastLineData(null, [{ date: "2025-06-11", predicted: 1 }]), []);
});

test("normalizeTimeKey and formatChartTime handle strings, business days and epoch seconds", () => {
  assert.equal(normalizeTimeKey({ year: 2026, month: 3, day: 9 }), "2026-03-09");
  assert.equal(normalizeTimeKey("2026-03-09"), "2026-03-09");
  assert.equal(normalizeTimeKey(1700000000), 1700000000);
  assert.equal(formatChartTime("2026-03-09"), "09 Mar 2026");
  assert.equal(formatChartTime({ year: 2026, month: 12, day: 1 }), "01 Dec 2026");
  assert.equal(formatChartTime(Date.UTC(2026, 9, 8, 9, 15) / 1000), "08 Oct 2026 09:15");
  assert.equal(formatChartTime(undefined), "");
});

test("price formatting follows currency conventions and never prints NaN", () => {
  assert.equal(formatPrice(1234567.891, "INR"), "₹12,34,567.89");
  assert.equal(formatPrice(1234.5, "USD"), "$1,234.50");
  assert.equal(formatPrice(null, "USD"), "--");
  assert.equal(formatPrice(Number.NaN, "INR"), "--");
});

test("buildLegend reports date, OHLC, volume, change and enabled studies", () => {
  const candles = normalizeDailyCandles(dailyHistory(60));
  const indicators = computeIndicators(candles);
  const index = 59;
  const legend = buildLegend({
    candle: candles[index], previousClose: candles[index - 1].close, indicators, index, currency: "USD",
    enabled: { sma20: true, sma50: true, macd: true, bollinger: true, rsi14: false },
  });
  assert.equal(legend.title, formatChartTime(candles[index].time));
  assert.deepEqual(legend.ohlc.map((row) => row.label), ["O", "H", "L", "C"]);
  assert.equal(legend.ohlc[3].value, formatPrice(candles[index].close, "USD"));
  assert.equal(legend.volume, "1,059");
  assert.match(legend.change.text, /^[+-]\d+\.\d{2}%$/);
  assert.deepEqual(legend.studies.map((s) => s.key), ["sma20", "sma50", "bollinger", "macd"]);
  assert.equal(buildLegend({ candle: null }), null);
  const early = buildLegend({ candle: candles[3], previousClose: null, indicators, index: 3, currency: "USD", enabled: { sma50: true } });
  assert.equal(early.change, null);
  assert.equal(early.studies[0].text, "--");
});

test("indicatorNotes flags insufficient history, partial warm-up and missing volume", () => {
  const short = normalizeDailyCandles(dailyHistory(30));
  const shortInd = computeIndicators(short);
  const enabled = { sma20: true, sma50: true, macd: true, rsi14: true, volume: true };
  const notes = indicatorNotes({ enabled, candleCount: 30, indicators: shortInd, visibleStart: 0, visibleEnd: 30, visibleCandles: short });
  assert.equal(notes.find((n) => n.key === "sma50").level, "warn");
  assert.match(notes.find((n) => n.key === "sma50").text, /needs at least 50 bars.*only 30 available/);
  assert.equal(notes.find((n) => n.key === "macd").level, "warn");
  assert.equal(notes.find((n) => n.key === "sma20").level, "info");
  assert.equal(notes.find((n) => n.key === "rsi14").level, "info");
  assert.equal(notes.some((n) => n.key === "volume"), false);

  const long = normalizeDailyCandles(dailyHistory(150));
  const longInd = computeIndicators(long);
  const clean = indicatorNotes({ enabled: { sma50: true, macd: true }, candleCount: 150, indicators: longInd, visibleStart: 100, visibleEnd: 150, visibleCandles: long.slice(100) });
  assert.deepEqual(clean, []);

  const noVolume = long.slice(0, 5).map((c) => ({ ...c, volume: 0 }));
  const volNotes = indicatorNotes({ enabled: { volume: true }, candleCount: 5, indicators: longInd, visibleStart: 0, visibleEnd: 5, visibleCandles: noVolume });
  assert.equal(volNotes[0].key, "volume");
});

test("intradayViewStart maps the API index onto normalised candles by timestamp", () => {
  const raw = [100, 200, 300, 400].map((time) => ({ time, open: 1, high: 2, low: 1, close: 1.5, volume: 1 }));
  assert.equal(intradayViewStart(raw, normalizeIntradayCandles(raw), 2), 2);
  const withBadRow = [raw[0], { ...raw[1], close: Number.NaN }, raw[2], raw[3]];
  assert.equal(intradayViewStart(withBadRow, normalizeIntradayCandles(withBadRow), 2), 1);
  assert.equal(intradayViewStart(raw, normalizeIntradayCandles(raw), 99), 0);
  assert.equal(intradayViewStart(undefined, [], 0), 0);
});
