// Pure helpers for the advanced chart types (Heikin-Ashi, Renko, Baseline).
// No React, no DOM, no network: everything here is unit-tested with `node --test`.

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round8 = (value) => Math.round(value * 1e8) / 1e8;

export const ADVANCED_CHART_TYPES = [
  ["heikinashi", "Heikin-Ashi"],
  ["renko", "Renko"],
  ["baseline", "Baseline"],
];
export const isAdvancedChartType = (key) => ADVANCED_CHART_TYPES.some(([type]) => type === key);

export const RENKO_ATR_PERIOD = 14;
export const RENKO_MAX_BRICKS = 2000;

/**
 * Heikin-Ashi candles. One output candle per input candle, same time and volume.
 *   haClose = (O + H + L + C) / 4
 *   haOpen  = (previous haOpen + previous haClose) / 2   (first bar: (O + C) / 2)
 *   haHigh  = max(H, haOpen, haClose)
 *   haLow   = min(L, haOpen, haClose)
 */
export function heikinAshiCandles(candles) {
  const result = [];
  for (const candle of candles || []) {
    const close = (candle.open + candle.high + candle.low + candle.close) / 4;
    const previous = result.at(-1);
    const open = previous ? (previous.open + previous.close) / 2 : (candle.open + candle.close) / 2;
    result.push({
      time: candle.time, open, high: Math.max(candle.high, open, close), low: Math.min(candle.low, open, close),
      close, volume: candle.volume,
    });
  }
  return result;
}

/** Average true range over the last `period` bars (uses fewer bars if that is all there is). */
export function averageTrueRange(candles, period = RENKO_ATR_PERIOD) {
  if (!candles || candles.length < 2) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const { high, low } = candles[i];
    const previousClose = candles[i - 1].close;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  const recent = ranges.slice(-period);
  const atr = recent.reduce((sum, value) => sum + value, 0) / recent.length;
  return isNum(atr) && atr > 0 ? atr : null;
}

/** Round a box size to two significant digits so brick levels are easy to read. */
export function niceBoxSize(value) {
  if (!isNum(value) || value <= 0) return null;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return round8(Math.max(Math.round(value / magnitude * 10) / 10, 0.1) * magnitude);
}

/**
 * Box size used for Renko: ATR(14) of the bars on screen, rounded; 1% of the last close
 * when there are too few bars (or no range) to measure an ATR.
 */
export function renkoBoxSize(candles) {
  const atr = niceBoxSize(averageTrueRange(candles));
  if (atr) return atr;
  const last = candles?.at(-1)?.close;
  return isNum(last) && last > 0 ? niceBoxSize(last * 0.01) : null;
}

/**
 * Close-based Renko bricks.
 *  - A brick is added when the close moves one full box beyond the last brick's close (trend
 *    continuation) or two boxes back (reversal, i.e. one box beyond the last brick's open).
 *  - A single large move can add several bricks; each carries the time of the bar that caused it.
 *  - Levels are integer multiples of the box from the first close, so no float drift builds up.
 * Returns { boxSize, bricks: [{ index, time, open, close, high, low, direction }] }
 * (direction 1 = up, -1 = down). If the series would need more than `maxBricks`, the box is
 * enlarged by whole multiples until it fits.
 */
export function renkoBricks(candles, boxSize = renkoBoxSize(candles), maxBricks = RENKO_MAX_BRICKS) {
  if (!candles?.length || !isNum(boxSize) || boxSize <= 0) return { boxSize: null, bricks: [] };
  let box = boxSize;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const bricks = buildBricks(candles, box);
    if (bricks.length <= maxBricks) return { boxSize: box, bricks };
    box = round8(box * Math.ceil(bricks.length / maxBricks));
  }
  return { boxSize: box, bricks: buildBricks(candles, box).slice(-maxBricks) };
}

function buildBricks(candles, box) {
  const anchor = candles[0].close;
  const price = (level) => round8(anchor + level * box);
  const bricks = [];
  let openLevel = 0;
  let closeLevel = 0;
  let direction = 0;
  // Adds one brick. A reversal starts from the last brick's open, a continuation from its close.
  const move = (time, dir) => {
    const from = direction === 0 || direction === dir ? closeLevel : openLevel;
    const to = from + dir;
    const open = price(from);
    const close = price(to);
    bricks.push({ index: bricks.length, time, open, close, high: Math.max(open, close), low: Math.min(open, close), direction: dir });
    openLevel = from;
    closeLevel = to;
    direction = dir;
  };
  for (const candle of candles) {
    const level = (candle.close - anchor) / box;
    const up = Math.floor(level + 1e-9);
    const down = Math.ceil(level - 1e-9);
    if (direction >= 0 && up >= closeLevel + 1) {
      while (closeLevel < up) move(candle.time, 1);
    } else if (direction <= 0 && down <= closeLevel - 1) {
      while (closeLevel > down) move(candle.time, -1);
    } else if (direction === 1 && down <= openLevel - 1) {
      move(candle.time, -1);
      while (closeLevel > down) move(candle.time, -1);
    } else if (direction === -1 && up >= openLevel + 1) {
      move(candle.time, 1);
      while (closeLevel < up) move(candle.time, 1);
    }
  }
  return bricks;
}

/** Fixed, ascending synthetic timestamps (one per brick) so the chart can place bricks side by side. */
export const RENKO_BASE_TIME = Date.UTC(2000, 0, 3) / 1000;
export const RENKO_TIME_STEP = 86400;
export const renkoTime = (index) => RENKO_BASE_TIME + index * RENKO_TIME_STEP;
export const renkoIndexFromTime = (time) => Math.round((time - RENKO_BASE_TIME) / RENKO_TIME_STEP);

/** Candlestick-series data for the bricks. */
export const renkoSeriesData = (bricks) => bricks.map((brick) => ({
  time: renkoTime(brick.index), open: brick.open, high: brick.high, low: brick.low, close: brick.close,
}));

/** Reference level for the Baseline chart: the first close on screen (change since the start of the view). */
export function baselineReference(candles) {
  const first = candles?.[0]?.close;
  return isNum(first) && first > 0 ? first : null;
}
