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

/**
 * Supertrend (default ATR 10, multiplier 3) as on TradingView: Wilder-smoothed ATR seeded with the
 * average of the first `period` true ranges, bands at hl2 +/- mult x ATR that only tighten while the
 * trend holds. `line` is the active band and `direction` is 1 (uptrend, line below price) or -1
 * (downtrend, line above price). The first value is at index period - 1; its starting direction is
 * taken from where the close sits against hl2. Bars with non-finite OHLC are left as gaps.
 */
export function supertrend(candles, period = 10, mult = 3) {
  assertPeriod(period);
  const line = emptyLike(candles);
  const direction = emptyLike(candles);
  let previousClose = null;
  let trSum = 0;
  let seen = 0;
  let atr = null;
  let upper = null;
  let lower = null;
  let trend = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const { high, low, close } = candles[i] || {};
    if (![high, low, close].every(isNum)) continue;
    const trueRange = previousClose === null
      ? high - low : Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
    seen += 1;
    if (seen < period) { trSum += trueRange; previousClose = close; continue; }
    atr = seen === period ? (trSum + trueRange) / period : (atr * (period - 1) + trueRange) / period;
    const mid = (high + low) / 2;
    const basicUpper = mid + mult * atr;
    const basicLower = mid - mult * atr;
    if (trend === 0) {
      upper = basicUpper;
      lower = basicLower;
      trend = close > mid ? 1 : -1;
    } else {
      upper = basicUpper < upper || previousClose > upper ? basicUpper : upper;
      lower = basicLower > lower || previousClose < lower ? basicLower : lower;
      if (trend === -1 && close > upper) trend = 1;
      else if (trend === 1 && close < lower) trend = -1;
    }
    line[i] = trend === 1 ? lower : upper;
    direction[i] = trend;
    previousClose = close;
  }
  return { line, direction };
}

/**
 * Volume-weighted average price: running sum(typical price x volume) / sum(volume), with typical
 * price = (high + low + close) / 3. The running totals restart at every anchor: each trading day for
 * intraday bars (the exchange-local day encoded in the epoch time) and each calendar month for daily
 * bars, where a single-day session would only echo the bar itself. `session` numbers the anchors so
 * the chart can break the line between them instead of joining one session's end to the next one's
 * start. A bar is null until the anchor has seen some volume (indices often report none), and bars
 * with non-finite OHLC are left as gaps.
 */
export function vwap(candles) {
  const line = emptyLike(candles);
  const session = emptyLike(candles);
  const intraday = candles.length > 0 && typeof candles[0]?.time === "number";
  let anchor = null;
  let count = -1;
  let priceVolume = 0;
  let volume = 0;
  for (let i = 0; i < candles.length; i += 1) {
    const bar = candles[i] || {};
    const key = intraday ? Math.floor(bar.time / 86400) : String(bar.time).slice(0, 7);
    if (key !== anchor) { anchor = key; count += 1; priceVolume = 0; volume = 0; }
    session[i] = count;
    const { high, low, close } = bar;
    if (![high, low, close].every(isNum)) continue;
    const traded = isNum(bar.volume) && bar.volume > 0 ? bar.volume : 0;
    priceVolume += ((high + low + close) / 3) * traded;
    volume += traded;
    if (volume > 0) line[i] = priceVolume / volume;
  }
  return { line, session, anchor: intraday ? "session" : "monthly" };
}

/** (highest high + lowest low) / 2 over the `period` bars ending at `index`; null until the window is full and finite. */
function channelMidpoint(candles, index, period) {
  if (index < period - 1) return null;
  let highest = -Infinity;
  let lowest = Infinity;
  for (let j = index - period + 1; j <= index; j += 1) {
    const { high, low } = candles[j] || {};
    if (!isNum(high) || !isNum(low)) return null;
    if (high > highest) highest = high;
    if (low < lowest) lowest = low;
  }
  return (highest + lowest) / 2;
}

/**
 * Ichimoku Cloud (default 9, 26, 52, displacement 26). Tenkan-sen and Kijun-sen are the channel
 * midpoints over 9 and 26 bars. Senkou Span A is their average and Span B the 52-bar midpoint, both
 * plotted `displacement` bars ahead; Chikou is the close plotted `displacement` bars back. All
 * arrays are aligned to the input bars. The `displacement` spans that fall beyond the last bar come
 * back as `futureA` / `futureB` (futureA[k] belongs to the bar k + 1 after the last one) so the
 * caller can place them on a calendar of its own.
 */
export function ichimoku(candles, conversion = 9, base = 26, spanBPeriod = 52, displacement = 26) {
  assertPeriod(conversion, "conversion");
  assertPeriod(base, "base");
  assertPeriod(spanBPeriod, "spanBPeriod");
  assertPeriod(displacement, "displacement");
  const n = candles.length;
  const tenkan = emptyLike(candles);
  const kijun = emptyLike(candles);
  const rawA = emptyLike(candles);
  const rawB = emptyLike(candles);
  for (let i = 0; i < n; i += 1) {
    tenkan[i] = channelMidpoint(candles, i, conversion);
    kijun[i] = channelMidpoint(candles, i, base);
    if (tenkan[i] !== null && kijun[i] !== null) rawA[i] = (tenkan[i] + kijun[i]) / 2;
    rawB[i] = channelMidpoint(candles, i, spanBPeriod);
  }
  const senkouA = emptyLike(candles);
  const senkouB = emptyLike(candles);
  const chikou = emptyLike(candles);
  for (let i = 0; i < n; i += 1) {
    if (i >= displacement) { senkouA[i] = rawA[i - displacement]; senkouB[i] = rawB[i - displacement]; }
    const close = candles[i + displacement]?.close;
    chikou[i] = isNum(close) ? close : null;
  }
  const futureA = new Array(displacement).fill(null);
  const futureB = new Array(displacement).fill(null);
  for (let k = 0; k < displacement; k += 1) {
    const source = n - displacement + k;
    if (source >= 0 && source < n) { futureA[k] = rawA[source]; futureB[k] = rawB[source]; }
  }
  return { tenkan, kijun, senkouA, senkouB, chikou, futureA, futureB, displacement };
}

/**
 * Stochastic oscillator (default 14, 3, 3), "slow" form as on TradingView: raw %K =
 * (close - lowest low) / (highest high - lowest low) x 100 over `kPeriod` bars, %K is its
 * `kSmooth`-bar SMA and %D the `dPeriod`-bar SMA of %K. A window with no price range has no raw %K
 * (division by zero), so it is left as a gap rather than invented.
 */
export function stochastic(candles, kPeriod = 14, kSmooth = 3, dPeriod = 3) {
  assertPeriod(kPeriod, "kPeriod");
  assertPeriod(kSmooth, "kSmooth");
  assertPeriod(dPeriod, "dPeriod");
  const raw = emptyLike(candles);
  for (let i = kPeriod - 1; i < candles.length; i += 1) {
    const { close } = candles[i] || {};
    let highest = -Infinity;
    let lowest = Infinity;
    let finite = isNum(close);
    for (let j = i - kPeriod + 1; j <= i && finite; j += 1) {
      const { high, low } = candles[j] || {};
      if (!isNum(high) || !isNum(low)) { finite = false; break; }
      if (high > highest) highest = high;
      if (low < lowest) lowest = low;
    }
    if (finite && highest > lowest) raw[i] = ((close - lowest) / (highest - lowest)) * 100;
  }
  const k = sma(raw, kSmooth);
  return { k, d: sma(k, dPeriod) };
}

/** Bars of history each indicator needs before its first value. */
export const MIN_BARS = {
  sma20: 20, sma50: 50, ema20: 20, rsi14: 15, macd: 34, bollinger: 20, supertrend: 10, vwap: 1, ichimoku: 26, stochastic: 16,
};
