// Pure helpers for the professional chart types: OHLC bars, hollow candles, high-low, volume candles,
// volume profile, Kagi, Point & Figure, Line Break and Range. No React, no DOM, no chart library, no
// network: everything here is unit-tested with `node --test`.
//
// Charts that do not plot one bar per candle (Kagi, Point & Figure, Line Break, Range) are built as a
// "slot model": { proType, title, boxSize, bricks }. Each brick has { index, time, open, high, low, close,
// direction } (plus type-specific fields) and is drawn on its own evenly spaced slot, exactly like Renko.

import { niceBoxSize, renkoBoxSize } from "../chart/advancedCharts.js";
import { formatChartTime, formatNumber, formatPrice, formatVolume } from "../chart/chartData.js";

export { renkoIndexFromTime as slotIndex, renkoTime as slotTime } from "../chart/advancedCharts.js";

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round8 = (value) => Math.round(value * 1e8) / 1e8;
const EPS = 1e-9;

export const PRO_CHART_GROUPS = [
  { title: "Price bars", types: [["ohlc", "OHLC Bars", "Bar with ticks"], ["hollow", "Hollow Candles", "Hollow when up"], ["highlow", "High-Low", "Low to high"]] },
  { title: "Volume", types: [["volumecandles", "Volume Candles", "Width = volume"], ["volumeprofile", "Volume Profile", "Volume by price"]] },
  { title: "Reversal and Japanese", types: [["kagi", "Kagi", "Reversal lines"], ["pointfigure", "Point & Figure", "X and O columns"], ["linebreak", "Line Break", "3-line break"], ["range", "Range", "Fixed-size bars"]] },
];
export const PRO_CHART_TYPES = PRO_CHART_GROUPS.flatMap((group) => group.types.map(([key]) => key));
export const PRO_CHART_LABELS = Object.fromEntries(PRO_CHART_GROUPS.flatMap((group) => group.types.map(([key, label]) => [key, label])));
export const SLOT_CHART_TYPES = ["kagi", "pointfigure", "linebreak", "range"];
export const isProChartType = (key) => PRO_CHART_TYPES.includes(key);
export const isSlotChartType = (key) => SLOT_CHART_TYPES.includes(key);

export const POINT_FIGURE_REVERSAL = 3;
export const LINE_BREAK_COUNT = 3;
export const MAX_RANGE_BARS = 2000;
export const MAX_KAGI_LINES = 1500;
export const MAX_POINT_FIGURE_COLUMNS = 400;
export const MAX_LINE_BREAK_LINES = 2000;

/** Build with a size; if too many items come out, enlarge the size by whole multiples until they fit. */
function fitToLimit(build, size, maxItems) {
  const reindex = (items) => items.map((item, index) => ({ ...item, index }));
  let current = size;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const items = build(current);
    if (items.length <= maxItems) return { boxSize: current, bricks: reindex(items) };
    current = round8(current * Math.ceil(items.length / maxItems));
  }
  return { boxSize: current, bricks: reindex(build(current).slice(-maxItems)) };
}

const colorByPreviousClose = (candles, index, up, down) => {
  const candle = candles[index];
  const previous = index > 0 ? candles[index - 1].close : candle.open;
  return candle.close >= previous ? up : down;
};

/**
 * Hollow candlesticks: the outline colour follows the close versus the previous close (green up, red down);
 * the body is hollow when the bar closed above its open and filled when it closed at or below it.
 */
export function hollowCandleData(candles, { up, down, clear = "rgba(0,0,0,0)" }) {
  return candles.map((candle, index) => {
    const tone = colorByPreviousClose(candles, index, up, down);
    return {
      time: candle.time, open: candle.open, high: candle.high, low: candle.low, close: candle.close,
      color: candle.close > candle.open ? clear : tone, borderColor: tone, wickColor: tone,
    };
  });
}

/**
 * High-Low columns: one floating column per bar from its low to its high. It is a candlestick whose body runs
 * low to high (so the column is solid) with the real open/close hidden; colour follows close versus previous close.
 */
export function highLowData(candles, { up, down }) {
  return candles.map((candle, index) => {
    const tone = colorByPreviousClose(candles, index, up, down);
    return { time: candle.time, open: candle.low, high: candle.high, low: candle.low, close: candle.high, color: tone, borderColor: tone, wickColor: tone };
  });
}

export const MIN_VOLUME_WIDTH = 0.18;
export const FLAT_VOLUME_WIDTH = 0.7;

/**
 * Candle width as a share of the bar slot for Volume Candles: volume relative to the 95th percentile of the bars
 * on screen (so one spike does not shrink every other candle), kept between MIN_VOLUME_WIDTH and 1.
 * Symbols without volume (many indices) get one uniform width.
 */
export function volumeWidthRatios(candles) {
  const volumes = candles.map((candle) => (isNum(candle.volume) && candle.volume > 0 ? candle.volume : 0));
  const positive = volumes.filter((value) => value > 0).sort((a, b) => a - b);
  if (!positive.length) return volumes.map(() => FLAT_VOLUME_WIDTH);
  const reference = positive[Math.min(positive.length - 1, Math.floor(positive.length * 0.95))];
  return volumes.map((volume) => Math.min(1, Math.max(MIN_VOLUME_WIDTH, volume / reference)));
}

export const volumeCandleData = (candles) => {
  const ratios = volumeWidthRatios(candles);
  return candles.map(({ time, open, high, low, close }, index) => ({ time, open, high, low, close, ratio: ratios[index] }));
};

// ----- Volume profile and session volume -----

export const PROFILE_ROWS = 40;
export const VALUE_AREA_SHARE = 0.7;

/** Trading-day key of a bar: the date string for daily bars, the exchange-local date for intraday bars. */
export function sessionKey(time) {
  if (typeof time === "string") return time.slice(0, 10);
  if (isNum(time)) return new Date(time * 1000).toISOString().slice(0, 10); // seconds are exchange wall-clock encoded as UTC
  return "";
}

/** Total volume per trading day: Map("YYYY-MM-DD" -> volume). */
export function sessionVolumes(candles) {
  const totals = new Map();
  for (const candle of candles || []) {
    if (!isNum(candle.volume) || candle.volume <= 0) continue;
    const key = sessionKey(candle.time);
    totals.set(key, (totals.get(key) || 0) + candle.volume);
  }
  return totals;
}

/**
 * Volume by price over the bars given. OHLCV bars carry no tick data, so each bar's volume is spread evenly across
 * its high-low range (a bar that traded at one price goes to that price's row). Rows are equal price slices.
 * Returns null when there is no price range or no volume (for example an index).
 * { rows: [{ index, low, high, volume, up, down }], step, total, maxVolume, pocIndex, poc, vah, val, valueArea: [lo, hi], sessions }
 */
export function volumeProfile(candles, rowCount = PROFILE_ROWS, valueAreaShare = VALUE_AREA_SHARE) {
  if (!candles?.length) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const candle of candles) {
    if (isNum(candle.low) && candle.low < min) min = candle.low;
    if (isNum(candle.high) && candle.high > max) max = candle.high;
  }
  const span = max - min;
  if (!(span > 0)) return null;
  const step = span / rowCount;
  const rows = Array.from({ length: rowCount }, (_, index) => ({ index, low: min + index * step, high: min + (index + 1) * step, volume: 0, up: 0, down: 0 }));
  const clampRow = (value) => Math.min(rowCount - 1, Math.max(0, value));
  const add = (row, volume, bullish) => { row.volume += volume; if (bullish) row.up += volume; else row.down += volume; };
  for (const candle of candles) {
    const { volume } = candle;
    if (!isNum(volume) || volume <= 0) continue;
    const bullish = candle.close >= candle.open;
    const range = candle.high - candle.low;
    if (!(range > 0)) { add(rows[clampRow(Math.floor((candle.high - min) / step))], volume, bullish); continue; }
    const first = clampRow(Math.floor((candle.low - min) / step));
    const last = clampRow(Math.floor((candle.high - min) / step - EPS));
    for (let index = first; index <= last; index += 1) {
      const overlap = Math.min(candle.high, rows[index].high) - Math.max(candle.low, rows[index].low);
      if (overlap > 0) add(rows[index], (volume * overlap) / range, bullish);
    }
  }
  const total = rows.reduce((sum, row) => sum + row.volume, 0);
  if (!(total > 0)) return null;
  let pocIndex = 0;
  rows.forEach((row, index) => { if (row.volume > rows[pocIndex].volume) pocIndex = index; });
  let lo = pocIndex;
  let hi = pocIndex;
  let covered = rows[pocIndex].volume;
  while (covered < total * valueAreaShare && (lo > 0 || hi < rowCount - 1)) {
    const below = lo > 0 ? rows[lo - 1].volume : -1;
    const above = hi < rowCount - 1 ? rows[hi + 1].volume : -1;
    if (above >= below) { hi += 1; covered += rows[hi].volume; } else { lo -= 1; covered += rows[lo].volume; }
  }
  return {
    rows, step, total, maxVolume: rows[pocIndex].volume, pocIndex,
    poc: (rows[pocIndex].low + rows[pocIndex].high) / 2, vah: rows[hi].high, val: rows[lo].low, valueArea: [lo, hi],
    sessions: sessionVolumes(candles),
  };
}

// ----- Range bars -----

/**
 * Range bars: every bar spans exactly `rangeSize` from high to low and closes at its high or its low; the next bar
 * opens where the last closed. Time does not matter, only price movement. Each candle is fed as its price path
 * (open, low, high, close for an up bar; open, high, low, close for a down bar), so the order of the highs and lows
 * inside a bar is an approximation. Returns { boxSize, bricks }.
 */
export function rangeBars(candles, rangeSize = renkoBoxSize(candles), maxBars = MAX_RANGE_BARS) {
  if (!candles?.length || !isNum(rangeSize) || rangeSize <= 0) return { boxSize: null, bricks: [] };
  return fitToLimit((size) => buildRange(candles, size), rangeSize, maxBars);
}

function buildRange(candles, size) {
  const bars = [];
  let open = null;
  let hi = 0;
  let lo = 0;
  const push = (time, barOpen, high, low, close) => bars.push({ index: bars.length, time, open: barOpen, high, low, close, direction: close >= barOpen ? 1 : -1 });
  const feed = (time, price) => {
    if (open === null) { open = price; hi = price; lo = price; return; }
    const goesUp = price > hi;
    hi = Math.max(hi, price);
    lo = Math.min(lo, price);
    while (hi - lo >= size - EPS) {
      if (goesUp) {
        const close = round8(lo + size);
        push(time, open, close, lo, close);
        open = close; lo = close; hi = Math.max(close, price);
      } else {
        const close = round8(hi - size);
        push(time, open, hi, close, close);
        open = close; hi = close; lo = Math.min(close, price);
      }
    }
  };
  for (const candle of candles) {
    const path = candle.close >= candle.open ? [candle.open, candle.low, candle.high, candle.close] : [candle.open, candle.high, candle.low, candle.close];
    for (const price of path) feed(candle.time, price);
  }
  return bars;
}

// ----- Kagi -----

/**
 * Kagi lines from closing prices. A line keeps extending while price moves its way and reverses once price turns
 * back by `reversal`. The line is thick (yang) once it rises above the previous shoulder and thin (yin) once it
 * falls below the previous waist. Each line: { index, time, start, end, open, close, high, low, direction,
 * startThick, endThick, flip } where `flip` is the price at which thickness changed inside the line (or null).
 * Returns { boxSize: reversal, bricks }.
 */
export function kagiLines(candles, reversal = renkoBoxSize(candles), maxLines = MAX_KAGI_LINES) {
  if (!candles?.length || !isNum(reversal) || reversal <= 0) return { boxSize: null, bricks: [] };
  return fitToLimit((size) => buildKagi(candles, size), reversal, maxLines);
}

function buildKagi(candles, reversal) {
  const lines = [];
  let line = null; // { direction, from, to, time, startThick, thick, flip }
  let peak = null; // end of the last finished up line (the shoulder)
  let trough = null; // end of the last finished down line (the waist)
  const base = candles[0].close;
  const extend = (target, price) => {
    target.to = price;
    if (target.direction === 1 && !target.thick && peak !== null && price > peak) { target.thick = true; target.flip = peak; }
    if (target.direction === -1 && target.thick && trough !== null && price < trough) { target.thick = false; target.flip = trough; }
  };
  const finish = () => {
    lines.push({
      index: lines.length, time: line.time, start: line.from, end: line.to, open: line.from, close: line.to,
      high: Math.max(line.from, line.to), low: Math.min(line.from, line.to), direction: line.direction,
      startThick: line.startThick, endThick: line.thick, flip: line.flip,
    });
    if (line.direction === 1) peak = line.to; else trough = line.to;
  };
  for (const { close: price, time } of candles) {
    if (!line) {
      if (price - base >= reversal - EPS) line = { direction: 1, from: base, to: price, time, startThick: true, thick: true, flip: null };
      else if (base - price >= reversal - EPS) line = { direction: -1, from: base, to: price, time, startThick: false, thick: false, flip: null };
      continue;
    }
    if (line.direction === 1 ? price > line.to : price < line.to) {
      extend(line, price);
    } else if (Math.abs(line.to - price) >= reversal - EPS) {
      finish();
      line = { direction: -line.direction, from: line.to, to: price, time, startThick: line.thick, thick: line.thick, flip: null };
      extend(line, price);
    }
  }
  if (line) finish();
  return lines;
}

// ----- Point & Figure -----

/** Box size for Point & Figure: half of the Renko/Kagi ATR size, so the classic 3-box reversal is about 1.5 ATR. */
export function pointFigureBoxSize(candles) {
  const base = renkoBoxSize(candles);
  return base ? niceBoxSize(base / 2) : null;
}

/**
 * Point & Figure columns from daily/bar highs and lows (high-low method). X columns rise, O columns fall; a
 * reversal needs `reversal` boxes against the column and starts one box beside the old extreme. A bar that both
 * extends the column and would reverse it counts as an extension. Levels are integer multiples of the box:
 * an X at level k means price reached k * box, an O means price fell to k * box.
 * Column: { index, time, direction, bottom, top, boxes, open, close, high, low }. Returns { boxSize, bricks }.
 */
export function pointFigureColumns(candles, boxSize = pointFigureBoxSize(candles), reversal = POINT_FIGURE_REVERSAL, maxColumns = MAX_POINT_FIGURE_COLUMNS) {
  if (!candles?.length || !isNum(boxSize) || boxSize <= 0) return { boxSize: null, bricks: [] };
  return fitToLimit((size) => buildPointFigure(candles, size, reversal), boxSize, maxColumns);
}

function buildPointFigure(candles, box, reversal) {
  const reach = (price) => Math.floor(price / box + EPS); // highest grid level touched going up
  const drop = (price) => Math.ceil(price / box - EPS); // lowest grid level touched going down
  const columns = [];
  let column = null;
  const anchor = reach(candles[0].close); // the first column starts from the box the first close sits in
  for (const candle of candles) {
    const high = reach(candle.high);
    const low = drop(candle.low);
    if (!column) {
      const goesUp = high >= anchor + 1;
      const goesDown = low <= anchor - 1;
      if (goesUp && (!goesDown || candle.close >= candle.open)) column = { direction: 1, bottom: anchor, top: high, time: candle.time };
      else if (goesDown) column = { direction: -1, top: anchor, bottom: low, time: candle.time };
      continue;
    }
    if (column.direction === 1) {
      if (high > column.top) column.top = high;
      else if (low <= column.top - reversal) {
        columns.push(column);
        column = { direction: -1, top: column.top - 1, bottom: low, time: candle.time };
      }
    } else if (low < column.bottom) {
      column.bottom = low;
    } else if (high >= column.bottom + reversal) {
      columns.push(column);
      column = { direction: 1, bottom: column.bottom + 1, top: high, time: candle.time };
    }
  }
  if (column) columns.push(column);
  return columns.map((item, index) => {
    const low = round8(item.bottom * box);
    const high = round8(item.top * box);
    return {
      index, time: item.time, direction: item.direction, bottom: item.bottom, top: item.top, boxes: item.top - item.bottom + 1,
      open: item.direction === 1 ? low : high, close: item.direction === 1 ? high : low, high, low,
    };
  });
}

/** Grid levels (bottom to top) that a Point & Figure column fills. */
export const pointFigureLevels = (column) => Array.from({ length: column.top - column.bottom + 1 }, (_, offset) => column.bottom + offset);

// ----- Line Break -----

/**
 * Line Break (three-line break by default) from closing prices. A line is added only when the close goes past the
 * last line's close in the same direction. Reversing needs a close beyond the extreme of the last `breakCount`
 * lines. Every new line opens where the previous line closed. Returns { boxSize: null, bricks }.
 */
export function lineBreakLines(candles, breakCount = LINE_BREAK_COUNT, maxLines = MAX_LINE_BREAK_LINES) {
  if (!candles?.length) return { boxSize: null, bricks: [] };
  let lines = buildLineBreak(candles, breakCount);
  if (lines.length > maxLines) lines = lines.slice(-maxLines);
  return { boxSize: null, bricks: lines.map((line, index) => ({ ...line, index })) };
}

function buildLineBreak(candles, breakCount) {
  const lines = [];
  const make = (time, open, close) => ({
    index: lines.length, time, open, close, high: Math.max(open, close), low: Math.min(open, close), direction: close > open ? 1 : -1,
  });
  const reference = candles[0].close;
  for (const { close, time } of candles.slice(1)) {
    if (!lines.length) {
      if (close !== reference) lines.push(make(time, reference, close));
      continue;
    }
    const last = lines.at(-1);
    const recent = lines.slice(-breakCount);
    const recentHigh = Math.max(...recent.map((line) => line.high));
    const recentLow = Math.min(...recent.map((line) => line.low));
    if (last.direction === 1 ? close > last.close : close < last.close) lines.push(make(time, last.close, close));
    else if (last.direction === 1 ? close < recentLow : close > recentHigh) lines.push(make(time, last.close, close));
  }
  return lines;
}

// ----- Slot models, legends and notes -----

const SLOT_TITLES = { kagi: "Kagi", pointfigure: "Point & Figure", linebreak: "Line Break", range: "Range" };

/** The slot model for a Kagi / Point & Figure / Line Break / Range chart, or null for any other chart type. */
export function buildSlotModel(type, candles) {
  if (!isSlotChartType(type) || !candles?.length) return null;
  const title = SLOT_TITLES[type];
  if (type === "kagi") return { proType: type, title, ...kagiLines(candles) };
  if (type === "range") return { proType: type, title, ...rangeBars(candles) };
  if (type === "linebreak") return { proType: type, title, breakCount: LINE_BREAK_COUNT, ...lineBreakLines(candles) };
  return { proType: type, title, reversalBoxes: POINT_FIGURE_REVERSAL, ...pointFigureColumns(candles) };
}

const tone = (up) => (up ? "up" : "down");
const ohlcItems = (brick, currency) => [
  { label: "O", value: formatPrice(brick.open, currency) }, { label: "H", value: formatPrice(brick.high, currency) },
  { label: "L", value: formatPrice(brick.low, currency) }, { label: "C", value: formatPrice(brick.close, currency) },
];

/** Hover legend for a slot chart: the brick under the cursor (or the latest one) with the settings used to build it. */
export function proSlotLegend(model, hoveredBrick, candles, currency) {
  const brick = hoveredBrick || model.bricks.at(-1);
  if (!brick) {
    return candles.length ? { title: `${model.title}: not enough price movement to draw anything`, ohlc: [], volume: null, change: null, studies: [] } : null;
  }
  const when = formatChartTime(brick.time);
  const size = formatNumber(model.boxSize, currency);
  const up = brick.direction === 1;
  const base = { volume: null, studies: [] };
  if (model.proType === "kagi") {
    return {
      ...base, title: `Kagi reversal ${size} · ${when}`,
      ohlc: [{ label: "From", value: formatPrice(brick.start, currency) }, { label: "To", value: formatPrice(brick.end, currency) }, { label: "H", value: formatPrice(brick.high, currency) }, { label: "L", value: formatPrice(brick.low, currency) }],
      change: { text: `${up ? "Up" : "Down"} line · ${brick.endThick ? "thick (yang)" : "thin (yin)"}`, tone: tone(brick.endThick) },
    };
  }
  if (model.proType === "pointfigure") {
    return {
      ...base, title: `Point & Figure box ${size} · ${model.reversalBoxes}-box reversal · ${when}`,
      ohlc: [{ label: up ? "X from" : "O from", value: formatPrice(brick.open, currency) }, { label: "to", value: formatPrice(brick.close, currency) }, { label: "Boxes", value: String(brick.boxes) }],
      change: { text: up ? "Rising X column" : "Falling O column", tone: tone(up) },
    };
  }
  if (model.proType === "linebreak") {
    return { ...base, title: `Line Break (${model.breakCount}-line) · ${when}`, ohlc: ohlcItems(brick, currency), change: { text: up ? "Up line" : "Down line", tone: tone(up) } };
  }
  return { ...base, title: `Range ${size} · ${when}`, ohlc: ohlcItems(brick, currency), change: { text: up ? "Up bar" : "Down bar", tone: tone(up) } };
}

const TITLE_PREFIX = { ohlc: "OHLC", hollow: "Hollow", highlow: "High-Low", volumecandles: "Volume candles", volumeprofile: "Volume Profile" };

/** Adds the chart type to the standard legend; Volume Profile also shows POC / value area and the session volume. */
export function proLegend(chartType, legend, { candle, profile, currency }) {
  const next = { ...legend, title: `${TITLE_PREFIX[chartType]} ${legend.title}` };
  if (chartType !== "volumeprofile") return next;
  const studies = [];
  if (profile) {
    studies.push({
      key: "volumeprofile", label: "Profile",
      text: `POC ${formatNumber(profile.poc, currency)} · VAH ${formatNumber(profile.vah, currency)} · VAL ${formatNumber(profile.val, currency)}`,
    });
    const session = candle ? profile.sessions.get(sessionKey(candle.time)) : undefined;
    if (session !== undefined) studies.push({ key: "volumeprofile", label: "Session volume", text: `${formatVolume(session, currency)} (${sessionKey(candle.time)})` });
  } else {
    studies.push({ key: "volumeprofile", label: "Profile", text: "no volume data for this symbol" });
  }
  return { ...next, studies: [...studies, ...legend.studies] };
}

const SLOT_NOTES = {
  kagi: "Kagi draws price-only lines from closing prices (reversal = ATR 14 of the bars on screen). Thick lines mean price broke above the last shoulder, thin lines below the last waist. Volume, indicators and the forecast line are not drawn in this view.",
  pointfigure: "Point & Figure plots X (rising) and O (falling) columns from bar highs and lows: box = half of ATR 14 of the bars on screen, 3-box reversal. Time is not scaled on the x-axis. Volume, indicators and the forecast line are not drawn in this view.",
  linebreak: "Three Line Break adds a line only when the close goes past the last line; a reversal needs a close beyond the last three lines. Time is not scaled on the x-axis. Volume, indicators and the forecast line are not drawn in this view.",
  range: "Range bars have a fixed high-to-low size (ATR 14 of the bars on screen) and ignore time. They are built from each bar's open, high, low and close, so the order of moves inside a bar is approximated. Volume, indicators and the forecast line are not drawn in this view.",
};
const BAR_NOTES = {
  volumecandles: "Volume Candles: each candle's width follows its volume, relative to the 95th percentile of the bars on screen. Symbols without volume data, such as many indices, show uniform widths.",
  volumeprofile: "Volume Profile spreads each bar's volume evenly across its high-low range (OHLCV bars, not tick data) for the bars on screen. POC is the busiest price, VA the 70% value area. Footprint charts need tick-level bid/ask volume, which Yahoo Finance does not provide, so they are not drawn.",
};

/** Notes and behaviour for a chart type: null for the original chart types. `slotted` = the view skips volume, indicators and forecast. */
export function proChartInfo(chartType) {
  if (isSlotChartType(chartType)) return { slotted: true, notes: [{ key: chartType, level: "info", text: SLOT_NOTES[chartType] }] };
  if (!isProChartType(chartType)) return null;
  return { slotted: false, notes: BAR_NOTES[chartType] ? [{ key: chartType, level: "info", text: BAR_NOTES[chartType] }] : [] };
}
