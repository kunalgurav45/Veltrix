import assert from "node:assert/strict";
import test from "node:test";
import { ichimoku, stochastic, vwap } from "../src/chart/indicators.js";
import {
  INDICATORS, buildLegend, computeIndicators, ichimokuSeriesData, indicatorNotes, projectedTimes, sliceIndicators, vwapSeriesData,
} from "../src/chart/chartData.js";
import { IchimokuCloud, cloudPoints, cloudPolygons } from "../src/chart/ichimokuCloud.js";

// Deterministic OHLCV. The expected numbers below come from an independent pandas implementation
// (rolling max/min, shift, groupby cumsum), not from the JS code under test.
function bars(count) {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + 10 * Math.sin(i / 5) + i * 0.2;
    return {
      open: close - 0.3 * Math.cos(i), high: close + 1 + (i % 3) * 0.3, low: close - 1 - (i % 4) * 0.25, close, volume: 1000 + ((i * 37) % 500),
    };
  });
}
function weekdays(count, start = "2025-01-01") {
  const out = [];
  const date = new Date(`${start}T00:00:00Z`);
  while (out.length < count) {
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) out.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return out;
}
const daily = bars(90).map((bar, i) => ({ ...bar, time: weekdays(90)[i] }));
const base = Date.UTC(2025, 2, 3, 9, 15) / 1000;
const intraday = bars(100).map((bar, i) => ({ ...bar, time: base + Math.floor(i / 25) * 86400 + (i % 25) * 900 }));

const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const check = (values, expected) => {
  for (const [index, want] of Object.entries(expected)) {
    if (want === null) assert.equal(values[index], null, `index ${index} should be null`);
    else close(values[index], want);
  }
};

const REF = {"stoch_k": {"13": null, "14": null, "15": 40.270273290491126, "16": 22.591080885075844, "17": 11.479465673866065, "40": 94.4620210650548, "89": 15.14314882330918}, "stoch_d": {"14": null, "15": null, "16": null, "17": 24.780273283144343, "18": 14.411374678575882, "40": 94.51972303214795, "89": 11.202238911217783}, "tenkan": {"7": null, "8": 106.09786801520752, "9": 107.06621466918283, "40": 112.87953725736938, "89": 109.09959316565451}, "kijun": {"24": null, "25": 103.0544129970402, "26": 103.0544129970402, "60": 109.22870175064534, "89": 115.75183636122864}, "senkouA": {"50": null, "51": 100.36662623436936, "52": 99.79917788119931, "60": 103.465202607309, "89": 107.91093297699877}, "senkouB": {"76": null, "77": 106.06019776523155, "78": 106.06019776523155, "89": 106.06019776523155}, "chikou": {"0": 96.36545344279847, "10": 115.13667863849153, "63": 109.12797820514419, "64": null, "89": null}, "futureA": [108.82018111519822, 109.55394715322758, 110.34082056973759, 111.64309122144267, 113.11690126290463, 113.77292962525169, 114.72655082347683, 115.4992153652579, 116.23143230995889, 116.69057533927165, 117.1078415339731, 117.46609747208618, 117.46865446933955, 116.99795363906931, 116.49704187795366, 115.98539062163584, 115.55197726512468, 115.3155452732677, 114.88460878019764, 114.30533454842617, 114.29583305802883, 114.39543649895518, 113.72995043233155, 113.35200260386853, 112.98701143777507, 112.42571476344158], "futureB": [106.06019776523155, 106.06019776523155, 106.5169125553688, 107.50842443159493, 108.35235405611516, 108.57502332905321, 109.05958176030703, 109.3466782454145, 109.3466782454145, 109.3466782454145, 109.3466782454145, 109.8093102194026, 109.97051189026612, 110.32285998498105, 110.85131082580187, 112.0338000742202, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829, 112.51518223082829], "vwap_daily": {"0": 100.0, "1": 101.12169086582136, "22": 105.00102999764466, "23": 94.61308996366536, "24": 94.72724343565916, "60": 105.92964759804221, "89": 108.01188127209113}, "vwap_intraday": {"0": 100.0, "1": 101.12169086582136, "24": 104.0814253769493, "25": 95.42742392003528, "26": 95.91932987625734, "49": 109.44820966720833, "50": 104.59312222443963, "99": 114.90512076057674}, "first_dates": {"20": "2025-01-29", "21": "2025-01-30", "89": "2025-05-06"}, "future_dates_after_last": null};

test("stochastic %K and %D match the pandas reference, with the warm-up left empty", () => {
  const { k, d } = stochastic(daily, 14, 3, 3);
  assert.equal(k.length, daily.length);
  check(k, REF.stoch_k);
  check(d, REF.stoch_d);
  assert.ok(k.every((value) => value === null || (value >= 0 && value <= 100)));
});

test("stochastic leaves a flat window as a gap instead of dividing by zero, and rejects bad periods", () => {
  const flat = Array.from({ length: 20 }, () => ({ open: 10, high: 10, low: 10, close: 10 }));
  const { k, d } = stochastic(flat);
  assert.ok(k.every((value) => value === null) && d.every((value) => value === null));
  assert.throws(() => stochastic(daily, 0), RangeError);
  assert.throws(() => stochastic(daily, 14, 3, 1.5), RangeError);
  assert.deepEqual(stochastic([], 14, 3, 3), { k: [], d: [] });
});

test("stochastic reads 100 at the top of its range and 0 at the bottom", () => {
  const rising = Array.from({ length: 30 }, (_, i) => ({ high: i + 1, low: i, close: i + 1 }));
  assert.equal(stochastic(rising, 14, 1, 1).k.at(-1), 100);
  const falling = Array.from({ length: 30 }, (_, i) => ({ high: 30 - i, low: 29 - i, close: 29 - i }));
  assert.equal(stochastic(falling, 14, 1, 1).k.at(-1), 0);
});

test("ichimoku lines, shifted spans, chikou and projected tail match the pandas reference", () => {
  const result = ichimoku(daily);
  for (const key of ["tenkan", "kijun", "senkouA", "senkouB", "chikou"]) assert.equal(result[key].length, daily.length);
  check(result.tenkan, REF.tenkan);
  check(result.kijun, REF.kijun);
  check(result.senkouA, REF.senkouA);
  check(result.senkouB, REF.senkouB);
  check(result.chikou, REF.chikou);
  assert.equal(result.futureA.length, 26);
  REF.futureA.forEach((want, k) => close(result.futureA[k], want));
  REF.futureB.forEach((want, k) => (want === null ? assert.equal(result.futureB[k], null) : close(result.futureB[k], want)));
  assert.equal(result.displacement, 26);
});

test("ichimoku with too little history leaves spans empty and never reads outside the data", () => {
  const short = ichimoku(daily.slice(0, 30));
  assert.ok(short.senkouB.every((value) => value === null) && short.futureB.every((value) => value === null));
  assert.ok(short.futureA.some((value) => value !== null)); // kijun exists, so part of span A is projected
  const none = ichimoku([]);
  assert.deepEqual([none.tenkan, none.senkouA, none.chikou], [[], [], []]);
  assert.equal(none.futureA.length, 26);
  assert.throws(() => ichimoku(daily, 0), RangeError);
});

test("ichimoku skips windows holding non-finite highs or lows", () => {
  const broken = daily.map((bar, i) => (i === 20 ? { ...bar, high: NaN } : bar));
  const result = ichimoku(broken);
  assert.ok(result.tenkan[19] !== null); // window 11..19 does not reach the bad bar
  assert.equal(result.tenkan[20], null);
  assert.equal(result.tenkan[28], null); // window 20..28 still holds it
  assert.ok(result.tenkan[29] !== null); // window 21..29 is clean again
});

test("vwap on daily bars anchors to each calendar month and matches the pandas reference", () => {
  const result = vwap(daily);
  assert.equal(result.anchor, "monthly");
  check(result.line, REF.vwap_daily);
  assert.equal(result.session[22], 0); // 31 Jan
  assert.equal(result.session[23], 1); // 3 Feb starts a new anchor
  close(result.line[23], (daily[23].high + daily[23].low + daily[23].close) / 3); // first bar of a month = its typical price
});

test("vwap on intraday bars restarts every trading day and matches the pandas reference", () => {
  const result = vwap(intraday);
  assert.equal(result.anchor, "session");
  check(result.line, REF.vwap_intraday);
  assert.deepEqual([result.session[24], result.session[25], result.session[99]], [0, 1, 3]);
});

test("vwap has no value while an anchor has seen no volume, and ignores bad bars", () => {
  const noVolume = daily.slice(0, 5).map((bar) => ({ ...bar, volume: 0 }));
  assert.ok(vwap(noVolume).line.every((value) => value === null));
  const mixed = daily.slice(0, 5).map((bar, i) => ({ ...bar, volume: i < 2 ? 0 : bar.volume }));
  const line = vwap(mixed).line;
  assert.deepEqual([line[0], line[1]], [null, null]);
  assert.ok(line[2] !== null);
  const bad = daily.slice(0, 4).map((bar, i) => (i === 1 ? { ...bar, close: NaN } : bar));
  assert.equal(vwap(bad).line[1], null);
  assert.ok(vwap(bad).line[2] !== null);
  assert.deepEqual(vwap([]).line, []);
});

test("vwapSeriesData alternates sessions between two series so the line breaks between them", () => {
  const { even, odd } = vwapSeriesData(intraday, vwap(intraday));
  assert.equal(even.length, 100);
  assert.equal(odd.length, 100);
  const value = (list, i) => ("value" in list[i] ? list[i].value : undefined);
  assert.ok(value(even, 0) !== undefined && value(odd, 0) === undefined); // session 0 -> even series
  assert.ok(value(even, 25) === undefined && value(odd, 25) !== undefined); // session 1 -> odd series
  assert.ok(value(even, 50) !== undefined && value(odd, 50) === undefined); // session 2 -> even again
  for (let i = 0; i < 100; i += 1) assert.ok((value(even, i) === undefined) !== (value(odd, i) === undefined));
});

test("projectedTimes steps over weekends and refuses intraday or invalid input", () => {
  const times = projectedTimes("2025-05-06", 26);
  assert.equal(times.length, 26);
  assert.deepEqual([times[0], times[2], times[3], times[4], times[25]], ["2025-05-07", "2025-05-09", "2025-05-12", "2025-05-13", "2025-06-11"]);
  assert.deepEqual(projectedTimes(1_700_000_000, 26), []);
  assert.deepEqual(projectedTimes("2025-13-45", 3), []);
  assert.deepEqual(projectedTimes("2025-05-06", 0), []);
  assert.deepEqual(projectedTimes(undefined, 5), []);
});

test("ichimokuSeriesData extends both spans past the last candle on daily bars only", () => {
  const all = computeIndicators(daily);
  const series = ichimokuSeriesData(daily, all.ichimoku);
  const lastTime = daily.at(-1).time;
  assert.ok(series.spanA.at(-1).time > lastTime && series.spanB.at(-1).time > lastTime);
  assert.equal(series.spanA.at(-1).time, "2025-06-11");
  const times = series.spanA.map((point) => point.time);
  assert.deepEqual(times, [...new Set(times)].sort()); // strictly ascending, as the chart library requires
  assert.ok(series.cloud.length > 0 && series.cloud.every((point) => point.a !== undefined && point.b !== undefined));
  const intradaySeries = ichimokuSeriesData(intraday, computeIndicators(intraday).ichimoku);
  assert.ok(intradaySeries.spanA.every((point) => point.time <= intraday.at(-1).time));
});

test("sliceIndicators keeps the projected cloud only when the slice reaches the last bar", () => {
  const all = computeIndicators(daily);
  const tail = sliceIndicators(all, 30, daily.length);
  assert.equal(tail.ichimoku.futureA.length, 26);
  assert.equal(tail.ichimoku.tenkan.length, 60);
  assert.equal(tail.vwap.line.length, 60);
  assert.equal(tail.vwap.anchor, "monthly");
  assert.equal(tail.stochastic.k.length, 60);
  const head = sliceIndicators(all, 0, 50);
  assert.deepEqual(head.ichimoku.futureA, []);
  assert.equal(head.ichimoku.senkouA.length, 50);
});

test("the new indicators are in the toolbar list exactly once, alongside the existing ones", () => {
  const keys = INDICATORS.map((item) => item.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const key of ["volume", "sma20", "sma50", "ema20", "bollinger", "supertrend", "rsi14", "macd", "vwap", "ichimoku", "stochastic"]) assert.ok(keys.includes(key), key);
});

test("legend shows the new studies with their values", () => {
  const all = computeIndicators(daily);
  const legend = buildLegend({
    candle: daily[80], previousClose: daily[79].close, indicators: all, index: 80, currency: "USD",
    enabled: { vwap: true, ichimoku: true, stochastic: true },
  });
  const byKey = Object.fromEntries(legend.studies.map((study) => [study.key, study]));
  assert.match(byKey.vwap.label, /monthly anchor/);
  assert.match(byKey.ichimoku.text, /Tenkan .* Kijun .* Span A .* Span B .* Chikou/);
  assert.match(byKey.stochastic.text, /%K \d+\.\d\d · %D \d+\.\d\d/);
  const early = buildLegend({ candle: daily[2], indicators: all, index: 2, currency: "", enabled: { ichimoku: true, stochastic: true } });
  assert.match(early.studies.find((study) => study.key === "stochastic").text, /%K -- · %D --/);
});

test("indicator notes explain short history, the monthly VWAP anchor and the intraday cloud", () => {
  const notesFor = (candles, enabled) => {
    const indicators = computeIndicators(candles);
    return indicatorNotes({ enabled, candleCount: candles.length, indicators, visibleStart: 0, visibleEnd: candles.length, visibleCandles: candles });
  };
  const shortNotes = notesFor(daily.slice(0, 40), { ichimoku: true, stochastic: true, vwap: true });
  assert.ok(shortNotes.some((note) => note.key === "ichimokuCloud" && /52 bars/.test(note.text)));
  assert.ok(shortNotes.some((note) => note.key === "vwapAnchor"));
  assert.ok(notesFor(daily.slice(0, 10), { stochastic: true }).some((note) => note.key === "stochastic" && note.level === "warn"));
  assert.ok(notesFor(intraday, { ichimoku: true }).some((note) => note.key === "ichimokuCloud" && /intraday/.test(note.text)));
  assert.deepEqual(notesFor(intraday, { vwap: true }), []);
  const fullDaily = notesFor(daily, { ichimoku: true });
  assert.ok(!fullDaily.some((note) => note.key === "ichimokuCloud")); // 90 daily bars: cloud drawn, no cloud warning
  assert.match(fullDaily.find((note) => note.key === "ichimoku").text, /starts after the first 25 bars because it needs 26/);
});

test("cloudPoints pairs spans by time and drops unmatched or missing values", () => {
  const a = [{ time: "t1", value: 5 }, { time: "t2", value: 6 }, { time: "t3", value: 7 }];
  const b = [{ time: "t2", value: 4 }, { time: "t3" }, { time: "t4", value: 1 }];
  assert.deepEqual(cloudPoints(a, b), [{ time: "t2", a: 6, b: 4 }]);
});

test("cloudPolygons fills each side in its own colour and splits exactly at a crossing", () => {
  const same = cloudPolygons([{ x: 0, ya: 10, yb: 20, bull: true }, { x: 10, ya: 12, yb: 22, bull: true }]);
  assert.equal(same.length, 1);
  assert.equal(same[0].bull, true);
  assert.equal(same[0].points.length, 4);
  // A is above B (smaller y) at x=0 by 10px and below by 10px at x=10: they cross halfway.
  const cross = cloudPolygons([{ x: 0, ya: 10, yb: 20, bull: true }, { x: 10, ya: 30, yb: 20, bull: false }]);
  assert.equal(cross.length, 2);
  assert.deepEqual(cross.map((piece) => piece.bull), [true, false]);
  assert.deepEqual(cross[0].points[1], [5, 20]);
  assert.deepEqual(cross[1].points[0], [5, 20]);
  assert.deepEqual(cloudPolygons([]), []);
  assert.deepEqual(cloudPolygons([{ x: 0, ya: 1, yb: 2, bull: true }]), []);
});

function fakeContext() {
  const calls = [];
  const context = { fillStyle: "" };
  for (const name of ["beginPath", "moveTo", "lineTo", "closePath"]) context[name] = () => calls.push(name);
  context.fill = () => calls.push(`fill:${context.fillStyle}`);
  return { context, calls };
}

test("IchimokuCloud paints through the chart's own coordinates and survives missing ones", () => {
  const points = [{ time: "t1", a: 10, b: 8 }, { time: "t2", a: 11, b: 9 }, { time: "t3", a: 8, b: 9 }, { time: "off", a: 8, b: 9 }];
  const cloud = new IchimokuCloud({ points, upFill: "UP", downFill: "DOWN" });
  const chart = { timeScale: () => ({ timeToCoordinate: (time) => ({ t1: 0, t2: 10, t3: 20 }[time] ?? null) }) };
  const series = { priceToCoordinate: (price) => 100 - price };
  const { context, calls } = fakeContext();
  const target = { useBitmapCoordinateSpace: (fn) => fn({ context, horizontalPixelRatio: 1, verticalPixelRatio: 1 }) };
  const [view] = cloud.paneViews();
  assert.equal(view.zOrder(), "bottom");
  view.renderer().draw(target); // not attached yet: nothing to paint, nothing thrown
  assert.deepEqual(calls, []);
  cloud.attached({ chart, series });
  view.renderer().draw(target);
  assert.ok(calls.includes("fill:UP") && calls.includes("fill:DOWN"));
  cloud.detached();
  calls.length = 0;
  view.renderer().draw(target);
  assert.deepEqual(calls, []);
});
