// Pure helpers for the 2x2 multi-chart grid. Unit-tested with `node --test` (tests/grid.test.mjs).
// Every pane is plain data ({ id, symbol, timeframe }), so one pane can change without touching the others.

import { intradayViewStart, normalizeDailyCandles, normalizeIntradayCandles } from "../chart/chartData.js";

export const GRID_STORAGE_KEY = "veltrixGridPanes";
export const GRID_TIMEFRAMES = [
  { key: "5m", label: "5m" },
  { key: "15m", label: "15m" },
  { key: "1h", label: "1h" },
  { key: "1D", label: "1D" },
];
const TIMEFRAME_KEYS = GRID_TIMEFRAMES.map((item) => item.key);
const DAILY_PERIOD = "6mo"; // 1D panes show about six months of daily bars
const SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9^.\-=&]{0,23}$/;

export const DEFAULT_PANES = [
  { id: "pane-1", symbol: "^NSEI", timeframe: "1D" },
  { id: "pane-2", symbol: "^NSEBANK", timeframe: "1D" },
  { id: "pane-3", symbol: "RELIANCE.NS", timeframe: "1D" },
  { id: "pane-4", symbol: "TCS.NS", timeframe: "1D" },
];

const FRIENDLY_NAMES = { "^NSEI": "NIFTY 50", "^NSEBANK": "BANK NIFTY", "^BSESN": "SENSEX", "^CNXIT": "NIFTY IT" };

export const paneLabel = (symbol) => FRIENDLY_NAMES[symbol] || symbol;

/** Upper-cased symbol if it looks like a Yahoo-style ticker, else null. */
export function sanitizeSymbol(raw) {
  if (typeof raw !== "string") return null;
  const symbol = raw.trim().toUpperCase();
  return SYMBOL_PATTERN.test(symbol) ? symbol : null;
}

export const defaultPanes = () => DEFAULT_PANES.map((pane) => ({ ...pane }));

/** Replace one pane's fields; every other pane object is returned unchanged (same reference). */
export function updatePane(panes, id, patch) {
  return panes.map((pane) => (pane.id === id ? { ...pane, ...patch } : pane));
}

/** Parse the saved layout. Anything malformed falls back per pane, so a bad entry never blanks the grid. */
export function parsePanes(raw) {
  let saved;
  try { saved = JSON.parse(raw); } catch { return defaultPanes(); }
  if (!Array.isArray(saved)) return defaultPanes();
  return DEFAULT_PANES.map((fallback, index) => {
    const entry = saved[index];
    const symbol = sanitizeSymbol(entry?.symbol);
    const timeframe = TIMEFRAME_KEYS.includes(entry?.timeframe) ? entry.timeframe : fallback.timeframe;
    return { id: fallback.id, symbol: symbol || fallback.symbol, timeframe };
  });
}

/**
 * Backend request for one pane, using the existing endpoints only.
 * 1D -> /stock daily history; 5m -> /intraday 1D range; 15m and 1h -> /intraday 1W range (more sessions per bar size).
 */
export function paneRequest(symbol, timeframe) {
  const encoded = encodeURIComponent(symbol);
  if (timeframe === "1D") return { key: `${symbol}|1D`, intraday: false, path: `/stock/${encoded}?period=${DAILY_PERIOD}` };
  const range = timeframe === "5m" ? "1D" : "1W";
  return { key: `${symbol}|${timeframe}`, intraday: true, path: `/intraday/${encoded}?range=${range}&interval=${encodeURIComponent(timeframe)}` };
}

/** Candles to draw from an API payload. Intraday payloads include warm-up sessions before view_start_index; they are cut off. */
export function paneCandles(request, data) {
  if (!data) return [];
  if (!request.intraday) return normalizeDailyCandles(data.history);
  const all = normalizeIntradayCandles(data.candles);
  return all.slice(intradayViewStart(data.candles, all, data.view_start_index));
}

/** Last price and change for the pane header. Daily: vs the previous close. Intraday: vs the first bar's open on screen. */
export function paneStats(candles, intraday) {
  const last = candles.at(-1);
  if (!last) return null;
  const reference = intraday ? candles[0].open : candles.length > 1 ? candles.at(-2).close : null;
  if (!(reference > 0)) return { price: last.close, change: null, changePercent: null };
  const change = last.close - reference;
  return { price: last.close, change, changePercent: (change / reference) * 100 };
}
