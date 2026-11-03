import test from "node:test";
import assert from "node:assert/strict";
import { MIN_BARS, adx, atr, obv, rsi, stochRsi } from "../src/chart/indicators.js";
import {
  INDICATORS, INDICATOR_LABELS, buildLegend, computeIndicators, indicatorNotes, sliceIndicators,
} from "../src/chart/chartData.js";

// Deterministic pseudo-random walk (no Math.random so failures are reproducible).
function walk(count, volume = true) {
  let seed = 12345;
  const next = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  let close = 100;
  return Array.from({ length: count }, (_, index) => {
    const open = close;
    close = Math.max(5, open + (next() - 0.48) * 4);
    const high = Math.max(open, close) + next() * 2;
    const low = Math.min(open, close) - next() * 2;
    return { time: `2025-01-${String((index % 28) + 1).padStart(2, "0")}`, open, high, low, close, volume: volume ? Math.round(1000 + next() * 5000) : 0 };
  });
}
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const data = walk(120);

// ---------- independent reference implementations (plain loops, written differently from the source) ----------
function refAtr(c, n) {
  const tr = c.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close))));
  const out = [];
  for (let i = 0; i < c.length; i += 1) {
    if (i < n - 1) out.push(null);
    else if (i === n - 1) out.push(tr.slice(0, n).reduce((a, b) => a + b, 0) / n);
    else out.push((out[i - 1] * (n - 1) + tr[i]) / n);
  }
  return out;
}
function refAdx(c, n) {
  const tr = [], pdm = [], mdm = [];
  for (let i = 1; i < c.length; i += 1) {
    tr.push(Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)));
    const up = c[i].high - c[i - 1].high; const down = c[i - 1].low - c[i].low;
    pdm.push(up > down && up > 0 ? up : 0); mdm.push(down > up && down > 0 ? down : 0);
  }
  // Wilder running sums, index j here is bar j + 1.
  const sum = (a, from, to) => a.slice(from, to).reduce((x, y) => x + y, 0);
  let sTr = sum(tr, 0, n), sP = sum(pdm, 0, n), sM = sum(mdm, 0, n);
  const pdi = new Array(c.length).fill(null), mdi = new Array(c.length).fill(null), dx = [];
  const push = (j) => { pdi[j + 1] = (100 * sP) / sTr; mdi[j + 1] = (100 * sM) / sTr; dx.push({ bar: j + 1, v: (100 * Math.abs(pdi[j + 1] - mdi[j + 1])) / (pdi[j + 1] + mdi[j + 1]) }); };
  push(n - 1);
  for (let j = n; j < tr.length; j += 1) { sTr = sTr - sTr / n + tr[j]; sP = sP - sP / n + pdm[j]; sM = sM - sM / n + mdm[j]; push(j); }
  const out = new Array(c.length).fill(null);
  let a = dx.slice(0, n).reduce((x, y) => x + y.v, 0) / n;
  out[dx[n - 1].bar] = a;
  for (let k = n; k < dx.length; k += 1) { a = (a * (n - 1) + dx[k].v) / n; out[dx[k].bar] = a; }
  return { adx: out, pdi, mdi };
}

test("ATR matches an independent Wilder calculation and starts at bar 14", () => {
  const got = atr(data, 14); const want = refAtr(data, 14);
  assert.equal(got.length, data.length);
  assert.equal(got.findIndex((v) => v !== null), 13);
  got.forEach((value, i) => (want[i] === null ? assert.equal(value, null) : near(value, want[i])));
});

test("ATR on a tiny hand-worked series", () => {
  // bars: H-L = 4, 3, 5 ; period 2. TR1 = max(3, |12-10|, |9-10|)=3 -> wait: close0=10, bar1 high 12 low 9 -> max(3,2,1)=3
  const bars = [
    { high: 12, low: 8, close: 10 }, { high: 12, low: 9, close: 11 }, { high: 15, low: 10, close: 14 },
  ];
  const out = atr(bars, 2);
  assert.equal(out[0], null);
  near(out[1], (4 + 3) / 2); // TR0 = 4 (high - low), TR1 = max(3, 2, 1) = 3
  near(out[2], (3.5 * 1 + 5) / 2); // TR2 = max(5, 4, 1) = 5
});

test("ADX / +DI / -DI match an independent Wilder calculation; first ADX is bar 28", () => {
  const got = adx(data, 14); const want = refAdx(data, 14);
  assert.equal(got.adx.findIndex((v) => v !== null), 27);
  assert.equal(got.plusDi.findIndex((v) => v !== null), 14);
  for (let i = 0; i < data.length; i += 1) {
    for (const [a, b] of [[got.adx[i], want.adx[i]], [got.plusDi[i], want.pdi[i]], [got.minusDi[i], want.mdi[i]]]) {
      if (b === null) assert.equal(a, null); else near(a, b, 1e-7);
    }
  }
  for (const v of got.adx.filter((x) => x !== null)) assert.ok(v >= 0 && v <= 100);
});

test("ADX reads high in a steady trend and +DI beats -DI; flat prices give no directional lines", () => {
  const up = Array.from({ length: 60 }, (_, i) => ({ high: 101 + i * 2, low: 99 + i * 2, close: 100 + i * 2 }));
  const trend = adx(up, 14);
  assert.ok(trend.adx.at(-1) > 90);
  assert.ok(trend.plusDi.at(-1) > trend.minusDi.at(-1));
  const flat = adx(Array.from({ length: 60 }, () => ({ high: 100, low: 100, close: 100 })), 14);
  assert.ok(flat.adx.every((v) => v === null) && flat.plusDi.every((v) => v === null));
  assert.deepEqual(adx(data.slice(0, 10), 14).adx, new Array(10).fill(null));
});

test("OBV adds volume on up closes, subtracts on down closes, holds on equal closes", () => {
  const bars = [
    { close: 10, volume: 100 }, { close: 11, volume: 50 }, { close: 11, volume: 70 }, { close: 9, volume: 30 }, { close: 12, volume: 5 },
  ];
  assert.deepEqual(obv(bars), [0, 50, 50, 20, 25]);
  assert.deepEqual(obv(data.map((c) => ({ ...c, volume: 0 }))), new Array(data.length).fill(0));
  assert.deepEqual(obv([]), []);
});

test("Stoch RSI is the stochastic of the RSI: bounded 0-100, K from bar 30, D from bar 32", () => {
  const closes = data.map((c) => c.close);
  const { k, d } = stochRsi(closes, 14, 14, 3, 3);
  assert.equal(k.findIndex((v) => v !== null), 29);
  assert.equal(d.findIndex((v) => v !== null), 31);
  for (const v of [...k, ...d].filter((x) => x !== null)) assert.ok(v >= 0 && v <= 100, String(v));
  // reference: raw stochastic of RSI, then two 3-bar SMAs
  const r = rsi(closes, 14);
  const raw = r.map((_, i) => {
    if (i < 14 + 13) return null;
    const w = r.slice(i - 13, i + 1); const hi = Math.max(...w); const lo = Math.min(...w);
    return hi > lo ? ((r[i] - lo) / (hi - lo)) * 100 : null;
  });
  for (let i = 29; i < closes.length; i += 1) near(k[i], (raw[i] + raw[i - 1] + raw[i - 2]) / 3, 1e-8);
  for (let i = 31; i < closes.length; i += 1) near(d[i], (k[i] + k[i - 1] + k[i - 2]) / 3, 1e-8);
  const flat = stochRsi(new Array(80).fill(50));
  assert.ok(flat.k.every((v) => v === null) && flat.d.every((v) => v === null));
});

test("toolbar list, labels and MIN_BARS carry the four new indicators exactly once", () => {
  const keys = INDICATORS.map((item) => item.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(INDICATORS.slice(-4).map((item) => item.label), ["Stoch RSI", "ATR", "ADX", "OBV"]);
  for (const key of ["stochrsi", "atr14", "adx14", "obv"]) {
    assert.ok(keys.includes(key), key);
    assert.ok(INDICATOR_LABELS[key], key);
    assert.ok(MIN_BARS[key] > 0, key);
  }
  for (const key of ["volume", "sma20", "sma50", "ema20", "bollinger", "supertrend", "vwap", "ichimoku", "rsi14", "macd", "stochastic"]) assert.ok(keys.includes(key), key);
});

test("computeIndicators / sliceIndicators carry the new series with matching lengths", () => {
  const all = computeIndicators(data);
  for (const values of [all.stochrsi.k, all.stochrsi.d, all.atr14, all.adx14.adx, all.adx14.plusDi, all.adx14.minusDi, all.obv]) assert.equal(values.length, data.length);
  const cut = sliceIndicators(all, 40, 100);
  for (const values of [cut.stochrsi.k, cut.stochrsi.d, cut.atr14, cut.adx14.adx, cut.adx14.plusDi, cut.adx14.minusDi, cut.obv]) assert.equal(values.length, 60);
  // computed on the full history then sliced: the same value as the full series at that bar
  assert.equal(cut.adx14.adx[0], all.adx14.adx[40]);
  assert.equal(cut.obv[5], all.obv[45]);
});

test("legend shows the new studies; notes explain short history and missing volume", () => {
  const all = computeIndicators(data);
  const legend = buildLegend({ candle: data[100], previousClose: data[99].close, indicators: all, index: 100, currency: "USD", enabled: { stochrsi: true, atr14: true, adx14: true, obv: true } });
  const byKey = Object.fromEntries(legend.studies.map((study) => [study.key, study]));
  assert.match(byKey.stochrsi.text, /%K \d+\.\d\d · %D \d+\.\d\d/);
  assert.match(byKey.atr14.text, /^\d+\.\d\d$/);
  assert.match(byKey.adx14.text, /ADX \d+\.\d\d · \+DI \d+\.\d\d · -DI \d+\.\d\d/);
  assert.ok(byKey.obv.text !== "--");
  const early = buildLegend({ candle: data[3], indicators: all, index: 3, currency: "", enabled: { stochrsi: true, atr14: true, adx14: true } });
  assert.match(early.studies.find((study) => study.key === "adx14").text, /ADX -- · \+DI -- · -DI --/);

  const short = data.slice(0, 20);
  const notes = indicatorNotes({ enabled: { adx14: true, stochrsi: true, atr14: true }, candleCount: 20, indicators: computeIndicators(short), visibleStart: 0, visibleEnd: 20, visibleCandles: short });
  assert.ok(notes.some((n) => n.key === "adx14" && n.level === "warn" && /at least 28 bars/.test(n.text)));
  assert.ok(notes.some((n) => n.key === "stochrsi" && n.level === "warn"));
  const atrNote = notes.find((n) => n.key === "atr14"); // 20 bars is enough for ATR, only its warm-up is mentioned
  assert.equal(atrNote.level, "info");
  assert.match(atrNote.text, /starts after the first 13 bars/);
  const noVolume = walk(60, false);
  const volNotes = indicatorNotes({ enabled: { obv: true }, candleCount: 60, indicators: computeIndicators(noVolume), visibleStart: 0, visibleEnd: 60, visibleCandles: noVolume });
  assert.ok(volNotes.some((n) => n.key === "obvVolume"));
});
