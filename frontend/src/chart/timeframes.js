// Bar-size ("timeframe") choices for the chart. Pure helpers, unit-tested with `node --test`.
//
// "1D" means daily bars. 5m / 15m / 1h are intraday bars from the existing /intraday endpoint,
// which serves the 1D and 1W ranges only. With no explicit choice the range decides, exactly as
// before: the 1D range shows 5m bars, the 1W range 15m bars, longer ranges daily bars.

export const TIMEFRAMES = [
  { key: "5m", label: "5m" },
  { key: "15m", label: "15m" },
  { key: "1h", label: "1h" },
  { key: "1D", label: "1D" },
];

export const INTRADAY_RANGE_KEYS = ["1D", "1W"];
const DEFAULT_BAR = { "1D": "5m", "1W": "15m" };

export const isIntradayRange = (period) => INTRADAY_RANGE_KEYS.includes(period);

/** The bar size actually on screen, for the dropdown to show. `interval` is null when not chosen. */
export function effectiveTimeframe(interval, period) {
  if (!isIntradayRange(period)) return "1D";
  return interval || DEFAULT_BAR[period];
}

/** Range to show after the person picks a timeframe. Daily bars -> 3M; intraday bars keep a 1D/1W range, else 1W. */
export function periodForTimeframe(timeframe, period) {
  if (timeframe === "1D") return isIntradayRange(period) ? "3M" : period;
  return isIntradayRange(period) ? period : "1W";
}

/** Explicit intraday interval to keep after a range is picked: only 1D/1W can carry one. */
export const intervalForPeriod = (interval, period) => (isIntradayRange(period) ? interval : null);

/** Query suffix for /intraday: empty when the range's own default bar size is wanted. */
export const intervalQuery = (interval) => (interval ? `&interval=${encodeURIComponent(interval)}` : "");
