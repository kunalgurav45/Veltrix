// Pure helpers for the VELTRIX analytics panel and watchlist. No React, no DOM,
// no network. Everything is derived from real prices returned by the API; nothing
// is estimated, padded or invented. Unit-tested with `node --test`.
import { normalizeDailyCandles } from "./chartData.js";

const isNum = (value) => typeof value === "number" && Number.isFinite(value);

/** Forecast moves smaller than this (in percent) are shown as Neutral. */
export const FORECAST_THRESHOLD = 0.5;
/** RSI readings above / below these levels are labelled overbought / oversold. */
export const RSI_OVERBOUGHT = 70;
export const RSI_OVERSOLD = 30;

const TONE_LABELS = { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral" };

export function formatPercent(value, digits = 2) {
  if (!isNum(value)) return "--";
  const rounded = Number(value.toFixed(digits));
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}%`;
}

/** Direction of the ML forecast, from `predicted_change_percent`. */
export function forecastSignal(percent) {
  if (!isNum(percent)) return null;
  const key = percent >= FORECAST_THRESHOLD ? "bullish" : percent <= -FORECAST_THRESHOLD ? "bearish" : "neutral";
  return { key, label: TONE_LABELS[key] };
}

const NEEDS = { sma20: 20, sma50: 50, rsi14: 15, macd: 34 };
const unavailable = (key, label, bars) => ({ key, label, tone: "na", reading: `Needs ${bars}+ daily bars` });

/**
 * Rule-based readings of the latest daily bar. These describe where price sits
 * relative to common indicators; they are not predictions.
 */
export function technicalSignals(candles, indicators) {
  if (!candles?.length || !indicators) return [];
  const i = candles.length - 1;
  const close = candles[i].close;
  const at = (values) => (values && isNum(values[i]) ? values[i] : null);
  const sma20 = at(indicators.sma20);
  const sma50 = at(indicators.sma50);
  const rsi = at(indicators.rsi14);
  const macdLine = at(indicators.macd?.macd);
  const macdSignal = at(indicators.macd?.signal);
  const out = [];

  const versus = (key, label, average, bars) => {
    if (average === null) return unavailable(key, label, bars);
    if (close === average) return { key, label, tone: "neutral", reading: "At the average" };
    return { key, label, tone: close > average ? "bullish" : "bearish", reading: close > average ? "Price above" : "Price below" };
  };
  out.push(versus("price-sma20", "Price vs SMA 20", sma20, NEEDS.sma20));
  out.push(versus("price-sma50", "Price vs SMA 50", sma50, NEEDS.sma50));

  if (sma20 === null || sma50 === null) out.push(unavailable("sma-cross", "SMA 20 vs SMA 50", NEEDS.sma50));
  else if (sma20 === sma50) out.push({ key: "sma-cross", label: "SMA 20 vs SMA 50", tone: "neutral", reading: "Equal" });
  else out.push({ key: "sma-cross", label: "SMA 20 vs SMA 50", tone: sma20 > sma50 ? "bullish" : "bearish", reading: sma20 > sma50 ? "SMA 20 above" : "SMA 20 below" });

  if (rsi === null) out.push(unavailable("rsi", "RSI 14", NEEDS.rsi14));
  else if (rsi > RSI_OVERBOUGHT) out.push({ key: "rsi", label: "RSI 14", tone: "bearish", reading: `${rsi.toFixed(1)} · overbought` });
  else if (rsi < RSI_OVERSOLD) out.push({ key: "rsi", label: "RSI 14", tone: "bullish", reading: `${rsi.toFixed(1)} · oversold` });
  else out.push({ key: "rsi", label: "RSI 14", tone: "neutral", reading: `${rsi.toFixed(1)} · mid-range` });

  if (macdLine === null || macdSignal === null) out.push(unavailable("macd", "MACD (12, 26, 9)", NEEDS.macd));
  else if (macdLine === macdSignal) out.push({ key: "macd", label: "MACD (12, 26, 9)", tone: "neutral", reading: "On the signal line" });
  else out.push({ key: "macd", label: "MACD (12, 26, 9)", tone: macdLine > macdSignal ? "bullish" : "bearish", reading: macdLine > macdSignal ? "Above signal line" : "Below signal line" });
  return out;
}

/**
 * How many of the directional technical signals point the same way as the
 * forecast. This is a count of agreeing indicators, NOT a probability or a
 * model confidence: the backend returns neither.
 */
export function signalAgreement(forecastKey, signals) {
  if (forecastKey !== "bullish" && forecastKey !== "bearish") return null;
  const directional = (signals || []).filter((item) => item.tone === "bullish" || item.tone === "bearish");
  if (!directional.length) return null;
  return { agree: directional.filter((item) => item.tone === forecastKey).length, total: directional.length };
}

const YEAR_BARS = 252;

/** Summary figures computed from real daily candles. */
export function marketStats(candles) {
  if (!candles?.length) return null;
  const last = candles.at(-1);
  const previous = candles.length > 1 ? candles.at(-2) : null;
  const change = previous ? last.close - previous.close : null;
  const changePercent = previous && previous.close > 0 ? (change / previous.close) * 100 : null;
  const window = candles.slice(-YEAR_BARS);
  const volumes = candles.slice(-20).map((candle) => candle.volume).filter((value) => isNum(value) && value > 0);
  return {
    last: last.close, date: last.time, change, changePercent,
    high: Math.max(...window.map((candle) => candle.high)),
    low: Math.min(...window.map((candle) => candle.low)),
    windowBars: window.length,
    // "52W" is only claimed when roughly a full year of bars is present.
    windowLabel: window.length >= 240 ? "52W" : `${window.length}D`,
    averageVolume: volumes.length ? volumes.reduce((sum, value) => sum + value, 0) / volumes.length : null,
  };
}

/** Watchlist row data from a `/stock/{ticker}` response: last daily close and its change. */
export function quoteFromHistory(data) {
  const candles = normalizeDailyCandles(data?.history);
  if (!candles.length) return null;
  const last = candles.at(-1);
  const previous = candles.length > 1 ? candles.at(-2) : null;
  const change = previous ? last.close - previous.close : null;
  return {
    price: last.close, date: last.time, change,
    percent: previous && previous.close > 0 ? (change / previous.close) * 100 : null,
    currency: data?.currency || "",
  };
}

const SYMBOL_PATTERN = /^\^?[A-Z0-9][A-Z0-9.^=-]{0,19}$/;
export const DEFAULT_WATCHLIST = ["AAPL", "MSFT", "RELIANCE.NS", "TCS.BO", "INFY.NS", "HDFCBANK.NS"];

/** Parses a stored watchlist; falls back to the defaults for anything malformed. */
export function parseWatchlist(raw) {
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [...DEFAULT_WATCHLIST];
    const clean = [...new Set(list.filter((item) => typeof item === "string" && SYMBOL_PATTERN.test(item)))].slice(0, 30);
    return clean;
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}
