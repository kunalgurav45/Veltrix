import { useEffect, useMemo, useRef, useState } from "react";
import { CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, createChart } from "lightweight-charts";
import { candleSeriesData, formatChartTime, formatNumber, normalizeTimeKey, volumeSeriesData } from "../chart/chartData.js";
import { THEMES } from "../chart/themes.js";

/**
 * Lightweight candlestick + volume chart for one grid pane. It owns its own chart instance, so panes never share
 * zoom, crosshair or data. The chart is rebuilt when its candles change and removed on unmount.
 */
export default function MiniChart({ candles, currency, intraday, label }) {
  const containerRef = useRef(null);
  const [hoverTime, setHoverTime] = useState(null);
  const indexByTime = useMemo(() => new Map(candles.map((candle, index) => [candle.time, index])), [candles]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !candles.length) return undefined;
    const theme = THEMES.dark;
    const chart = createChart(container, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#141414" }, textColor: theme.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: "#1F1F1F" }, horzLines: { color: "#1F1F1F" } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: theme.crosshair, labelBackgroundColor: "#2a2e39" },
        horzLine: { color: theme.crosshair, labelBackgroundColor: "#2a2e39" },
      },
      rightPriceScale: { borderColor: "#2a2e39" },
      timeScale: { borderColor: "#2a2e39", timeVisible: intraday, secondsVisible: false, rightOffset: 3 },
      localization: { priceFormatter: (price) => formatNumber(price, currency), timeFormatter: formatChartTime },
    });
    const main = chart.addSeries(CandlestickSeries, {
      upColor: theme.up, downColor: theme.down, wickUpColor: theme.up, wickDownColor: theme.down, borderVisible: false,
    });
    main.setData(candleSeriesData(candles));
    const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volume.setData(volumeSeriesData(candles, theme.upVolume, theme.downVolume));
    main.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.2 } });
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((param) => setHoverTime(param.time === undefined ? null : normalizeTimeKey(param.time)));
    return () => chart.remove();
  }, [candles, currency, intraday]);

  const active = hoverTime !== null && indexByTime.has(hoverTime) ? candles[indexByTime.get(hoverTime)] : candles.at(-1);
  const up = active ? active.close >= active.open : true;

  return (
    <div className="gl-chartWrap">
      <div ref={containerRef} className="gl-chart" role="img" aria-label={label} />
      {active && (
        <p className="gl-legend" aria-hidden="true">
          <span>{formatChartTime(active.time)}</span>
          {[["O", active.open], ["H", active.high], ["L", active.low], ["C", active.close]].map(([name, value]) => (
            <span key={name}>{name} <b className={up ? "gl-up" : "gl-down"}>{formatNumber(value, currency)}</b></span>
          ))}
        </p>
      )}
    </div>
  );
}
