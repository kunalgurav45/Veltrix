// Technical indicators computed from real closing prices.
// Every function returns an array the same length as its input, with `null`
// wherever there is not yet enough history. Nothing is padded or back-filled.

const isNum = (value) => typeof value === "number" && Number.isFinite(value);

function assertPeriod(period, name = "period") {
  if (!Number.isInteger(period) || period < 1) throw new RangeError(`${name} must be a positive integer`);
}

const emptyLike = (values) => new Array(values.length).fill(null);

/** Simple moving average. First value appears at index period - 1. */
export function sma(values, period) {
  assertPeriod(period);
  const out = emptyLike(values);
  let sum = 0;
  let invalid = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (isNum(values[i])) sum += values[i]; else invalid += 1;
    if (i >= period) {
      if (isNum(values[i - period])) sum -= values[i - period]; else invalid -= 1;
    }
    if (i >= period - 1 && invalid === 0) out[i] = sum / period;
  }
  return out;
}

/**
 * Exponential moving average, seeded with the SMA of the first `period`
 * values (the TradingView / textbook convention). First value at index period - 1.
 */
export function ema(values, period) {
  assertPeriod(period);
  const out = emptyLike(values);
  if (values.length < period) return out;
  let seed = 0;
  for (let i = 0; i < period; i += 1) {
    if (!isNum(values[i])) return out;
    seed += values[i];
  }
  const k = 2 / (period + 1);
  let previous = seed / period;
  out[period - 1] = previous;
  for (let i = period; i < values.length; i += 1) {
    if (!isNum(values[i])) continue; // leave a gap rather than invent a value
    previous = values[i] * k + previous * (1 - k);
    out[i] = previous;
  }
  return out;
}

function rsiFrom(avgGain, avgLoss) {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/** Relative Strength Index with Wilder smoothing. First value at index period. */
export function rsi(values, period = 14) {
  assertPeriod(period);
  const out = emptyLike(values);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (!isNum(change)) return out;
    if (change > 0) gain += change; else loss -= change;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = rsiFrom(avgGain, avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    if (!isNum(change)) continue;
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    out[i] = rsiFrom(avgGain, avgLoss);
  }
  return out;
}

/**
 * MACD (default 12, 26, 9). MACD line starts at index slow - 1; the signal line
 * (EMA of the MACD line) and histogram start at index slow + signal - 2.
 */
export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  assertPeriod(fast, "fast");
  assertPeriod(slow, "slow");
  assertPeriod(signalPeriod, "signalPeriod");
  if (fast >= slow) throw new RangeError("fast period must be shorter than slow period");
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const line = values.map((_, i) => (fastEma[i] !== null && slowEma[i] !== null ? fastEma[i] - slowEma[i] : null));
  const signal = emptyLike(values);
  const first = line.findIndex((value) => value !== null);
  if (first !== -1) ema(line.slice(first), signalPeriod).forEach((value, offset) => { signal[first + offset] = value; });
  const histogram = line.map((value, i) => (value !== null && signal[i] !== null ? value - signal[i] : null));
  return { macd: line, signal, histogram };
}

/**
 * Bollinger Bands: SMA(period) +/- mult x standard deviation of the same window.
 * Uses the population standard deviation (divide by N), as charting platforms do.
 */
export function bollinger(values, period = 20, mult = 2) {
  assertPeriod(period);
  const middle = sma(values, period);
  const upper = emptyLike(values);
  const lower = emptyLike(values);
  for (let i = period - 1; i < values.length; i += 1) {
    if (middle[i] === null) continue;
    let squares = 0;
    for (let j = i - period + 1; j <= i; j += 1) squares += (values[j] - middle[i]) ** 2;
    const deviation = Math.sqrt(squares / period);
    upper[i] = middle[i] + mult * deviation;
    lower[i] = middle[i] - mult * deviation;
  }
  return { middle, upper, lower };
}

/** Bars of history each indicator needs before its first value. */
export const MIN_BARS = { sma20: 20, sma50: 50, ema20: 20, rsi14: 15, macd: 34, bollinger: 20 };
