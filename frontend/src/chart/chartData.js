// Pure helpers that turn API data into chart-ready series. No React, no DOM,
// no network: everything here is unit-tested with `node --test`.
import { formatMoney } from "../markets/format.js";
import { MIN_BARS, adx, atr, bollinger, ema, ichimoku, macd, obv, rsi, sma, stochRsi, stochastic, supertrend, vwap } from "./indicators.js";
import { cloudPoints } from "./ichimokuCloud.js";

export const RANGES = [
  { key: "1D", label: "1D", kind: "intraday" },
  { key: "1W", label: "1W", kind: "intraday" },
  { key: "1M", label: "1M", kind: "daily", months: 1 },
  { key: "3M", label: "3M", kind: "daily", months: 3 },
  { key: "6M", label: "6M", kind: "daily", months: 6 },
  { key: "1Y", label: "1Y", kind: "daily", months: 12 },
  { key: "5Y", label: "5Y", kind: "daily", months: 60 },
  { key: "MAX", label: "MAX", kind: "daily", months: null },
  { key: "CUSTOM", label: "Custom dates", kind: "daily", months: null },
];

export const INDICATORS = [
  { key: "volume", label: "Volume" },
  { key: "sma20", label: "SMA 20" },
  { key: "sma50", label: "SMA 50" },
  { key: "ema20", label: "EMA 20" },
  { key: "bollinger", label: "Bollinger Bands" },
  { key: "supertrend", label: "Supertrend" },
  { key: "vwap", label: "VWAP" },
  { key: "ichimoku", label: "Ichimoku Cloud" },
  { key: "rsi14", label: "RSI 14" },
  { key: "macd", label: "MACD" },
  { key: "stochastic", label: "Stochastic" },
  { key: "stochrsi", label: "Stoch RSI" },
  { key: "atr14", label: "ATR" },
  { key: "adx14", label: "ADX" },
  { key: "obv", label: "OBV" },
];

export const INDICATOR_LABELS = {
  sma20: "SMA 20", sma50: "SMA 50", ema20: "EMA 20", rsi14: "RSI 14",
  macd: "MACD (12, 26, 9)", bollinger: "Bollinger Bands (20, 2)", supertrend: "Supertrend (10, 3)",
  vwap: "VWAP", ichimoku: "Ichimoku Cloud (9, 26, 52)", stochastic: "Stochastic (14, 3, 3)",
  stochrsi: "Stoch RSI (14, 14, 3, 3)", atr14: "ATR 14", adx14: "ADX 14", obv: "OBV",
};

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const ICHIMOKU_SPAN_B_BARS = 52; // the 52-bar Senkou Span B window is what makes the cloud
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function cleanCandles(rows, isValidTime, toCandle) {
  const byTime = new Map();
  for (const row of rows || []) {
    const candle = toCandle(row);
    if (!candle || !isValidTime(candle.time)) continue;
    if (![candle.open, candle.high, candle.low, candle.close].every(isNum) || candle.close <= 0) continue;
    candle.volume = isNum(candle.volume) && candle.volume > 0 ? candle.volume : 0;
    byTime.set(candle.time, candle); // later duplicates win
  }
  return [...byTime.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

/** /stock history rows ({date, open, ...}) -> candles keyed by "YYYY-MM-DD". */
export function normalizeDailyCandles(history) {
  return cleanCandles(history, (time) => typeof time === "string" && DATE_PATTERN.test(time), (row) => row && ({
    time: row.date, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
  }));
}

/** /intraday candles ({time: epoch seconds, ...}) -> validated, ascending candles. */
export function normalizeIntradayCandles(candles) {
  return cleanCandles(candles, (time) => Number.isInteger(time) && time > 0, (row) => row && ({
    time: row.time, open: row.open, high: row.high, low: row.low, close: row.close, volume: row.volume,
  }));
}

/** Calendar-month lookback that clamps month ends (31 Mar - 1 month = 28/29 Feb). */
export function rangeStartDate(lastDate, months) {
  if (!months || !lastDate) return "";
  const date = new Date(`${lastDate}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

/**
 * Which slice of the (full-history) daily candles a range shows.
 * `end` is exclusive. Indicators are computed on the full series and sliced
 * with the same bounds, so a 1M view still has correct SMA 50 values.
 */
export function resolveDailyRange(candles, rangeKey, customFrom = "", customTo = "") {
  const first = candles[0]?.time || "";
  const last = candles.at(-1)?.time || "";
  let from;
  let to;
  if (rangeKey === "CUSTOM") {
    from = customFrom || first;
    to = customTo || last;
  } else {
    const range = RANGES.find((item) => item.key === rangeKey);
    from = range?.months ? rangeStartDate(last, range.months) : "";
    to = last;
  }
  if (from && to && from > to) return { from, to, start: 0, end: 0, invalid: true };
  let start = from ? candles.findIndex((candle) => candle.time >= from) : 0;
  if (start === -1) start = candles.length;
  let end = 0;
  for (let i = candles.length - 1; i >= 0; i -= 1) {
    if (candles[i].time <= to) { end = i + 1; break; }
  }
  return { from, to, start, end: Math.max(start, end), invalid: false };
}

export function computeIndicators(candles) {
  const closes = candles.map((candle) => candle.close);
  return {
    sma20: sma(closes, 20), sma50: sma(closes, 50), ema20: ema(closes, 20),
    rsi14: rsi(closes, 14), macd: macd(closes, 12, 26, 9), bollinger: bollinger(closes, 20, 2),
    supertrend: supertrend(candles, 10, 3),
    vwap: vwap(candles), ichimoku: ichimoku(candles, 9, 26, 52, 26), stochastic: stochastic(candles, 14, 3, 3),
    stochrsi: stochRsi(closes, 14, 14, 3, 3), atr14: atr(candles, 14), adx14: adx(candles, 14), obv: obv(candles),
  };
}

/** The projected cloud (futureA / futureB) belongs to the end of the series, so it only travels with a slice that reaches it. */
function sliceIchimoku(values, start, end) {
  const reachesEnd = end >= values.tenkan.length;
  const cut = (list) => list.slice(start, end);
  return {
    tenkan: cut(values.tenkan), kijun: cut(values.kijun), senkouA: cut(values.senkouA), senkouB: cut(values.senkouB), chikou: cut(values.chikou),
    futureA: reachesEnd ? values.futureA : [], futureB: reachesEnd ? values.futureB : [], displacement: values.displacement,
  };
}

export function sliceIndicators(indicators, start, end) {
  const cut = (values) => values.slice(start, end);
  return {
    sma20: cut(indicators.sma20), sma50: cut(indicators.sma50), ema20: cut(indicators.ema20), rsi14: cut(indicators.rsi14),
    macd: { macd: cut(indicators.macd.macd), signal: cut(indicators.macd.signal), histogram: cut(indicators.macd.histogram) },
    bollinger: { middle: cut(indicators.bollinger.middle), upper: cut(indicators.bollinger.upper), lower: cut(indicators.bollinger.lower) },
    supertrend: { line: cut(indicators.supertrend.line), direction: cut(indicators.supertrend.direction) },
    vwap: { line: cut(indicators.vwap.line), session: cut(indicators.vwap.session), anchor: indicators.vwap.anchor },
    ichimoku: sliceIchimoku(indicators.ichimoku, start, end),
    stochastic: { k: cut(indicators.stochastic.k), d: cut(indicators.stochastic.d) },
    stochrsi: { k: cut(indicators.stochrsi.k), d: cut(indicators.stochrsi.d) },
    atr14: cut(indicators.atr14),
    adx14: { adx: cut(indicators.adx14.adx), plusDi: cut(indicators.adx14.plusDi), minusDi: cut(indicators.adx14.minusDi) },
    obv: cut(indicators.obv),
  };
}

export const candleSeriesData = (candles) => candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
export const lineSeriesData = (candles) => candles.map(({ time, close }) => ({ time, value: close }));

export function volumeSeriesData(candles, upColor, downColor) {
  return candles.map((candle) => ({ time: candle.time, value: candle.volume, color: candle.close >= candle.open ? upColor : downColor }));
}

/** Only points that have a real value: no zeros or fillers for the warm-up period. */
export function indicatorLineData(candles, values) {
  const points = [];
  candles.forEach((candle, index) => {
    if (isNum(values[index])) points.push({ time: candle.time, value: values[index] });
  });
  return points;
}

/**
 * Supertrend as two series so each trend gets its own colour. Bars outside a series' trend are
 * whitespace points ({ time } only), which makes the library break the line instead of joining
 * the end of one uptrend to the start of the next across a downtrend.
 */
export function supertrendSeriesData(candles, supertrendValues) {
  const up = [];
  const down = [];
  candles.forEach((candle, index) => {
    const value = supertrendValues.line[index];
    const direction = supertrendValues.direction[index];
    if (!isNum(value)) return;
    up.push(direction === 1 ? { time: candle.time, value } : { time: candle.time });
    down.push(direction === -1 ? { time: candle.time, value } : { time: candle.time });
  });
  return { up, down };
}

/**
 * VWAP as two series that take turns: even-numbered sessions in one, odd-numbered in the other, with
 * whitespace points for the other series' bars. The line therefore breaks between sessions instead of
 * drawing a false connector from one session's final VWAP to the next session's first.
 */
export function vwapSeriesData(candles, vwapValues) {
  const even = [];
  const odd = [];
  candles.forEach((candle, index) => {
    const value = vwapValues.line[index];
    if (!isNum(value)) return;
    const isEven = vwapValues.session[index] % 2 === 0;
    even.push(isEven ? { time: candle.time, value } : { time: candle.time });
    odd.push(isEven ? { time: candle.time } : { time: candle.time, value });
  });
  return { even, odd };
}

/**
 * The next `count` weekdays after a "YYYY-MM-DD" date, used to place the projected Ichimoku cloud.
 * Exchange holidays are not known here, so a projected date may sit a day off around one. Intraday
 * (numeric) times return [] because the next sessions' bar times cannot be known.
 */
export function projectedTimes(lastTime, count) {
  if (typeof lastTime !== "string" || !DATE_PATTERN.test(lastTime) || !(count > 0)) return [];
  const date = new Date(`${lastTime}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return [];
  const times = [];
  while (times.length < count) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) times.push(date.toISOString().slice(0, 10));
  }
  return times;
}

/**
 * Ichimoku lines for the chart. The two spans carry their projected tail (daily bars only) so the
 * cloud extends ahead of the last candle, and `cloud` pairs them up for the fill.
 */
export function ichimokuSeriesData(candles, values) {
  const futureTimes = projectedTimes(candles.at(-1)?.time, values.futureA.length);
  const withFuture = (aligned, future) => {
    const points = indicatorLineData(candles, aligned);
    futureTimes.forEach((time, k) => { if (isNum(future[k])) points.push({ time, value: future[k] }); });
    return points;
  };
  const spanA = withFuture(values.senkouA, values.futureA);
  const spanB = withFuture(values.senkouB, values.futureB);
  return {
    tenkan: indicatorLineData(candles, values.tenkan), kijun: indicatorLineData(candles, values.kijun),
    chikou: indicatorLineData(candles, values.chikou), spanA, spanB, cloud: cloudPoints(spanA, spanB),
  };
}

export function histogramData(candles, values, upColor, downColor) {
  return indicatorLineData(candles, values).map((point) => ({ ...point, color: point.value >= 0 ? upColor : downColor }));
}

/** Dashed forecast line starting at the last real close; daily charts only. */
export function forecastLineData(lastCandle, predictions) {
  if (!lastCandle || typeof lastCandle.time !== "string" || !Array.isArray(predictions)) return [];
  const points = [];
  let previous = lastCandle.time;
  for (const row of predictions) {
    if (!row || typeof row.date !== "string" || !DATE_PATTERN.test(row.date) || !isNum(row.predicted)) continue;
    if (row.date <= previous) continue;
    points.push({ time: row.date, value: row.predicted });
    previous = row.date;
  }
  return points.length ? [{ time: lastCandle.time, value: lastCandle.close }, ...points] : [];
}

/** The chart library may hand back {year, month, day}; normalise to the string/number we supplied. */
export function normalizeTimeKey(time) {
  if (time && typeof time === "object" && "year" in time) {
    return `${String(time.year).padStart(4, "0")}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`;
  }
  return time;
}

export function formatChartTime(time) {
  const key = normalizeTimeKey(time);
  if (typeof key === "string") {
    if (!DATE_PATTERN.test(key)) return key;
    const [year, month, day] = key.split("-");
    return `${day} ${MONTHS[Number(month) - 1]} ${year}`;
  }
  if (!isNum(key)) return "";
  const date = new Date(key * 1000); // seconds are exchange wall-clock encoded as UTC
  const two = (value) => String(value).padStart(2, "0");
  return `${two(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}

const locale = (currency) => (currency === "INR" ? "en-IN" : "en-US");

// `digits` is optional: callers that know the asset (crypto under 1.00) pass priceDigits(); the default stays 2.
export function formatPrice(value, currency, digits = 2) {
  if (!isNum(value)) return "--";
  return formatMoney(value, currency, digits);
}

export function formatNumber(value, currency, digits = 2) {
  if (!isNum(value)) return "--";
  return new Intl.NumberFormat(locale(currency), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function formatVolume(value, currency) {
  if (!isNum(value)) return "--";
  return new Intl.NumberFormat(locale(currency), { maximumFractionDigits: 0 }).format(value);
}

const text = (value, currency, digits = 2) => (isNum(value) ? formatNumber(value, currency, digits) : "--");

/** Everything the hover legend shows for one candle. */
export function buildLegend({ candle, previousClose = null, indicators, index, enabled, currency, digits = 2 }) {
  if (!candle) return null;
  const change = isNum(previousClose) && previousClose > 0 ? ((candle.close - previousClose) / previousClose) * 100 : null;
  const studies = [];
  const at = (values) => (values ? values[index] : null);
  if (indicators && index >= 0) {
    for (const key of ["sma20", "sma50", "ema20", "rsi14"]) {
      if (enabled[key]) studies.push({ key, label: INDICATOR_LABELS[key], text: text(at(indicators[key]), currency) });
    }
    if (enabled.bollinger) {
      const b = indicators.bollinger;
      studies.push({ key: "bollinger", label: INDICATOR_LABELS.bollinger,
        text: `${text(at(b.upper), currency)} / ${text(at(b.middle), currency)} / ${text(at(b.lower), currency)}` });
    }
    if (enabled.supertrend) {
      const st = indicators.supertrend;
      const dir = st.direction[index];
      studies.push({ key: "supertrend", label: INDICATOR_LABELS.supertrend,
        text: `${text(at(st.line), currency)}${dir === 1 ? " · Up" : dir === -1 ? " · Down" : ""}` });
    }
    if (enabled.vwap) {
      studies.push({ key: "vwap", label: `${INDICATOR_LABELS.vwap} (${indicators.vwap.anchor === "session" ? "session" : "monthly anchor"})`,
        text: text(at(indicators.vwap.line), currency) });
    }
    if (enabled.ichimoku) {
      const c = indicators.ichimoku;
      studies.push({ key: "ichimoku", label: INDICATOR_LABELS.ichimoku,
        text: `Tenkan ${text(at(c.tenkan), currency)} · Kijun ${text(at(c.kijun), currency)} · Span A ${text(at(c.senkouA), currency)} · Span B ${text(at(c.senkouB), currency)} · Chikou ${text(at(c.chikou), currency)}` });
    }
    if (enabled.macd) {
      const m = indicators.macd;
      studies.push({ key: "macd", label: INDICATOR_LABELS.macd,
        text: `${text(at(m.macd), currency)} · signal ${text(at(m.signal), currency)} · hist ${text(at(m.histogram), currency)}` });
    }
    if (enabled.stochastic) {
      const st = indicators.stochastic;
      studies.push({ key: "stochastic", label: INDICATOR_LABELS.stochastic, text: `%K ${text(at(st.k), currency)} · %D ${text(at(st.d), currency)}` });
    }
    if (enabled.stochrsi) {
      const sr = indicators.stochrsi;
      studies.push({ key: "stochrsi", label: INDICATOR_LABELS.stochrsi, text: `%K ${text(at(sr.k), currency)} · %D ${text(at(sr.d), currency)}` });
    }
    if (enabled.atr14) studies.push({ key: "atr14", label: INDICATOR_LABELS.atr14, text: text(at(indicators.atr14), currency) });
    if (enabled.adx14) {
      const a = indicators.adx14;
      studies.push({ key: "adx14", label: INDICATOR_LABELS.adx14, text: `ADX ${text(at(a.adx), currency)} · +DI ${text(at(a.plusDi), currency)} · -DI ${text(at(a.minusDi), currency)}` });
    }
    if (enabled.obv) {
      const value = at(indicators.obv);
      studies.push({ key: "obv", label: INDICATOR_LABELS.obv, text: isNum(value) ? formatVolume(value, currency) : "--" });
    }
  }
  return {
    title: formatChartTime(candle.time),
    ohlc: [
      { label: "O", value: formatPrice(candle.open, currency, digits) }, { label: "H", value: formatPrice(candle.high, currency, digits) },
      { label: "L", value: formatPrice(candle.low, currency, digits) }, { label: "C", value: formatPrice(candle.close, currency, digits) },
    ],
    volume: formatVolume(candle.volume, currency),
    change: change === null ? null : { text: `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`, tone: change >= 0 ? "up" : "down" },
    studies,
  };
}

const primaryValues = (key, indicators) => (
  key === "macd" ? indicators.macd.signal : key === "bollinger" ? indicators.bollinger.upper
    : key === "supertrend" ? indicators.supertrend.line : key === "vwap" ? indicators.vwap.line
      : key === "ichimoku" ? indicators.ichimoku.kijun : key === "stochastic" ? indicators.stochastic.k
        : key === "stochrsi" ? indicators.stochrsi.k : key === "adx14" ? indicators.adx14.adx : indicators[key]
);

/** Honest messages when an indicator cannot be drawn (or only partly) for the data we really have. */
export function indicatorNotes({ enabled, candleCount, indicators, visibleStart, visibleEnd, visibleCandles }) {
  const notes = [];
  for (const key of Object.keys(INDICATOR_LABELS)) {
    if (!enabled[key]) continue;
    const need = MIN_BARS[key];
    if (candleCount < need) {
      notes.push({ key, level: "warn", text: `${INDICATOR_LABELS[key]} needs at least ${need} bars of history; only ${candleCount} available, so it is not drawn.` });
      continue;
    }
    const visible = primaryValues(key, indicators).slice(visibleStart, visibleEnd);
    const firstValid = visible.findIndex(isNum);
    if (firstValid === -1) {
      notes.push({ key, level: "warn", text: `${INDICATOR_LABELS[key]} has no values in this range.` });
    } else if (firstValid > 0) {
      notes.push({ key, level: "info", text: `${INDICATOR_LABELS[key]} starts after the first ${firstValid} bars because it needs ${need} bars of history.` });
    }
  }
  const isDaily = typeof visibleCandles[0]?.time === "string";
  if (enabled.vwap && candleCount >= MIN_BARS.vwap && indicators.vwap.anchor === "monthly") {
    notes.push({ key: "vwapAnchor", level: "info", text: "VWAP restarts at the start of each calendar month on daily bars (each trading day on intraday bars)." });
  }
  if (enabled.ichimoku && candleCount >= MIN_BARS.ichimoku) {
    if (candleCount < ICHIMOKU_SPAN_B_BARS) {
      notes.push({ key: "ichimokuCloud", level: "info", text: `The Ichimoku cloud needs ${ICHIMOKU_SPAN_B_BARS} bars of history; only ${candleCount} available, so just Tenkan, Kijun and Chikou are drawn.` });
    } else if (visibleCandles.length && !isDaily) {
      notes.push({ key: "ichimokuCloud", level: "info", text: "On intraday charts the Ichimoku cloud stops at the last bar; it is projected ahead on daily bars only." });
    }
  }
  if (enabled.obv && candleCount >= MIN_BARS.obv && visibleCandles.length && visibleCandles.every((candle) => !candle.volume)) {
    notes.push({ key: "obvVolume", level: "info", text: "OBV is built from volume and the data provider reports none for this instrument (common for indices), so the line stays flat." });
  }
  if (enabled.volume && visibleCandles.length && visibleCandles.every((candle) => !candle.volume)) {
    notes.push({ key: "volume", level: "info", text: "The data provider reports no volume for this instrument (common for indices)." });
  }
  return notes;
}

/**
 * Index (in the normalised candles) where the visible intraday window starts.
 * The API's `view_start_index` refers to its own array; map it by timestamp so
 * it still lines up if any candle was dropped during normalisation.
 */
export function intradayViewStart(rawCandles, normalisedCandles, viewStartIndex) {
  const startTime = rawCandles?.[viewStartIndex]?.time;
  if (!isNum(startTime)) return 0;
  const found = normalisedCandles.findIndex((candle) => candle.time >= startTime);
  return found === -1 ? normalisedCandles.length : found;
}
