import { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart,
} from "lightweight-charts";
import {
  buildLegend, candleSeriesData, formatChartTime, formatNumber, formatPrice, histogramData, indicatorLineData,
  lineSeriesData, normalizeTimeKey, supertrendSeriesData, volumeSeriesData,
} from "../chart/chartData.js";
import { INDICATOR_COLORS, THEMES } from "../chart/themes.js";

const MAIN_HEIGHT = 460;
const PANEL_HEIGHT = 150;

const overlayOptions = (color, extra = {}) => ({
  color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra,
});

/**
 * Candlestick / line / area chart with volume, overlays (SMA, EMA, Bollinger, Supertrend)
 * and separate RSI / MACD panes. The chart is rebuilt whenever its inputs change;
 * the zoom level is kept while the same dataset stays on screen.
 */
export default function TradingChart({
  candles, indicators, chartType, enabled, themeName, currency, intraday, forecast, datasetKey, label,
}) {
  const containerRef = useRef(null);
  const savedRange = useRef({ key: "", range: null });
  const [hoverTime, setHoverTime] = useState(null);

  const panelCount = (enabled.rsi14 ? 1 : 0) + (enabled.macd ? 1 : 0);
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
        background: { type: ColorType.Solid, color: theme.background }, textColor: theme.text, fontSize: 12,
        panes: { separatorColor: theme.border, separatorHoverColor: theme.crosshair, enableResize: true },
      },
      grid: { vertLines: { color: theme.grid }, horzLines: { color: theme.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.crosshair, labelBackgroundColor: theme.border },
        horzLine: { color: theme.crosshair, labelBackgroundColor: theme.border },
      },
      rightPriceScale: { borderColor: theme.border },
      timeScale: { borderColor: theme.border, timeVisible: intraday, secondsVisible: false, rightOffset: 4 },
      localization: { priceFormatter: (price) => formatNumber(price, currency), timeFormatter: formatChartTime },
    });

    let main;
    if (chartType === "line") {
      main = chart.addSeries(LineSeries, { color: theme.line, lineWidth: 2 });
      main.setData(lineSeriesData(candles));
    } else if (chartType === "area") {
      main = chart.addSeries(AreaSeries, { lineColor: theme.line, topColor: theme.areaTop, bottomColor: theme.areaBottom, lineWidth: 2 });
      main.setData(lineSeriesData(candles));
    } else {
      main = chart.addSeries(CandlestickSeries, {
        upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
      });
      main.setData(candleSeriesData(candles));
    }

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

    try {
      chart.panes().forEach((item, index) => { if (index > 0) item.setHeight(PANEL_HEIGHT); });
    } catch {
      // Pane sizing is cosmetic; the chart still works with default pane heights.
    }

    chart.subscribeCrosshairMove((param) => setHoverTime(param.time === undefined ? null : normalizeTimeKey(param.time)));

    const saved = savedRange.current;
    if (saved.key === datasetKey && saved.range) chart.timeScale().setVisibleLogicalRange(saved.range);
    else chart.timeScale().fitContent();

    return () => {
      try { savedRange.current = { key: datasetKey, range: chart.timeScale().getVisibleLogicalRange() }; } catch { /* chart already gone */ }
      chart.remove();
    };
  }, [candles, indicators, chartType, enabled, themeName, currency, intraday, forecast, datasetKey]);

  const hovered = hoverTime !== null && indexByTime.has(hoverTime) ? indexByTime.get(hoverTime) : null;
  const forecastValue = hovered === null && hoverTime !== null ? forecastByTime.get(hoverTime) : undefined;
  const activeIndex = hovered ?? candles.length - 1;
  const legend = buildLegend({
    candle: candles[activeIndex], previousClose: activeIndex > 0 ? candles[activeIndex - 1].close : null,
    indicators, index: activeIndex, enabled, currency,
  });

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
                <span>Vol <b>{legend.volume}</b></span>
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
