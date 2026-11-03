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

/**
 * Stochastic RSI (default 14, 14, 3, 3) as on TradingView: the stochastic formula applied to the RSI
 * instead of the price. Raw = (RSI - lowest RSI) / (highest RSI - lowest RSI) x 100 over `stochPeriod`
 * RSI values, %K is its `kSmooth`-bar SMA and %D the `dPeriod`-bar SMA of %K. A window where the RSI
 * does not move has no raw value (division by zero) and is left as a gap rather than invented.
 */
export function stochRsi(values, rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dPeriod = 3) {
  assertPeriod(rsiPeriod, "rsiPeriod");
  assertPeriod(stochPeriod, "stochPeriod");
  assertPeriod(kSmooth, "kSmooth");
  assertPeriod(dPeriod, "dPeriod");
  const rsiValues = rsi(values, rsiPeriod);
  const raw = emptyLike(values);
  for (let i = stochPeriod - 1; i < rsiValues.length; i += 1) {
    let highest = -Infinity;
    let lowest = Infinity;
    let finite = true;
    for (let j = i - stochPeriod + 1; j <= i; j += 1) {
      if (!isNum(rsiValues[j])) { finite = false; break; }
      if (rsiValues[j] > highest) highest = rsiValues[j];
      if (rsiValues[j] < lowest) lowest = rsiValues[j];
    }
    if (finite && highest > lowest) raw[i] = ((rsiValues[i] - lowest) / (highest - lowest)) * 100;
  }
  const k = sma(raw, kSmooth);
  return { k, d: sma(k, dPeriod) };
}

/** True range of bar `index`: the first bar has no previous close, so it is just high - low. */
function trueRangeAt(candles, index) {
  const { high, low } = candles[index] || {};
  const previousClose = index > 0 ? candles[index - 1]?.close : null;
  if (!isNum(high) || !isNum(low)) return null;
  if (index === 0) return high - low;
  if (!isNum(previousClose)) return null;
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}

/**
 * Average True Range (default 14), Wilder smoothing as on TradingView: the first value (at index
 * period - 1) is the plain average of the first `period` true ranges, after that
 * ATR = (previous ATR x (period - 1) + true range) / period. In price units.
 */
export function atr(candles, period = 14) {
  assertPeriod(period);
  const out = emptyLike(candles);
  let run = 0; // consecutive bars with a usable true range
  let sum = 0;
  let previous = null;
  for (let i = 0; i < candles.length; i += 1) {
    const trueRange = trueRangeAt(candles, i);
    if (trueRange === null) { run = 0; sum = 0; previous = null; continue; } // a broken bar restarts the warm-up instead of being guessed
    run += 1;
    if (previous !== null) {
      previous = (previous * (period - 1) + trueRange) / period;
      out[i] = previous;
    } else {
      sum += trueRange;
      if (run === period) { previous = sum / period; out[i] = previous; }
    }
  }
  return out;
}

/**
 * Average Directional Index (default 14) with Wilder smoothing. +DM / -DM / true range are smoothed
 * as running Wilder sums (first sum = the first `period` values from bar 1), +DI / -DI are those
 * sums relative to the smoothed true range (x 100) and DX = |+DI - -DI| / (+DI + -DI) x 100. ADX is the
 * average of the first `period` DX values, then (previous ADX x (period - 1) + DX) / period. The
 * first +DI / -DI is at index `period`, the first ADX at index 2 x period - 1. No directional
 * movement at all gives DX 0 (the TradingView convention). Needs clean OHLC; a bad bar leaves gaps.
 */
export function adx(candles, period = 14) {
  assertPeriod(period);
  const n = candles.length;
  const adxOut = emptyLike(candles);
  const plusDi = emptyLike(candles);
  const minusDi = emptyLike(candles);
  if (n < period + 1) return { adx: adxOut, plusDi, minusDi };
  const clean = candles.every((candle) => candle && [candle.high, candle.low, candle.close].every(isNum));
  if (!clean) return { adx: adxOut, plusDi, minusDi };
  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  let adxValue = null;
  let dxSum = 0;
  let dxCount = 0;
  for (let i = 1; i < n; i += 1) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    const plus = up > down && up > 0 ? up : 0;
    const minus = down > up && down > 0 ? down : 0;
    const trueRange = trueRangeAt(candles, i);
    if (i <= period) {
      smoothTr += trueRange; smoothPlus += plus; smoothMinus += minus;
      if (i < period) continue;
    } else {
      smoothTr = smoothTr - smoothTr / period + trueRange;
      smoothPlus = smoothPlus - smoothPlus / period + plus;
      smoothMinus = smoothMinus - smoothMinus / period + minus;
    }
    if (smoothTr <= 0) continue; // a window with no range at all has no directional indicators
    const pdi = (smoothPlus / smoothTr) * 100;
    const mdi = (smoothMinus / smoothTr) * 100;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    const total = pdi + mdi;
    const dx = total === 0 ? 0 : (Math.abs(pdi - mdi) / total) * 100;
    if (adxValue === null) {
      dxSum += dx; dxCount += 1;
      if (dxCount === period) { adxValue = dxSum / period; adxOut[i] = adxValue; }
    } else {
      adxValue = (adxValue * (period - 1) + dx) / period;
      adxOut[i] = adxValue;
    }
  }
  return { adx: adxOut, plusDi, minusDi };
}

/**
 * On-Balance Volume: a running total that adds the bar's volume when the close is above the previous
 * close, subtracts it when below and leaves it unchanged when equal. It starts at 0 on the first bar,
 * so only changes in the line mean anything (the level depends on where the history starts). Bars
 * with a non-finite close are left as gaps and the running total carries over them; missing volume
 * counts as 0 (indices usually report none, which gives a flat line).
 */
export function obv(candles) {
  const out = emptyLike(candles);
  let total = 0;
  let previousClose = null;
  for (let i = 0; i < candles.length; i += 1) {
    const { close, volume } = candles[i] || {};
    if (!isNum(close)) continue;
    const traded = isNum(volume) && volume > 0 ? volume : 0;
    if (previousClose !== null) total += close > previousClose ? traded : close < previousClose ? -traded : 0;
    previousClose = close;
    out[i] = total;
  }
  return out;
}

/** Bars of history each indicator needs before its first value. */
export const MIN_BARS = {
  sma20: 20, sma50: 50, ema20: 20, rsi14: 15, macd: 34, bollinger: 20, supertrend: 10, vwap: 1, ichimoku: 26, stochastic: 16,
  stochrsi: 30, atr14: 14, adx14: 28, obv: 2,
};
