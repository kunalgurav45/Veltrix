import assert from "node:assert/strict";
import test from "node:test";
import { BarSeries, CandlestickSeries } from "lightweight-charts";
import { renkoTime } from "../src/chart/advancedCharts.js";
import {
  drawKagiLines, drawPointFigureColumn, drawPriceLine, drawProfileRow, drawVolumeCandle,
} from "../src/procharts/proChartDraw.js";
import {
  PRO_CHART_GROUPS, PRO_CHART_LABELS, PRO_CHART_TYPES, SLOT_CHART_TYPES, buildSlotModel, highLowData, hollowCandleData, isProChartType,
  isSlotChartType, kagiLines, lineBreakLines, pointFigureColumns, pointFigureLevels, proChartInfo, proLegend, proSlotLegend, rangeBars,
  sessionKey, sessionVolumes, slotIndex, slotTime, volumeCandleData, volumeProfile, volumeWidthRatios,
} from "../src/procharts/proChartLogic.js";
import { addProMainSeries, addProSlotSeries } from "../src/procharts/proChartRenderers.js";

const bar = (time, open, high, low, close, volume = 10) => ({ time, open, high, low, close, volume });
const flat = (prices) => prices.map((price, i) => bar(`d${i}`, price, price, price, price));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !== ${b}`);
const THEME = {
  up: "#089981", down: "#f23645", line: "#d4af37", upVolume: "rgba(8,153,129,0.45)", downVolume: "rgba(242,54,69,0.45)",
};

function recorder() {
  const log = [];
  const ctx = new Proxy({}, {
    get: (_, name) => (...args) => { log.push([name, ...args]); },
    set: (_, name, value) => { log.push([`set:${name}`, value]); return true; },
  });
  const target = { useBitmapCoordinateSpace: (fn) => fn({ context: ctx, bitmapSize: { width: 1000, height: 500 }, horizontalPixelRatio: 1, verticalPixelRatio: 1 }) };
  return { ctx, log, target };
}
const calls = (log, name) => log.filter(([entry]) => entry === name);

test("chart type catalogue: groups, labels, guards", () => {
  assert.deepEqual(PRO_CHART_TYPES, ["ohlc", "hollow", "highlow", "volumecandles", "volumeprofile", "kagi", "pointfigure", "linebreak", "range"]);
  assert.equal(new Set(PRO_CHART_TYPES).size, PRO_CHART_TYPES.length);
  assert.deepEqual(SLOT_CHART_TYPES, ["kagi", "pointfigure", "linebreak", "range"]);
  assert.equal(PRO_CHART_GROUPS.length, 3);
  assert.equal(PRO_CHART_LABELS.pointfigure, "Point & Figure");
  for (const [, label, hint] of PRO_CHART_GROUPS.flatMap((group) => group.types)) assert.ok(label.length <= 16 && hint.length <= 18, `${label} / ${hint} too long for the menu`);
  for (const original of ["candles", "line", "area", "heikinashi", "renko", "baseline"]) {
    assert.equal(isProChartType(original), false, `${original} must stay outside the pro module`);
    assert.equal(proChartInfo(original), null);
  }
  assert.equal(isProChartType("kagi"), true);
  assert.equal(isSlotChartType("kagi"), true);
  assert.equal(isSlotChartType("ohlc"), false);
  assert.equal(slotIndex(slotTime(7)), 7);
  assert.equal(slotTime(3), renkoTime(3));
});

test("hollow candles: outline by close vs previous close, hollow when close is above open", () => {
  const candles = [bar("a", 10, 12, 9, 11), bar("b", 11, 12, 8, 9), bar("c", 9, 10, 8, 9.5)];
  const [first, second, third] = hollowCandleData(candles, { up: "U", down: "D", clear: "C" });
  assert.deepEqual([first.color, first.borderColor, first.wickColor], ["C", "U", "U"]); // close > open, close >= its own open
  assert.deepEqual([second.color, second.borderColor], ["D", "D"]); // filled red: closed below open and below previous close
  assert.deepEqual([third.color, third.borderColor], ["C", "U"]); // closed above open and above previous close
  const mixed = hollowCandleData([bar("a", 10, 12, 9, 11), bar("b", 11, 11.5, 10.5, 10.8)], { up: "U", down: "D", clear: "C" })[1];
  assert.deepEqual([mixed.color, mixed.borderColor], ["D", "D"]);
  const hollowDown = hollowCandleData([bar("a", 10, 12, 9, 10), bar("b", 9.5, 11, 9, 10.5)], { up: "U", down: "D", clear: "C" })[1];
  assert.deepEqual([hollowDown.color, hollowDown.borderColor], ["C", "U"]); // opened below the previous close, closed higher: hollow green
  assert.equal(hollowCandleData([], { up: "U", down: "D" }).length, 0);
});

test("high-low columns run low to high and keep time", () => {
  const [first, second] = highLowData([bar("a", 10, 12, 9, 11), bar("b", 11, 11.5, 8, 8.5)], { up: "U", down: "D" });
  assert.deepEqual([first.open, first.close, first.high, first.low, first.time, first.color], [9, 12, 12, 9, "a", "U"]);
  assert.deepEqual([second.open, second.close, second.color], [8, 11.5, "D"]);
});

test("volume candle widths stay within bounds and follow volume", () => {
  const volumes = [...Array.from({ length: 39 }, (_, i) => (i + 1) * 1000), 5_000_000]; // one huge spike
  const candles = volumes.map((volume, i) => bar(`d${i}`, 10, 11, 9, 10, volume));
  const ratios = volumeWidthRatios(candles);
  assert.equal(ratios.length, candles.length);
  for (const ratio of ratios) assert.ok(ratio >= 0.18 && ratio <= 1);
  assert.equal(ratios[39], 1); // the spike is capped at a full slot
  assert.equal(ratios[0], 0.18); // tiny volumes keep a visible minimum width
  assert.ok(ratios[30] > ratios[10] && ratios[10] > ratios[0]); // the spike does not flatten everything else
  assert.ok(ratios[8] > 0.18 && ratios[8] < ratios[9]);
  const noVolume = volumeWidthRatios([bar("a", 1, 2, 0, 1, 0), bar("b", 1, 2, 0, 1, null)]);
  assert.deepEqual(noVolume, [0.7, 0.7]);
  assert.equal(volumeCandleData(candles)[3].ratio, ratios[3]);
  assert.equal(volumeCandleData(candles)[3].time, "d3");
  assert.deepEqual(volumeWidthRatios([]), []);
});

test("session keys and volumes (daily dates and intraday timestamps)", () => {
  assert.equal(sessionKey("2026-10-30"), "2026-10-30");
  const t = (h, m, d = 30) => Date.UTC(2026, 9, d, h, m) / 1000;
  assert.equal(sessionKey(t(9, 15)), "2026-10-30");
  assert.equal(sessionKey(undefined), "");
  const totals = sessionVolumes([bar(t(9, 15), 1, 1, 1, 1, 100), bar(t(9, 30), 1, 1, 1, 1, 50), bar(t(9, 15, 31), 1, 1, 1, 1, 70), bar(t(9, 45), 1, 1, 1, 1, 0)]);
  assert.equal(totals.get("2026-10-30"), 150);
  assert.equal(totals.get("2026-10-31"), 70);
  assert.equal(totals.size, 2);
});

test("volume profile: volume is conserved, POC and value area are right", () => {
  const candles = [bar("a", 10, 12, 10, 12, 100), bar("b", 11, 11, 10, 10, 40)];
  const profile = volumeProfile(candles, 2);
  assert.equal(profile.rows.length, 2);
  near(profile.rows[0].volume, 90); near(profile.rows[1].volume, 50);
  near(profile.rows[0].up, 50); near(profile.rows[0].down, 40); near(profile.rows[1].up, 50);
  near(profile.total, 140);
  assert.equal(profile.pocIndex, 0);
  near(profile.poc, 10.5);
  assert.deepEqual(profile.valueArea, [0, 1]);
  near(profile.vah, 12); near(profile.val, 10);
  assert.equal(profile.sessions.get("a"), 100); // string times use themselves as the session key
});

test("volume profile: conservation over many bars, 70% value area, single-price bars", () => {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const mid = 100 + Math.sin(i / 5) * 8;
    return bar(`d${i}`, mid - 0.5, mid + 1 + (i % 4), mid - 1 - (i % 3), mid + 0.4, 1000 + i * 37);
  });
  candles.push(bar("flat", 100, 100, 100, 100, 5000)); // traded at a single price
  const profile = volumeProfile(candles);
  assert.equal(profile.rows.length, 40);
  near(profile.total, candles.reduce((sum, c) => sum + c.volume, 0));
  const [lo, hi] = profile.valueArea;
  const covered = profile.rows.slice(lo, hi + 1).reduce((sum, row) => sum + row.volume, 0);
  assert.ok(covered >= profile.total * 0.7 - 1e-6);
  assert.equal(profile.rows[profile.pocIndex].volume, profile.maxVolume);
  assert.ok(profile.rows.every((row) => row.volume <= profile.maxVolume));
  assert.ok(profile.val <= profile.poc && profile.poc <= profile.vah);
});

test("volume profile returns null without a price range or volume", () => {
  assert.equal(volumeProfile([]), null);
  assert.equal(volumeProfile(undefined), null);
  assert.equal(volumeProfile([bar("a", 5, 5, 5, 5, 10), bar("b", 5, 5, 5, 5, 10)]), null);
  assert.equal(volumeProfile([bar("a", 5, 6, 4, 5, 0), bar("b", 5, 6, 4, 5, null)]), null);
});

test("range bars: fixed size, connected, built from the bar price path", () => {
  const candles = [bar("a", 10, 10, 10, 10), bar("b", 10, 15, 10, 15), bar("c", 15, 15, 11, 11)];
  const { boxSize, bricks } = rangeBars(candles, 2);
  assert.equal(boxSize, 2);
  assert.deepEqual(bricks.map((b) => b.close), [12, 14, 13, 11]);
  assert.deepEqual(bricks.map((b) => b.open), [10, 12, 14, 13]);
  assert.deepEqual(bricks.map((b) => b.direction), [1, 1, -1, -1]);
  assert.deepEqual(bricks.map((b) => b.index), [0, 1, 2, 3]);
  for (const brick of bricks) { assert.ok(brick.high - brick.low <= 2 + 1e-9); near(brick.high - brick.low, 2); }
  bricks.slice(1).forEach((brick, i) => near(brick.open, bricks[i].close));
});

test("range bars: nothing without movement, limits bar count, handles bad input", () => {
  assert.deepEqual(rangeBars(flat([5, 5, 5]), 1).bricks, []);
  assert.deepEqual(rangeBars([], 1), { boxSize: null, bricks: [] });
  assert.deepEqual(rangeBars(flat([1, 2]), 0), { boxSize: null, bricks: [] });
  const wave = Array.from({ length: 400 }, (_, i) => 100 + (i % 2 ? 5 : -5));
  const limited = rangeBars(flat(wave), 1, 50);
  assert.ok(limited.bricks.length <= 50);
  assert.ok(limited.boxSize > 1);
  assert.deepEqual(limited.bricks.map((b) => b.index), limited.bricks.map((_, i) => i));
});

test("Kagi: thick/thin lines, reversals and the flip price inside a line", () => {
  const { boxSize, bricks } = kagiLines(flat([10, 13, 15, 14, 12, 16, 9, 11, 17]), 2);
  assert.equal(boxSize, 2);
  assert.deepEqual(bricks.map((l) => [l.start, l.end]), [[10, 15], [15, 12], [12, 16], [16, 9], [9, 17]]);
  assert.deepEqual(bricks.map((l) => l.direction), [1, -1, 1, -1, 1]);
  assert.deepEqual(bricks.map((l) => l.flip), [null, null, null, 12, 16]);
  assert.deepEqual([bricks[3].startThick, bricks[3].endThick], [true, false]); // fell below the previous waist: turns thin
  assert.deepEqual([bricks[4].startThick, bricks[4].endThick], [false, true]); // rose above the previous shoulder: turns thick
  bricks.slice(1).forEach((line, i) => assert.equal(line.start, bricks[i].end));
  assert.ok(bricks.every((l) => l.high === Math.max(l.start, l.end) && l.low === Math.min(l.start, l.end)));
});

test("Kagi: small moves do not draw, first direction decides the first line", () => {
  assert.deepEqual(kagiLines(flat([10, 10.5, 9.8, 10.4]), 2).bricks, []);
  const down = kagiLines(flat([10, 7]), 2).bricks;
  assert.equal(down.length, 1);
  assert.deepEqual([down[0].direction, down[0].startThick, down[0].endThick], [-1, false, false]);
  assert.deepEqual(kagiLines([], 2), { boxSize: null, bricks: [] });
  const zigzag = flat(Array.from({ length: 300 }, (_, i) => (i % 2 ? 110 : 90)));
  const limited = kagiLines(zigzag, 5, 40);
  assert.ok(limited.bricks.length <= 40 && limited.boxSize > 5);
});

test("Point & Figure: X and O columns with a 3-box reversal", () => {
  const { boxSize, bricks } = pointFigureColumns(flat([10, 11, 12, 13, 11, 10, 9, 12]), 1, 3);
  assert.equal(boxSize, 1);
  assert.deepEqual(bricks.map((c) => [c.direction, c.bottom, c.top, c.boxes]), [[1, 10, 13, 4], [-1, 9, 12, 4], [1, 10, 12, 3]]);
  assert.deepEqual([bricks[0].open, bricks[0].close, bricks[1].open, bricks[1].close], [10, 13, 12, 9]);
  assert.deepEqual(pointFigureLevels(bricks[2]), [10, 11, 12]);
  assert.deepEqual(bricks.map((c) => c.index), [0, 1, 2]);
});

test("Point & Figure: highs and lows count, a reversal needs the full number of boxes", () => {
  const candles = [bar("a", 10, 10, 10, 10), bar("b", 10, 14.4, 10, 14), bar("c", 14, 14.2, 11.5, 12)]; // low reaches 12 (2 boxes): no reversal yet
  let columns = pointFigureColumns(candles, 1, 3).bricks;
  assert.deepEqual(columns.map((c) => [c.direction, c.bottom, c.top]), [[1, 10, 14]]);
  columns = pointFigureColumns([...candles, bar("d", 12, 12, 10.9, 11)], 1, 3).bricks; // low reaches 11 = top - 3
  assert.deepEqual(columns.map((c) => [c.direction, c.bottom, c.top]), [[1, 10, 14], [-1, 11, 13]]);
});

test("Point & Figure: first column can be an O column, empty and tiny data are safe", () => {
  const first = pointFigureColumns(flat([10.2, 8.6]), 1, 3).bricks;
  assert.deepEqual(first.map((c) => [c.direction, c.top, c.bottom]), [[-1, 10, 9]]);
  assert.deepEqual(pointFigureColumns(flat([10, 10.4]), 1).bricks, []);
  assert.deepEqual(pointFigureColumns([], 1), { boxSize: null, bricks: [] });
  const swings = flat(Array.from({ length: 800 }, (_, i) => (i % 2 ? 140 : 100)));
  const limited = pointFigureColumns(swings, 1, 3, 60);
  assert.ok(limited.bricks.length <= 60 && limited.boxSize > 1);
});

test("Line Break: continuation, three-line reversal and connected lines", () => {
  const { bricks } = lineBreakLines(flat([10, 11, 12, 11.5, 13, 9, 10, 14]));
  assert.deepEqual(bricks.map((l) => l.open), [10, 11, 12, 13, 9]);
  assert.deepEqual(bricks.map((l) => l.close), [11, 12, 13, 9, 14]);
  assert.deepEqual(bricks.map((l) => l.direction), [1, 1, 1, -1, 1]);
  assert.deepEqual(bricks[3].high, 13); assert.deepEqual(bricks[3].low, 9);
  assert.deepEqual(lineBreakLines(flat([5, 5, 5])).bricks, []);
  assert.deepEqual(lineBreakLines([]), { boxSize: null, bricks: [] });
  assert.equal(lineBreakLines(flat(Array.from({ length: 50 }, (_, i) => i + 1)), 3, 10).bricks.length, 10);
});

test("slot models: shape, titles and unsupported types", () => {
  const candles = Array.from({ length: 80 }, (_, i) => {
    const mid = 100 + Math.sin(i / 4) * 12 + i * 0.1;
    return bar(`d${i}`, mid - 1, mid + 2, mid - 2, mid + 1);
  });
  for (const type of SLOT_CHART_TYPES) {
    const model = buildSlotModel(type, candles);
    assert.equal(model.proType, type);
    assert.ok(model.bricks.length > 0, `${type} produced nothing`);
    for (const brick of model.bricks) {
      for (const key of ["index", "time", "open", "high", "low", "close", "direction"]) assert.ok(key in brick, `${type} brick lacks ${key}`);
      assert.ok(brick.high >= brick.low);
    }
    assert.deepEqual(model.bricks.map((b) => b.index), model.bricks.map((_, i) => i));
  }
  assert.equal(buildSlotModel("pointfigure", candles).reversalBoxes, 3);
  assert.equal(buildSlotModel("linebreak", candles).breakCount, 3);
  assert.equal(buildSlotModel("candles", candles), null);
  assert.equal(buildSlotModel("kagi", []), null);
});

test("slot legends describe the brick under the cursor or the latest one", () => {
  const candles = Array.from({ length: 80 }, (_, i) => bar(`2026-01-${String((i % 28) + 1).padStart(2, "0")}`, 100 + i, 103 + i, 99 + i, 102 + i));
  const kagi = buildSlotModel("kagi", candles);
  const last = proSlotLegend(kagi, null, candles, "USD");
  assert.match(last.title, /^Kagi reversal/);
  assert.equal(last.ohlc[0].label, "From");
  assert.match(last.change.text, /^Up line/);
  assert.match(proSlotLegend(kagi, kagi.bricks[0], candles, "USD").title, /^Kagi reversal .* · 0?\d{1,2} \w{3} 2026$/); // hovered brick, not the latest
  const pf = proSlotLegend(buildSlotModel("pointfigure", candles), null, candles, "USD");
  assert.match(pf.title, /3-box reversal/);
  assert.equal(pf.change.text, "Rising X column");
  assert.match(proSlotLegend(buildSlotModel("linebreak", candles), null, candles, "USD").title, /^Line Break \(3-line\)/);
  assert.match(proSlotLegend(buildSlotModel("range", candles), null, candles, "USD").title, /^Range /);
  const empty = proSlotLegend(buildSlotModel("kagi", flat([5, 5, 5])), null, flat([5, 5, 5]), "USD");
  assert.match(empty.title, /not enough price movement/);
  assert.equal(proSlotLegend({ ...kagi, bricks: [] }, null, [], "USD"), null);
});

test("legends: chart type prefix, volume profile POC and session volume", () => {
  const candles = [bar("2026-10-30", 10, 12, 10, 12, 100), bar("2026-10-31", 11, 11, 10, 10, 40)];
  const base = { title: "30 Oct 2026", ohlc: [], volume: "100", change: null, studies: [{ key: "sma20", label: "SMA 20", text: "1" }] };
  assert.equal(proLegend("ohlc", base, { candle: candles[0], profile: null, currency: "USD" }).title, "OHLC 30 Oct 2026");
  assert.equal(proLegend("hollow", base, { candle: candles[0], profile: null, currency: "USD" }).title, "Hollow 30 Oct 2026");
  const profile = volumeProfile(candles, 2);
  const legend = proLegend("volumeprofile", base, { candle: candles[0], profile, currency: "USD" });
  assert.equal(legend.title, "Volume Profile 30 Oct 2026");
  assert.deepEqual(legend.studies.map((s) => s.label), ["Profile", "Session volume", "SMA 20"]);
  assert.match(legend.studies[0].text, /POC 10\.50 · VAH 12\.00 · VAL 10\.00/);
  assert.match(legend.studies[1].text, /^100 \(2026-10-30\)/);
  assert.match(proLegend("volumeprofile", base, { candle: candles[0], profile: null, currency: "USD" }).studies[0].text, /no volume data/);
  assert.equal(base.studies.length, 1); // input is not mutated
});

test("notes: slot charts replace indicator notes, bar charts only add", () => {
  for (const type of SLOT_CHART_TYPES) {
    const info = proChartInfo(type);
    assert.equal(info.slotted, true);
    assert.equal(info.notes.length, 1);
    assert.equal(info.notes[0].level, "info");
  }
  assert.deepEqual(proChartInfo("ohlc"), { slotted: false, notes: [] });
  assert.match(proChartInfo("volumeprofile").notes[0].text, /Footprint/);
  assert.equal(proChartInfo("volumecandles").slotted, false);
});

test("drawing: volume candle, Kagi lines, P&F glyphs, profile rows", () => {
  let { ctx, log } = recorder();
  drawVolumeCandle(ctx, { x: 50, yOpen: 40, yClose: 20, yHigh: 10, yLow: 60, halfWidth: 6, color: "red", wick: 1 });
  assert.deepEqual(calls(log, "fillRect")[0].slice(1), [44, 20, 12, 20]);
  assert.deepEqual([calls(log, "moveTo")[0].slice(1), calls(log, "lineTo")[0].slice(1)], [[50, 10], [50, 60]]);
  ({ ctx, log } = recorder());
  drawVolumeCandle(ctx, { x: 5, yOpen: 30, yClose: 30, yHigh: 20, yLow: 40, halfWidth: 2, color: "red", wick: 1 });
  assert.equal(calls(log, "fillRect")[0][4], 1); // a doji still has a visible body

  ({ ctx, log } = recorder());
  const style = { thickColor: "G", thinColor: "R", thickWidth: 3, thinWidth: 1 };
  drawKagiLines(ctx, [
    { x: 10, prevX: null, yStart: 100, yEnd: 50, yFlip: null, startThick: true, endThick: true },
    { x: 20, prevX: 10, yStart: 50, yEnd: 120, yFlip: 80, startThick: true, endThick: false },
  ], style);
  assert.equal(calls(log, "stroke").length, 1 + 1 + 2); // line 1 vertical; line 2 connector and two pieces
  const widths = calls(log, "set:lineWidth").map(([, value]) => value);
  assert.deepEqual(widths, [3, 3, 3, 1]);
  assert.deepEqual(calls(log, "set:strokeStyle").map(([, value]) => value), ["G", "G", "G", "R"]);

  ({ ctx, log } = recorder());
  drawPointFigureColumn(ctx, { x: 30, centers: [10, 20, 30], halfWidth: 4, halfHeight: 5, direction: 1, color: "G", lineWidth: 1 });
  assert.equal(calls(log, "lineTo").length, 6); // two diagonals per X
  assert.equal(calls(log, "ellipse").length, 0);
  ({ ctx, log } = recorder());
  drawPointFigureColumn(ctx, { x: 30, centers: [10, 20], halfWidth: 4, halfHeight: 5, direction: -1, color: "R", lineWidth: 1 });
  assert.equal(calls(log, "ellipse").length, 2);

  ({ ctx, log } = recorder());
  drawProfileRow(ctx, { right: 1000, top: 10, height: 8, width: 200, upShare: 0.25, upColor: "U", downColor: "D", inValueArea: false, isPoc: true, pocColor: "P", lineWidth: 1 });
  assert.deepEqual(calls(log, "fillRect").map((c) => c.slice(1)), [[950, 10, 50, 8], [800, 10, 150, 8]]);
  assert.equal(calls(log, "strokeRect").length, 1);
  assert.deepEqual(calls(log, "set:globalAlpha").map(([, value]) => value), [0.55]);
  ({ ctx, log } = recorder());
  drawProfileRow(ctx, { right: 1000, top: 10, height: 8, width: 0, upShare: 0.5, upColor: "U", downColor: "D", inValueArea: true, isPoc: false, pocColor: "P", lineWidth: 1 });
  assert.equal(log.length, 0);

  ({ ctx, log } = recorder());
  drawPriceLine(ctx, { y: 77, width: 500, color: "P", lineWidth: 1, dash: [4, 4] });
  assert.deepEqual(calls(log, "setLineDash")[0].slice(1), [[4, 4]]);
  assert.equal(calls(log, "save").length, calls(log, "restore").length);
});

function fakeChart() {
  const made = [];
  const series = (kind, type, view, options) => ({
    kind, type, view, options, data: null, primitives: [],
    setData(data) { this.data = data; },
    attachPrimitive(primitive) { this.primitives.push(primitive); },
  });
  return {
    made,
    addSeries(type, options) { const item = series("builtin", type, null, options); made.push(item); return item; },
    addCustomSeries(view, options) { const item = series("custom", null, view, options); made.push(item); return item; },
  };
}

test("renderers: built-in series for OHLC, hollow, high-low, range and line break", () => {
  const candles = [bar("a", 10, 12, 9, 11), bar("b", 11, 13, 10, 12), bar("c", 12, 12.5, 8, 9)];
  let chart = fakeChart();
  let main = addProMainSeries(chart, "ohlc", { candles, theme: THEME, profile: null });
  assert.equal(main.type, BarSeries);
  assert.equal(main.options.openVisible, true);
  assert.equal(main.data.length, 3);
  assert.deepEqual(Object.keys(main.data[0]).sort(), ["close", "high", "low", "open", "time"]);

  chart = fakeChart();
  main = addProMainSeries(chart, "hollow", { candles, theme: THEME, profile: null });
  assert.equal(main.type, CandlestickSeries);
  assert.equal(main.options.borderVisible, true);
  assert.equal(main.data[0].color, "rgba(0,0,0,0)");

  chart = fakeChart();
  main = addProMainSeries(chart, "highlow", { candles, theme: THEME, profile: null });
  assert.equal(main.options.wickVisible, false);
  assert.deepEqual([main.data[2].open, main.data[2].close], [8, 12.5]);

  const model = buildSlotModel("range", Array.from({ length: 40 }, (_, i) => bar(`d${i}`, 100 + i, 102 + i, 99 + i, 101 + i)));
  chart = fakeChart();
  main = addProSlotSeries(chart, model, THEME);
  assert.equal(main.type, CandlestickSeries);
  assert.equal(main.options.wickVisible, true);
  assert.equal(main.data[0].time, slotTime(0));
  chart = fakeChart();
  main = addProSlotSeries(chart, { ...model, proType: "linebreak" }, THEME);
  assert.equal(main.options.wickVisible, false);
});

test("renderers: volume profile attaches a primitive only when there is a profile, and paints it", () => {
  const candles = [bar("a", 10, 12, 10, 12, 100), bar("b", 11, 11, 10, 10, 40)];
  let chart = fakeChart();
  let main = addProMainSeries(chart, "volumeprofile", { candles, theme: THEME, profile: null });
  assert.equal(main.primitives.length, 0);
  chart = fakeChart();
  main = addProMainSeries(chart, "volumeprofile", { candles, theme: THEME, profile: volumeProfile(candles, 2) });
  assert.equal(main.primitives.length, 1);
  const primitive = main.primitives[0];
  const { target, log } = recorder();
  primitive.attached({ series: { priceToCoordinate: (price) => 500 - price * 10 } });
  const [view] = primitive.paneViews();
  assert.equal(view.zOrder(), "bottom");
  view.renderer().draw(target);
  assert.equal(calls(log, "fillRect").length, 4); // two rows, an up and a down piece each
  assert.equal(calls(log, "strokeRect").length, 1); // point of control outline
  assert.equal(calls(log, "setLineDash").length, 1);
  const widest = calls(log, "fillRect").map((c) => c[3]);
  near(widest[0] + widest[1], 1000 * 0.24); // POC row is the widest bar: 24% of the pane
  primitive.detached();
  const quiet = recorder();
  view.renderer().draw(quiet.target);
  assert.equal(quiet.log.length, 0); // detached: nothing is drawn and nothing throws
});

const customOf = (made) => made.find((item) => item.kind === "custom");
const view = (item) => item.view;

test("renderers: volume candles custom series", () => {
  const candles = [bar("a", 10, 12, 9, 11, 100), bar("b", 11, 13, 10, 10.5, 1000)];
  const chart = fakeChart();
  addProMainSeries(chart, "volumecandles", { candles, theme: THEME, profile: null });
  const item = customOf(chart.made);
  assert.equal(item.data.length, 2);
  const v = view(item);
  assert.equal(v.isWhitespace({ time: "x" }), true);
  assert.equal(v.isWhitespace(item.data[0]), false);
  assert.deepEqual(v.priceValueBuilder(item.data[0]), [12, 9, 11]);
  assert.equal(v.defaultOptions().upColor, THEME.up);
  const options = v.defaultOptions();
  v.update({ bars: item.data.map((d, i) => ({ x: 20 + i * 10, time: i, originalData: d })), barSpacing: 10, visibleRange: { from: 0, to: 1 }, conflationFactor: 1 }, options);
  const { target, log } = recorder();
  v.renderer().draw(target, (price) => 200 - price * 5);
  const rects = calls(log, "fillRect");
  assert.equal(rects.length, 2);
  assert.ok(rects[1][3] > rects[0][3], "the higher-volume candle is wider");
  assert.deepEqual(calls(log, "set:fillStyle").map(([, value]) => value), [THEME.up, THEME.down]);
  const none = recorder();
  v.update({ bars: [], barSpacing: 10, visibleRange: null, conflationFactor: 1 }, options);
  v.renderer().draw(none.target, () => 0);
  assert.equal(none.log.length, 0);
  v.update({ bars: [{ x: 5, time: 0, originalData: item.data[0] }], barSpacing: 10, visibleRange: { from: 0, to: 0 }, conflationFactor: 1 }, options);
  const offScale = recorder();
  v.renderer().draw(offScale.target, () => null);
  assert.equal(offScale.log.length, 0); // off the price scale: skipped, no crash
});

test("renderers: Kagi and Point & Figure custom series", () => {
  const prices = [10, 13, 15, 14, 12, 16, 9, 11, 17];
  const candles = flat(prices);
  let chart = fakeChart();
  const kagi = buildSlotModel("kagi", candles);
  addProSlotSeries(chart, { ...kagi, boxSize: 2, bricks: kagiLines(candles, 2).bricks }, THEME);
  let item = customOf(chart.made);
  assert.equal(item.data.length, 5);
  assert.equal(item.data[0].time, slotTime(0));
  assert.equal(view(item).isWhitespace(item.data[0]), false);
  assert.deepEqual(view(item).priceValueBuilder(item.data[3]), [16, 9, 9]);
  let v = view(item);
  const options = v.defaultOptions();
  v.update({ bars: item.data.map((d, i) => ({ x: 10 + i * 12, time: i, originalData: d })), barSpacing: 12, visibleRange: { from: 0, to: 4 }, conflationFactor: 1 }, options);
  let rec = recorder();
  v.renderer().draw(rec.target, (price) => 300 - price * 10);
  assert.equal(calls(rec.log, "stroke").length, 4 + 5 + 2); // 4 connectors, 5 lines, 2 of them split in two? (lines 4 and 5)
  assert.ok(calls(rec.log, "set:strokeStyle").some(([, color]) => color === THEME.up));
  assert.ok(calls(rec.log, "set:strokeStyle").some(([, color]) => color === THEME.down));

  chart = fakeChart();
  const pf = { ...buildSlotModel("pointfigure", candles), boxSize: 1, bricks: pointFigureColumns(flat([10, 11, 12, 13, 11, 10, 9, 12]), 1, 3).bricks };
  addProSlotSeries(chart, pf, THEME);
  item = customOf(chart.made);
  assert.equal(item.data.length, 3);
  v = view(item);
  assert.deepEqual(v.priceValueBuilder(item.data[0]), [13.5, 9.5, 13]);
  assert.deepEqual(v.priceValueBuilder(item.data[1]), [12.5, 8.5, 9]);
  v.update({ bars: item.data.map((d, i) => ({ x: 10 + i * 20, time: i, originalData: d })), barSpacing: 20, visibleRange: { from: 0, to: 2 }, conflationFactor: 1 }, v.defaultOptions());
  rec = recorder();
  v.renderer().draw(rec.target, (price) => 300 - price * 10);
  assert.equal(calls(rec.log, "ellipse").length, 4); // one O column of four boxes
  assert.equal(calls(rec.log, "lineTo").length, (4 + 3) * 2); // X columns: 4 + 3 boxes, two diagonals each
});
