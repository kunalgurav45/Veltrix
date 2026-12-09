import { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries, BaselineSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
} from "lightweight-charts";
import {
  buildLegend, candleSeriesData, formatChartTime, formatNumber, formatPrice, histogramData, ichimokuSeriesData, indicatorLineData,
  lineSeriesData, normalizeTimeKey, supertrendSeriesData, volumeSeriesData, vwapSeriesData,
} from "../chart/chartData.js";
import { IchimokuCloud } from "../chart/ichimokuCloud.js";
import { chartPriceDigits } from "../markets/format.js";
import { INDICATOR_COLORS, THEMES } from "../chart/themes.js";
import {
  baselineReference, heikinAshiCandles, renkoBricks, renkoIndexFromTime, renkoSeriesData,
} from "../chart/advancedCharts.js";
import { addProMainSeries, addProSlotSeries } from "../procharts/proChartRenderers.js";
import {
  buildSlotModel, isProChartType, isSlotChartType, proLegend, proSlotLegend, volumeProfile,
} from "../procharts/proChartLogic.js";

const MAIN_HEIGHT = 460;
const PANEL_HEIGHT = 150;
const compactNumber = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }); // OBV axis: 1.2M instead of 1,200,000

const overlayOptions = (color, extra = {}) => ({
  color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra,
});

const shortTime = (time) => {
  const [day, month, year, clock] = formatChartTime(time).split(" ");
  return clock ? `${day} ${month} ${clock}` : `${day} ${month} ${year}`;
};

/** Hover legend for Renko: the brick under the cursor (or the latest brick) and the box size. */
function renkoLegend(renko, hoveredBrick, candles, currency) {
  const brick = hoveredBrick || renko.bricks.at(-1);
  if (!brick) return candles.length ? { title: "Renko: not enough price movement for a brick", ohlc: [], volume: null, change: null, studies: [] } : null;
  return {
    title: `Renko box ${formatNumber(renko.boxSize, currency)} · ${formatChartTime(brick.time)}`,
    ohlc: [
      { label: "O", value: formatPrice(brick.open, currency) }, { label: "H", value: formatPrice(brick.high, currency) },
      { label: "L", value: formatPrice(brick.low, currency) }, { label: "C", value: formatPrice(brick.close, currency) },
    ],
    volume: null,
    change: { text: brick.direction === 1 ? "Up brick" : "Down brick", tone: brick.direction === 1 ? "up" : "down" },
    studies: [],
  };
}

/**
 * Candlestick / line / area / Heikin-Ashi / Renko / baseline chart with volume, overlays (SMA, EMA, Bollinger, Supertrend,
 * VWAP, Ichimoku cloud) and separate RSI / MACD / Stochastic panes. The chart is rebuilt whenever its inputs change;
 * the zoom level is kept while the same dataset stays on screen.
 */
export default function TradingChart({
  candles, indicators, chartType, enabled, themeName, currency, intraday, forecast, datasetKey, label,
}) {
  const containerRef = useRef(null);
  const savedRange = useRef({ key: "", range: null });
  const [hoverTime, setHoverTime] = useState(null);

  const isRenko = chartType === "renko";
  const haCandles = useMemo(() => (chartType === "heikinashi" ? heikinAshiCandles(candles) : null), [chartType, candles]);
  // Slot charts (Renko, Kagi, Point & Figure, Line Break, Range) share this path: bricks on evenly spaced synthetic slots.
  const renko = useMemo(
    () => (isRenko ? renkoBricks(candles) : isSlotChartType(chartType) ? buildSlotModel(chartType, candles) : null),
    [isRenko, chartType, candles],
  );
  const profile = useMemo(() => (chartType === "volumeprofile" ? volumeProfile(candles) : null), [chartType, candles]);
  const baseline = useMemo(() => (chartType === "baseline" ? baselineReference(candles) : null), [chartType, candles]);
  const digits = useMemo(() => chartPriceDigits(candles), [candles]); // 2 for every asset above 1.00; more only for sub-1.00 crypto

  const panelCount = renko ? 0 : (enabled.rsi14 ? 1 : 0) + (enabled.macd ? 1 : 0) + (enabled.stochastic ? 1 : 0)
    + (enabled.stochrsi ? 1 : 0) + (enabled.atr14 ? 1 : 0) + (enabled.adx14 ? 1 : 0) + (enabled.obv ? 1 : 0);
  const height = MAIN_HEIGHT + panelCount * PANEL_HEIGHT;
  const indexByTime = useMemo(() => new Map(candles.map((candle, index) => [candle.time, index])), [candles]);
  const forecastByTime = useMemo(() => new Map(forecast.map((point) => [point.time, point.value])), [forecast]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !candles.length) return undefined;
    const theme = THEMES[themeName] || THEMES.dark;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: theme.background }, textColor: theme.text, fontSize: 12, attributionLogo: false,
        panes: { separatorColor: theme.border, separatorHoverColor: theme.crosshair, enableResize: true },
      },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.crosshair, labelBackgroundColor: theme.border },
        horzLine: { color: theme.crosshair, labelBackgroundColor: theme.border },
      },
      rightPriceScale: { borderColor: theme.border },
      timeScale: {
        borderColor: theme.border, timeVisible: intraday, secondsVisible: false, rightOffset: 4,
        // Renko bricks sit on synthetic evenly spaced slots; label them with the bar that built each brick.
        ...(renko ? { tickMarkFormatter: (time) => { const brick = renko.bricks[renkoIndexFromTime(time)]; return brick ? shortTime(brick.time) : ""; } } : {}),
      },
      localization: {
        priceFormatter: (price) => formatNumber(price, currency, digits),
        timeFormatter: renko ? (time) => { const brick = renko.bricks[renkoIndexFromTime(time)]; return brick ? formatChartTime(brick.time) : ""; } : formatChartTime,
      },
    });

    const candleOptions = {
      upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
    };
    let main;
    if (renko?.proType) {
      main = addProSlotSeries(chart, renko, theme);
    } else if (renko) {
      main = chart.addSeries(CandlestickSeries, { ...candleOptions, wickVisible: false });
      main.setData(renkoSeriesData(renko.bricks));
    } else if (chartType === "heikinashi") {
      main = chart.addSeries(CandlestickSeries, candleOptions);
      main.setData(candleSeriesData(haCandles));
    } else if (chartType === "baseline") {
      main = chart.addSeries(BaselineSeries, {
        baseValue: { type: "price", price: baseline ?? candles[0].close }, lineWidth: 2,
        topLineColor: theme.up, topFillColor1: theme.baselineUpFill[0], topFillColor2: theme.baselineUpFill[1],
        bottomLineColor: theme.down, bottomFillColor1: theme.baselineDownFill[0], bottomFillColor2: theme.baselineDownFill[1],
      });
      main.setData(lineSeriesData(candles));
      if (baseline !== null) {
        main.createPriceLine({ price: baseline, color: theme.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Base" });
      }
    } else if (chartType === "line") {
      main = chart.addSeries(LineSeries, { color: theme.line, lineWidth: 2 });
      main.setData(lineSeriesData(candles));
    } else if (chartType === "area") {
      main = chart.addSeries(AreaSeries, { lineColor: theme.line, topColor: theme.areaTop, bottomColor: theme.areaBottom, lineWidth: 2 });
      main.setData(lineSeriesData(candles));
    } else if (isProChartType(chartType)) {
      main = addProMainSeries(chart, chartType, { candles, theme, profile });
    } else {
      main = chart.addSeries(CandlestickSeries, {
        upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
      });
      main.setData(candleSeriesData(candles));
    }

    if (digits > 2) main.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 10 ** -digits } });

    // Renko bricks have no per-bar time, so volume, overlays, forecast and indicator panes are skipped.
    if (!renko) {
      if (enabled.volume) {
        const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false });
        volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        volume.setData(volumeSeriesData(candles, theme.upVolume, theme.downVolume));
        main.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.2 } });
      }

      for (const key of ["sma20", "sma50", "ema20"]) {
        if (!enabled[key]) continue;
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS[key], { lineWidth: 2 })).setData(indicatorLineData(candles, indicators[key]));
      }
      if (enabled.bollinger) {
        const { upper, middle, lower } = indicators.bollinger;
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.bollinger)).setData(indicatorLineData(candles, upper));
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.bollinger, { lineStyle: LineStyle.Dashed })).setData(indicatorLineData(candles, middle));
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.bollinger)).setData(indicatorLineData(candles, lower));
      }
      if (enabled.supertrend) {
        const { up, down } = supertrendSeriesData(candles, indicators.supertrend);
        chart.addSeries(LineSeries, overlayOptions(theme.up, { lineWidth: 2 })).setData(up);
        chart.addSeries(LineSeries, overlayOptions(theme.down, { lineWidth: 2 })).setData(down);
      }
      if (enabled.vwap) {
        const { even, odd } = vwapSeriesData(candles, indicators.vwap); // two series so the line breaks between sessions
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.vwap, { lineWidth: 2 })).setData(even);
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.vwap, { lineWidth: 2 })).setData(odd);
      }
      if (enabled.ichimoku) {
        const cloud = ichimokuSeriesData(candles, indicators.ichimoku);
        const spanA = chart.addSeries(LineSeries, overlayOptions(theme.up));
        spanA.setData(cloud.spanA);
        chart.addSeries(LineSeries, overlayOptions(theme.down)).setData(cloud.spanB);
        spanA.attachPrimitive(new IchimokuCloud({ points: cloud.cloud, upFill: theme.cloudUp, downFill: theme.cloudDown }));
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.ichimoku)).setData(cloud.tenkan);
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.ichimokuKijun)).setData(cloud.kijun);
        chart.addSeries(LineSeries, overlayOptions(INDICATOR_COLORS.ichimokuChikou, { lineStyle: LineStyle.Dotted })).setData(cloud.chikou);
      }
      if (forecast.length) {
        chart.addSeries(LineSeries, overlayOptions(theme.forecast, { lineWidth: 2, lineStyle: LineStyle.Dashed })).setData(forecast);
      }

      let pane = 1;
      if (enabled.rsi14) {
        const rsiSeries = chart.addSeries(LineSeries, {
          color: INDICATOR_COLORS.rsi14, lineWidth: 2, priceLineVisible: false,
          autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
        }, pane);
        rsiSeries.setData(indicatorLineData(candles, indicators.rsi14));
        for (const price of [70, 30]) {
          rsiSeries.createPriceLine({ price, color: theme.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
        }
        pane += 1;
      }
      if (enabled.macd) {
        const { macd, signal, histogram } = indicators.macd;
        chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane)
          .setData(histogramData(candles, histogram, theme.upVolume, theme.downVolume));
        chart.addSeries(LineSeries, { color: INDICATOR_COLORS.macd, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, pane)
          .setData(indicatorLineData(candles, macd));
        chart.addSeries(LineSeries, { color: INDICATOR_COLORS.macdSignal, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, pane)
          .setData(indicatorLineData(candles, signal));
      }
      if (enabled.stochastic) {
        const stochasticPane = 1 + (enabled.rsi14 ? 1 : 0) + (enabled.macd ? 1 : 0);
        const { k, d } = indicators.stochastic;
        const kSeries = chart.addSeries(LineSeries, {
          color: INDICATOR_COLORS.stochastic, lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
          autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
        }, stochasticPane);
        kSeries.setData(indicatorLineData(candles, k));
        chart.addSeries(LineSeries, { color: INDICATOR_COLORS.stochasticD, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, stochasticPane)
          .setData(indicatorLineData(candles, d));
        for (const price of [80, 20]) {
          kSeries.createPriceLine({ price, color: theme.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
        }
      }

      // Stoch RSI, ATR, ADX and OBV: one pane each, stacked below the panes above in toolbar order.
      let extraPane = 1 + (enabled.rsi14 ? 1 : 0) + (enabled.macd ? 1 : 0) + (enabled.stochastic ? 1 : 0);
      const paneLine = (color, pane, extra = {}) => chart.addSeries(LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, ...extra }, pane);
      if (enabled.stochrsi) {
        const { k, d } = indicators.stochrsi;
        const kSeries = paneLine(INDICATOR_COLORS.stochrsi, extraPane, { autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
        kSeries.setData(indicatorLineData(candles, k));
        paneLine(INDICATOR_COLORS.stochrsiD, extraPane).setData(indicatorLineData(candles, d));
        for (const price of [80, 20]) {
          kSeries.createPriceLine({ price, color: theme.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
        }
        extraPane += 1;
      }
      if (enabled.atr14) {
        paneLine(INDICATOR_COLORS.atr14, extraPane).setData(indicatorLineData(candles, indicators.atr14));
        extraPane += 1;
      }
      if (enabled.adx14) {
        const { adx, plusDi, minusDi } = indicators.adx14;
        const adxSeries = paneLine(INDICATOR_COLORS.adx14, extraPane);
        adxSeries.setData(indicatorLineData(candles, adx));
        paneLine(theme.up, extraPane, { lineWidth: 1 }).setData(indicatorLineData(candles, plusDi));
        paneLine(theme.down, extraPane, { lineWidth: 1 }).setData(indicatorLineData(candles, minusDi));
        adxSeries.createPriceLine({ price: 25, color: theme.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
        extraPane += 1;
      }
      if (enabled.obv) {
        const obvSeries = paneLine(INDICATOR_COLORS.obv, extraPane, {
          priceFormat: { type: "custom", minMove: 1, formatter: (value) => compactNumber.format(value) },
        });
        obvSeries.setData(indicatorLineData(candles, indicators.obv));
      }
    }

    try {
      chart.panes().forEach((item, index) => { if (index > 0) item.setHeight(PANEL_HEIGHT); });
    } catch {
      // Pane sizing is cosmetic; the chart still works with default pane heights.
    }

    chart.subscribeCrosshairMove((param) => setHoverTime(param.time === undefined ? null : normalizeTimeKey(param.time)));

    const rangeKey = renko ? `${datasetKey}|${chartType}` : datasetKey; // brick slots differ from bar slots (and between slot charts)
    const saved = savedRange.current;
    if (saved.key === rangeKey && saved.range) chart.timeScale().setVisibleLogicalRange(saved.range);
    else chart.timeScale().fitContent();

    return () => {
      try { savedRange.current = { key: rangeKey, range: chart.timeScale().getVisibleLogicalRange() }; } catch { /* chart already gone */ }
      chart.remove();
    };
  }, [candles, indicators, chartType, enabled, themeName, currency, intraday, forecast, datasetKey, haCandles, renko, baseline, profile, digits]);

  const renkoHover = renko && typeof hoverTime === "number" ? renko.bricks[renkoIndexFromTime(hoverTime)] : null;
  const hovered = !renko && hoverTime !== null && indexByTime.has(hoverTime) ? indexByTime.get(hoverTime) : null;
  const forecastValue = !renko && hovered === null && hoverTime !== null ? forecastByTime.get(hoverTime) : undefined;
  const activeIndex = hovered ?? candles.length - 1;
  const legendSource = haCandles || candles; // Heikin-Ashi shows its own smoothed OHLC; volume is the real one
  let legend = renko ? (renko.proType ? proSlotLegend(renko, renkoHover, candles, currency) : renkoLegend(renko, renkoHover, candles, currency)) : buildLegend({
    candle: legendSource[activeIndex], previousClose: activeIndex > 0 ? legendSource[activeIndex - 1].close : null,
    indicators, index: activeIndex, enabled, currency, digits,
  });
  if (legend && haCandles) legend = { ...legend, title: `Heikin-Ashi ${legend.title}` };
  if (legend && !renko && isProChartType(chartType)) legend = proLegend(chartType, legend, { candle: candles[activeIndex], profile, currency });
  if (legend && baseline !== null && !renko && chartType === "baseline") {
    const diff = ((candles[activeIndex].close - baseline) / baseline) * 100;
    legend = { ...legend, change: { text: `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}% vs base ${formatPrice(baseline, currency)}`, tone: diff >= 0 ? "up" : "down" } };
  }

  return (
    <div className="tvChartWrap" style={{ height }}>
      <div ref={containerRef} className="tvChart" style={{ height }} role="img" aria-label={label} />
      {legend && (
        <div className="tvLegend">
          {forecastValue !== undefined ? (
            <p className="tvLegendRow">
              <strong>{formatChartTime(hoverTime)}</strong>
              <span>Forecast estimate {formatPrice(forecastValue, currency)}</span>
              <span className="tvNote">An estimate, not a guaranteed future price</span>
            </p>
          ) : (
            <>
              <p className="tvLegendRow">
                <strong>{legend.title}</strong>
                {legend.ohlc.map((item) => <span key={item.label}>{item.label} <b>{item.value}</b></span>)}
                {legend.volume != null && <span>Vol <b>{legend.volume}</b></span>}
                {legend.change && <span className={legend.change.tone === "up" ? "positive" : "negative"}>{legend.change.text}</span>}
              </p>
              {legend.studies.map((study) => (
                <p key={study.key} className="tvLegendRow tvStudy">
                  <span className="tvSwatch" style={{ background: INDICATOR_COLORS[study.key] }} />
                  <span>{study.label}</span><b>{study.text}</b>
                </p>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
