// Plugs the professional chart types into lightweight-charts. TradingChart.jsx calls two entry points:
//   addProMainSeries(chart, chartType, { candles, theme, profile })  -> OHLC, hollow, high-low, volume candles, volume profile
//   addProSlotSeries(chart, model, theme)                            -> Kagi, Point & Figure, Line Break, Range
// Both return the series that should act as the chart's main series (the one overlays and price lines attach to).

import { BarSeries, CandlestickSeries, customSeriesDefaultOptions } from "lightweight-charts";
import { renkoSeriesData } from "../chart/advancedCharts.js";
import { candleSeriesData } from "../chart/chartData.js";
import {
  drawKagiLines, drawPointFigureColumn, drawPriceLine, drawProfileRow, drawVolumeCandle,
} from "./proChartDraw.js";
import { highLowData, hollowCandleData, slotTime, volumeCandleData } from "./proChartLogic.js";

const PROFILE_WIDTH_SHARE = 0.24; // widest profile row, as a share of the pane width
const hasValue = (key) => (point) => point[key] !== undefined;

/**
 * Builds a custom-series view from four small pieces. `paint(scope, data, options, price)` draws every visible
 * item in bitmap pixels; `price` converts a price to a vertical media coordinate (or null when off the scale).
 */
function customView({ defaults, filledKey, priceValues, paint }) {
  let data = null;
  let options = defaults;
  const isFilled = hasValue(filledKey);
  const renderer = {
    draw(target, price) {
      if (!data || !data.visibleRange) return;
      target.useBitmapCoordinateSpace((scope) => paint(scope, data, options, price));
    },
  };
  return {
    renderer: () => renderer,
    update(next, nextOptions) { data = next; options = nextOptions; },
    priceValueBuilder: priceValues,
    isWhitespace: (point) => !isFilled(point),
    defaultOptions: () => ({ ...customSeriesDefaultOptions, ...defaults }),
  };
}

/** Indices of the bars worth drawing: the visible range plus one bar either side. */
function visibleIndices(data) {
  const { from, to } = data.visibleRange;
  const first = Math.max(0, Math.floor(from) - 1);
  const last = Math.min(data.bars.length - 1, Math.ceil(to) + 1);
  const indices = [];
  for (let index = first; index <= last; index += 1) indices.push(index);
  return indices;
}

const volumeCandleView = (theme) => customView({
  defaults: { upColor: theme.up, downColor: theme.down, priceLineVisible: false, lastValueVisible: false },
  filledKey: "close",
  priceValues: (row) => [row.high, row.low, row.close],
  paint({ context, horizontalPixelRatio: hr, verticalPixelRatio: vr }, data, options, price) {
    const slot = data.barSpacing * (data.conflationFactor || 1);
    for (const index of visibleIndices(data)) {
      const bar = data.bars[index];
      const row = bar.originalData;
      const [yOpen, yClose, yHigh, yLow] = [price(row.open), price(row.close), price(row.high), price(row.low)];
      if ([yOpen, yClose, yHigh, yLow].some((value) => value === null)) continue;
      drawVolumeCandle(context, {
        x: bar.x * hr, yOpen: yOpen * vr, yClose: yClose * vr, yHigh: yHigh * vr, yLow: yLow * vr,
        halfWidth: Math.max(1, (slot * 0.9 * row.ratio * hr) / 2), color: row.close >= row.open ? options.upColor : options.downColor,
        wick: Math.max(1, Math.round(hr)),
      });
    }
  },
});

const kagiView = (theme) => customView({
  defaults: { thickColor: theme.up, thinColor: theme.down, priceLineVisible: false, lastValueVisible: false },
  filledKey: "end",
  priceValues: (row) => [row.high, row.low, row.end],
  paint({ context, horizontalPixelRatio: hr, verticalPixelRatio: vr }, data, options, price) {
    const lines = [];
    for (const index of visibleIndices(data)) {
      const row = data.bars[index].originalData;
      const [yStart, yEnd] = [price(row.start), price(row.end)];
      const yFlip = row.flip === null ? null : price(row.flip);
      if (yStart === null || yEnd === null) continue;
      lines.push({
        x: data.bars[index].x * hr, prevX: index > 0 ? data.bars[index - 1].x * hr : null,
        yStart: yStart * vr, yEnd: yEnd * vr, yFlip: yFlip === null ? null : yFlip * vr, startThick: row.startThick, endThick: row.endThick,
      });
    }
    drawKagiLines(context, lines, {
      thickColor: options.thickColor, thinColor: options.thinColor, thickWidth: Math.max(2, Math.round(3 * hr)), thinWidth: Math.max(1, Math.round(1.2 * hr)),
    });
  },
});

const pointFigureView = (theme) => customView({
  defaults: { upColor: theme.up, downColor: theme.down, priceLineVisible: false, lastValueVisible: false },
  filledKey: "top",
  priceValues: (row) => [(row.top + 0.5) * row.boxSize, (row.bottom - 0.5) * row.boxSize, (row.direction === 1 ? row.top : row.bottom) * row.boxSize],
  paint({ context, horizontalPixelRatio: hr, verticalPixelRatio: vr }, data, options, price) {
    const slot = data.barSpacing * (data.conflationFactor || 1);
    for (const index of visibleIndices(data)) {
      const bar = data.bars[index];
      const row = bar.originalData;
      const unit = price((row.bottom + 1) * row.boxSize);
      const base = price(row.bottom * row.boxSize);
      if (unit === null || base === null) continue;
      const centers = [];
      for (let level = row.bottom; level <= row.top; level += 1) {
        const y = price(level * row.boxSize);
        if (y !== null) centers.push(y * vr);
      }
      drawPointFigureColumn(context, {
        x: bar.x * hr, centers, halfWidth: Math.max(1, slot * 0.4 * hr), halfHeight: Math.max(1, Math.abs(base - unit) * 0.4 * vr),
        direction: row.direction, color: row.direction === 1 ? options.upColor : options.downColor, lineWidth: Math.max(1, Math.round(1.4 * hr)),
      });
    }
  },
});

/** Volume-by-price histogram on the right edge of the pane, drawn behind the candles, with a dashed line at the POC. */
class VolumeProfilePrimitive {
  constructor({ profile, theme }) {
    this.profile = profile;
    this.theme = theme;
    this.series = null;
    this.view = {
      zOrder: () => "bottom",
      renderer: () => ({ draw: (target) => this.paint(target) }),
    };
  }

  attached({ series }) { this.series = series; }

  detached() { this.series = null; }

  paneViews() { return [this.view]; }

  paint(target) {
    const { series, profile, theme } = this;
    if (!series || !profile) return;
    target.useBitmapCoordinateSpace(({ context, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      const [valueLow, valueHigh] = profile.valueArea;
      const maxWidth = bitmapSize.width * PROFILE_WIDTH_SHARE;
      for (const row of profile.rows) {
        const [top, bottom] = [series.priceToCoordinate(row.high), series.priceToCoordinate(row.low)];
        if (top === null || bottom === null) continue;
        drawProfileRow(context, {
          right: bitmapSize.width, top: top * vr, height: Math.max((bottom - top) * vr - 1, 1), width: (maxWidth * row.volume) / profile.maxVolume,
          upShare: row.volume > 0 ? row.up / row.volume : 0.5, upColor: theme.upVolume, downColor: theme.downVolume,
          inValueArea: row.index >= valueLow && row.index <= valueHigh, isPoc: row.index === profile.pocIndex, pocColor: theme.line, lineWidth: Math.max(1, Math.round(hr)),
        });
      }
      const pocY = series.priceToCoordinate(profile.poc);
      if (pocY !== null) drawPriceLine(context, { y: pocY * vr, width: bitmapSize.width, color: theme.line, lineWidth: Math.max(1, Math.round(hr)), dash: [4 * hr, 4 * hr] });
    });
  }
}

const candleOptions = (theme) => ({
  upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
});

/** Main series for the chart types that keep one bar per candle (so volume, overlays and indicator panes still work). */
export function addProMainSeries(chart, chartType, { candles, theme, profile }) {
  if (chartType === "ohlc") {
    const series = chart.addSeries(BarSeries, { upColor: theme.up, downColor: theme.down, openVisible: true, thinBars: false });
    series.setData(candleSeriesData(candles));
    return series;
  }
  if (chartType === "hollow") {
    const series = chart.addSeries(CandlestickSeries, { ...candleOptions(theme), borderVisible: true });
    series.setData(hollowCandleData(candles, { up: theme.up, down: theme.down }));
    return series;
  }
  if (chartType === "highlow") {
    const series = chart.addSeries(CandlestickSeries, { ...candleOptions(theme), wickVisible: false, priceLineVisible: false, lastValueVisible: false });
    series.setData(highLowData(candles, { up: theme.up, down: theme.down }));
    return series;
  }
  if (chartType === "volumecandles") {
    const series = chart.addCustomSeries(volumeCandleView(theme));
    series.setData(volumeCandleData(candles));
    return series;
  }
  // volumeprofile: ordinary candles with the profile painted behind them (nothing extra when the symbol has no volume)
  const series = chart.addSeries(CandlestickSeries, candleOptions(theme));
  series.setData(candleSeriesData(candles));
  if (profile) series.attachPrimitive(new VolumeProfilePrimitive({ profile, theme }));
  return series;
}

/** Main series for the slot charts: one item per brick/line/column on evenly spaced synthetic times. */
export function addProSlotSeries(chart, model, theme) {
  if (model.proType === "range" || model.proType === "linebreak") {
    const series = chart.addSeries(CandlestickSeries, { ...candleOptions(theme), wickVisible: model.proType === "range" });
    series.setData(renkoSeriesData(model.bricks));
    return series;
  }
  if (model.proType === "kagi") {
    const series = chart.addCustomSeries(kagiView(theme));
    series.setData(model.bricks.map((line) => ({
      time: slotTime(line.index), start: line.start, end: line.end, high: line.high, low: line.low, flip: line.flip,
      startThick: line.startThick, endThick: line.endThick,
    })));
    return series;
  }
  const series = chart.addCustomSeries(pointFigureView(theme));
  series.setData(model.bricks.map((column) => ({
    time: slotTime(column.index), top: column.top, bottom: column.bottom, direction: column.direction, boxSize: model.boxSize,
  })));
  return series;
}
