import { useCallback, useEffect, useMemo, useState } from "react";
import AnalyticsPanel from "./components/AnalyticsPanel.jsx";
import PaperTradingDrawer from "./paper/PaperTradingDrawer.jsx";
import OptionChain from "./options/OptionChain.jsx";
import GridLayout from "./grid/GridLayout.jsx";
import ScalperHud from "./scalper/ScalperHud.jsx";
import SplashScreen from "./components/SplashScreen.jsx";
import { AuthGate } from "./auth/index.js";
import TopBar from "./components/TopBar.jsx";
import TradingChart from "./components/TradingChart.jsx";
import VeltrixLogo from "./components/VeltrixLogo.jsx";
import SymbolLogo from "./logos/SymbolLogo.jsx";
import Watchlist from "./components/Watchlist.jsx";
import {
  RANGES, computeIndicators, forecastLineData, formatPrice, indicatorNotes, intradayViewStart,
  normalizeDailyCandles, normalizeIntradayCandles, resolveDailyRange, sliceIndicators,
} from "./chart/chartData.js";
import { effectiveTimeframe, intervalForPeriod, intervalQuery, periodForTimeframe } from "./chart/timeframes.js";
import { formatPercent, marketStats, parseWatchlist, quoteFromHistory, technicalSignals } from "./chart/signals.js";
import { proChartInfo } from "./procharts/proChartLogic.js";
import { appendsMarketSuffix, priceDigits, resolveCurrency } from "./markets/index.js";
import "./App.css";

const API = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const WATCHLIST_KEY = "veltrixWatchlist";
const SPLASH_KEY = "veltrixSplashSeen";

async function fetchData(path, signal) {
  const response = await fetch(`${API}${path}`, { signal });
  let data = null;
  try { data = await response.json(); } catch { /* non-JSON error page from a proxy */ }
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Unable to load this stock. Please try again.");
  if (!data) throw new Error("The server returned an unreadable response. Please try again.");
  return data;
}

function Terminal() {
  const [tickerInput, setTickerInput] = useState("");
  const [market, setMarket] = useState("");
  const [request, setRequest] = useState(null);
  const [historyResult, setHistoryResult] = useState(null);
  const [forecastInput, setForecastInput] = useState("7");
  const [forecastOptions, setForecastOptions] = useState({ days: 7 });
  const [forecastResult, setForecastResult] = useState(null);
  const [intradayResult, setIntradayResult] = useState(null);
  const [intradayRetry, setIntradayRetry] = useState(0);
  const [quote, setQuote] = useState(null);
  const [period, setPeriod] = useState("3M");
  const [barInterval, setBarInterval] = useState(null); // explicit intraday bar size (5m / 15m / 1h), null = range default
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showForecast, setShowForecast] = useState(true);
  const [tablePage, setTablePage] = useState(0);
  const [chartType, setChartType] = useState("candles");
  const [layout, setLayout] = useState("single"); // "single" (default) or "grid" (2x2 split screen)
  const [scalper, setScalper] = useState(false); // Scalper & Hotkeys mode: always OFF on load
  const [enabled, setEnabled] = useState({ volume: true });
  const [chartTheme, setChartTheme] = useState(() => {
    try { return localStorage.getItem("chartTheme") === "light" ? "light" : "dark"; } catch { return "dark"; }
  });
  const [watchlist, setWatchlist] = useState(() => {
    try {
      const stored = localStorage.getItem(WATCHLIST_KEY);
      return parseWatchlist(stored === null ? "null" : stored);
    } catch { return parseWatchlist("null"); }
  });
  const [quotes, setQuotes] = useState({});
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const ticker = request?.ticker || "";
  const isIntraday = RANGES.find((range) => range.key === period)?.kind === "intraday";
  const historyReady = Boolean(request && historyResult?.request === request);
  const forecastReady = Boolean(request && forecastResult?.request === request && forecastResult?.options === forecastOptions);
  const intradayReady = Boolean(isIntraday && request && intradayResult?.request === request
    && intradayResult?.range === period && intradayResult?.interval === barInterval && intradayResult?.retry === intradayRetry);
  const historyData = historyReady ? historyResult.data : null;
  const forecastData = forecastReady ? forecastResult.data : null;
  const intradayData = intradayReady ? intradayResult.data : null;
  const historyError = historyReady ? historyResult.error : "";
  const forecastError = forecastReady ? forecastResult.error : "";
  const intradayError = intradayReady ? intradayResult.error : "";
  const currentPrice = quote?.request === request ? quote?.price : historyData?.latest_price;
  const apiCurrency = historyData?.currency || intradayData?.currency;
  // Ticker-derived fallback (USD for crypto / futures / US, INR for .NS / .BO) once data has loaded; "waiting" until then.
  const currency = historyData || intradayData ? resolveCurrency(ticker, apiCurrency) : apiCurrency;

  // Associate results with the submitted ticker/settings so stale results stay hidden.
  useEffect(() => {
    if (!request) return undefined;
    const controller = new AbortController();
    fetchData(`/stock/${encodeURIComponent(request.ticker)}?period=max`, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setHistoryResult({ request, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setHistoryResult({ request, error: error.message });
      });
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    if (!request) return undefined;
    const controller = new AbortController();
    fetchData(`/predict/${encodeURIComponent(request.ticker)}?days=${forecastOptions.days}`, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setForecastResult({ request, options: forecastOptions, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setForecastResult({ request, options: forecastOptions, error: error.message });
      });
    return () => controller.abort();
  }, [request, forecastOptions]);

  // 1D / 1W use provider intraday bars; longer ranges reuse the daily history above.
  useEffect(() => {
    if (!request || !isIntraday) return undefined;
    const controller = new AbortController();
    fetchData(`/intraday/${encodeURIComponent(request.ticker)}?range=${period}${intervalQuery(barInterval)}`, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setIntradayResult({ request, range: period, interval: barInterval, retry: intradayRetry, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIntradayResult({ request, range: period, interval: barInterval, retry: intradayRetry, error: error.message });
      });
    return () => controller.abort();
  }, [request, period, barInterval, isIntraday, intradayRetry]);

  useEffect(() => {
    if (!request || !historyData) return undefined;
    const controller = new AbortController();
    let pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const data = await fetchData(`/realtime/${encodeURIComponent(request.ticker)}`, controller.signal);
        if (!controller.signal.aborted) setQuote({ request, price: data.price });
      } catch {
        // Keep the daily close if intraday data is unavailable.
      } finally {
        pending = false;
      }
    }, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [request, historyData]);

  useEffect(() => {
    try { localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlist)); } catch { /* storage unavailable */ }
  }, [watchlist]);

  // Watchlist prices: the latest daily close from the existing /stock endpoint (period=1mo),
  // two requests at a time to stay gentle with the data provider.
  const watchKey = watchlist.join(",");
  useEffect(() => {
    const controller = new AbortController();
    const queue = watchKey ? watchKey.split(",") : [];
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const symbol = queue.shift();
        try {
          const data = await fetchData(`/stock/${encodeURIComponent(symbol)}?period=1mo`, controller.signal);
          if (controller.signal.aborted) return;
          const next = quoteFromHistory(data);
          setQuotes((current) => ({ ...current, [symbol]: next ? { refresh: quoteRefresh, ...next } : { refresh: quoteRefresh, error: "No price history was returned." } }));
        } catch (error) {
          if (controller.signal.aborted) return;
          setQuotes((current) => ({ ...current, [symbol]: { refresh: quoteRefresh, error: error.message } }));
        }
      }
    }
    worker();
    worker();
    return () => controller.abort();
  }, [watchKey, quoteRefresh]);

  function submitSymbol(raw, { exact = false } = {}) {
    let symbol = raw.trim().toUpperCase();
    if (!symbol) return;
    if (!exact && market && !symbol.includes(".") && !symbol.startsWith("^") && appendsMarketSuffix(symbol)) symbol += market;
    setRequest({ ticker: symbol });
    setStartDate("");
    setEndDate("");
    setPeriod("3M");
    setBarInterval(null);
    setTablePage(0);
  }

  function searchStock(event) {
    event.preventDefault();
    submitSymbol(tickerInput);
  }

  function pickInstrument(item) {
    setTickerInput(item.symbol);
    submitSymbol(item.symbol, { exact: true });
  }

  function selectWatchSymbol(symbol) {
    if (symbol === ticker) return;
    setTickerInput(symbol);
    submitSymbol(symbol, { exact: true });
  }

  const inWatchlist = Boolean(ticker) && watchlist.includes(ticker);
  function toggleWatchlist() {
    if (!ticker) return;
    setWatchlist((current) => (current.includes(ticker) ? current.filter((symbol) => symbol !== ticker) : [...current, ticker].slice(0, 30)));
  }
  const removeFromWatchlist = (symbol) => setWatchlist((current) => current.filter((item) => item !== symbol));
  const toggleIndicator = (key) => setEnabled((current) => ({ ...current, [key]: !current[key] }));

  function updateForecast(event) {
    event.preventDefault();
    const days = Number(forecastInput);
    if (Number.isInteger(days) && days >= 1 && days <= 30) setForecastOptions({ days });
  }

  function toggleTheme() {
    const next = chartTheme === "dark" ? "light" : "dark";
    setChartTheme(next);
    try { localStorage.setItem("chartTheme", next); } catch { /* storage unavailable */ }
  }

  function selectPeriod(key) {
    setPeriod(key);
    setBarInterval((current) => intervalForPeriod(current, key));
    setTablePage(0);
  }

  function selectTimeframe(key) {
    setPeriod(periodForTimeframe(key, period));
    setBarInterval(key === "1D" ? null : key);
    setTablePage(0);
  }

  const digits = priceDigits(currentPrice);
  const money = (value) => formatPrice(value == null ? null : Number(value), currency, digits);

  // Daily candles and their indicators are computed once over the FULL history, then
  // sliced, so a short range such as 1M still shows correctly warmed-up SMA 50 / MACD.
  const dailyCandles = useMemo(() => normalizeDailyCandles(historyData?.history), [historyData]);
  const dailyIndicators = useMemo(() => computeIndicators(dailyCandles), [dailyCandles]);
  const stats = useMemo(() => marketStats(dailyCandles), [dailyCandles]);
  const signals = useMemo(() => technicalSignals(dailyCandles, dailyIndicators), [dailyCandles, dailyIndicators]);
  const intradayCandles = useMemo(() => normalizeIntradayCandles(intradayData?.candles), [intradayData]);
  const intradayIndicators = useMemo(() => computeIndicators(intradayCandles), [intradayCandles]);

  const firstDate = dailyCandles[0]?.time || "";
  const lastDate = dailyCandles.at(-1)?.time || "";
  const dailyView = resolveDailyRange(dailyCandles, isIntraday ? "MAX" : period, startDate, endDate);
  const invalidRange = !isIntraday && dailyView.invalid;
  const { start: dailyStart, end: dailyEnd } = dailyView;
  const intradayStart = intradayData ? intradayViewStart(intradayData.candles, intradayCandles, intradayData.view_start_index) : 0;

  const chartModel = useMemo(() => {
    if (isIntraday) {
      return {
        candles: intradayCandles.slice(intradayStart), indicators: sliceIndicators(intradayIndicators, intradayStart, intradayCandles.length),
        allCandles: intradayCandles, allIndicators: intradayIndicators, start: intradayStart, end: intradayCandles.length,
      };
    }
    return {
      candles: dailyCandles.slice(dailyStart, dailyEnd), indicators: sliceIndicators(dailyIndicators, dailyStart, dailyEnd),
      allCandles: dailyCandles, allIndicators: dailyIndicators, start: dailyStart, end: dailyEnd,
    };
  }, [isIntraday, intradayCandles, intradayIndicators, intradayStart, dailyCandles, dailyIndicators, dailyStart, dailyEnd]);

  const visible = chartModel.candles;
  const includesLatest = !isIntraday && Boolean(lastDate) && dailyEnd === dailyCandles.length && visible.length > 0;
  const plotForecast = showForecast && includesLatest && Boolean(forecastData);
  const forecastPoints = useMemo(
    () => (plotForecast ? forecastLineData(visible.at(-1), forecastData.predictions) : []),
    [plotForecast, visible, forecastData],
  );
  const proInfo = proChartInfo(chartType);
  const notes = chartType === "renko"
    ? [{ key: "renko", level: "info", text: "Renko draws price-only bricks (box size = ATR 14 of the bars on screen). Volume, indicators and the forecast line are not drawn in this view." }]
    : proInfo?.slotted ? proInfo.notes
    : [...(proInfo?.notes ?? []), ...indicatorNotes({
      enabled, candleCount: chartModel.allCandles.length, indicators: chartModel.allIndicators,
      visibleStart: chartModel.start, visibleEnd: chartModel.end, visibleCandles: visible,
    })];
  const pageCount = Math.max(1, Math.ceil(visible.length / 50));
  const page = Math.min(tablePage, pageCount - 1);
  const datasetKey = `${ticker}|${period}|${startDate}|${endDate}|${visible[0]?.time ?? ""}|${visible.at(-1)?.time ?? ""}`;

  function downloadHistory() {
    const rows = ["Date,Open,High,Low,Close,Volume,Currency", ...visible.map((row) =>
      [row.time, row.open, row.high, row.low, row.close, row.volume, currency || ""].join(","))];
    const url = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${ticker.replace(/[^A-Z0-9.-]/g, "_")}-${visible[0].time}-${visible.at(-1).time}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const chartLabel = `${ticker} ${chartType} chart, ${period}`;
  const changeTone = stats?.change == null ? "flat" : stats.change >= 0 ? "up" : "down";

  return (
    <div className="terminal">
      <TopBar
        api={API} market={market} onMarket={setMarket} tickerInput={tickerInput} onTickerInput={setTickerInput}
        onSubmit={searchStock} onPick={pickInstrument}
        period={period} onPeriod={selectPeriod} timeframe={effectiveTimeframe(barInterval, period)} onTimeframe={selectTimeframe}
        chartType={chartType} onChartType={setChartType} enabled={enabled} onToggleIndicator={toggleIndicator}
        chartTheme={chartTheme} onToggleTheme={toggleTheme} layout={layout} onLayout={setLayout}
        scalper={scalper} onScalper={setScalper}
      />
      <div className="workspace">
        <Watchlist symbols={watchlist} quotes={quotes} refresh={quoteRefresh} active={ticker}
          onSelect={selectWatchSymbol} onRemove={removeFromWatchlist} onRefresh={() => setQuoteRefresh((count) => count + 1)} />

        <main className="center" hidden={layout === "grid"}>
          {!ticker ? (
            <section className="emptyState" aria-label="Getting started">
              <VeltrixLogo size={84} />
              <h2>Welcome to VELTRIX</h2>
              <p>Pick a symbol from the watchlist or search above to load its chart, indicators and forecast.</p>
            </section>
          ) : (
            <>
              <section className="symbolBar" aria-label="Stock summary">
                <div className="symbolMain">
                  <SymbolLogo symbol={ticker} size="lg" />
                  <h2 className="symbolName">{ticker}</h2>
                  <span className="symbolPrice" aria-label="Latest available price">{money(currentPrice)}</span>
                  {stats && <span className={`badge badge--${changeTone}`} title="Change of the latest daily bar versus the previous one">{formatPercent(stats.changePercent)}</span>}
                  {currency && <span className="chip">{currency}</span>}
                  <span className="chip chip--warn" title="Yahoo Finance data is unofficial and may be delayed or incomplete">Delayed data</span>
                </div>
                <button type="button" className="btn btn--ghost watchToggle" aria-pressed={inWatchlist} onClick={toggleWatchlist}>
                  {inWatchlist ? "★ In watchlist" : "☆ Add to watchlist"}
                </button>
              </section>

              <section className="chartCard" data-theme={chartTheme}>
                <div className="chartHeader">
                  <p>{isIntraday ? "Intraday bars from the data provider" : historyData ? `Available history: ${firstDate} to ${lastDate}` : "Loading available history..."}</p>
                  <label className="checkbox"><input type="checkbox" checked={showForecast}
                    onChange={(event) => setShowForecast(event.target.checked)} /> Show forecast estimate on chart</label>
                  <button type="button" className="btn btn--ghost" disabled={isIntraday || !visible.length} onClick={downloadHistory}
                    title={isIntraday ? "CSV export is available for daily ranges (1M and longer)" : undefined}>Download history CSV</button>
                </div>
                {period === "CUSTOM" && <div className="dateControls">
                  <label>From<input aria-label="History start date" type="date" min={firstDate} max={lastDate}
                    value={startDate || firstDate} onChange={(event) => { setStartDate(event.target.value); setTablePage(0); }} /></label>
                  <label>To<input aria-label="History end date" type="date" min={startDate || firstDate} max={lastDate}
                    value={endDate || lastDate} onChange={(event) => { setEndDate(event.target.value); setTablePage(0); }} /></label>
                </div>}
                {isIntraday
                  ? intradayError ? <div className="error" role="alert">{intradayError}
                      <button type="button" className="retry" onClick={() => setIntradayRetry((count) => count + 1)}>Retry</button></div>
                    : !intradayReady ? <div className="loading" role="status">Loading intraday bars...</div>
                    : !visible.length ? <div className="loading">No intraday candles were returned for this range.</div>
                    : <>
                      <p className="muted rangeSummary">{intradayData.session_dates.join(", ")} · {visible.length.toLocaleString()} bars of {intradayData.interval_label}{currency && ` · ${currency}`} · times are exchange local time</p>
                      {showForecast && <p className="muted">The forecast is daily, so it is drawn on 1M and longer ranges only.</p>}
                      <TradingChart candles={visible} indicators={chartModel.indicators} chartType={chartType} enabled={enabled}
                        themeName={chartTheme} currency={currency} intraday forecast={forecastPoints} datasetKey={datasetKey} label={chartLabel} />
                      <p className="muted">{intradayData.notice}</p>
                    </>
                  : historyError ? <div className="error" role="alert">{historyError} Search again to retry.</div>
                  : !historyReady ? <div className="loading" role="status">Loading market history...</div>
                  : invalidRange ? <div className="error" role="alert">The start date must be on or before the end date.</div>
                  : !visible.length ? <div className="loading">No trading data in this date range. Choose different dates.</div>
                  : <>
                    <p className="muted rangeSummary">{visible[0].time} to {visible.at(-1).time} · {visible.length.toLocaleString()} daily records{currency && ` · ${currency}`}</p>
                    {showForecast && !includesLatest && <p className="muted">To see the forecast estimate on the chart, choose a range that includes the latest available trading date ({lastDate}).</p>}
                    <TradingChart candles={visible} indicators={chartModel.indicators} chartType={chartType} enabled={enabled}
                      themeName={chartTheme} currency={currency} intraday={false} forecast={forecastPoints} datasetKey={datasetKey} label={chartLabel} />
                    <p className="muted">Scroll or pinch to zoom and drag to pan. Daily bars are historical and adjusted for splits and dividends. MAX shows the earliest records Yahoo Finance provides, which may begin after listing. Yahoo Finance data is unofficial and may be delayed or incomplete; it is not a real-time feed.</p>
                  </>}
                {notes.length > 0 && !historyError && (isIntraday ? intradayReady && !intradayError : historyReady && !invalidRange) && (
                  <ul className="indicatorNotes" aria-label="Indicator notes">
                    {notes.map((note) => <li key={note.key} className={note.level === "warn" ? "noteWarn" : "noteInfo"}>{note.text}</li>)}
                  </ul>
                )}
              </section>

              {!isIntraday && historyReady && !historyError && !invalidRange && visible.length > 0 && (
                <details className="historyTable panel">
                  <summary>View daily price history ({visible.length.toLocaleString()} records)</summary>
                  <div className="tableScroll">
                    <table>
                      <caption>Selected history {currency && `(${currency})`} · oldest first</caption>
                      <thead><tr>{["Date", "Open", "High", "Low", "Close", "Volume"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
                      <tbody>{visible.slice(page * 50, (page + 1) * 50).map((row) => <tr key={row.time}>
                        <td>{row.time}</td>{["open", "high", "low", "close"].map((field) => <td key={field}>{money(row[field])}</td>)}<td>{row.volume.toLocaleString()}</td>
                      </tr>)}</tbody>
                    </table>
                  </div>
                  <div className="pagination">
                    <button type="button" disabled={page === 0} onClick={() => setTablePage(0)}>First</button>
                    <button type="button" disabled={page === 0} onClick={() => setTablePage(page - 1)}>Previous</button>
                    <span>Page {page + 1} of {pageCount}</span>
                    <button type="button" disabled={page === pageCount - 1} onClick={() => setTablePage(page + 1)}>Next</button>
                    <button type="button" disabled={page === pageCount - 1} onClick={() => setTablePage(pageCount - 1)}>Last</button>
                  </div>
                </details>
              )}
            </>
          )}
        </main>
        {layout === "grid" && <GridLayout api={API} />}

        <AnalyticsPanel
          ticker={ticker} currency={currency} forecastData={forecastData} forecastError={forecastError} days={forecastOptions.days}
          forecastInput={forecastInput} onForecastInput={setForecastInput} onForecastSubmit={updateForecast}
          signals={historyReady ? signals : []} stats={historyReady ? stats : null} historyReady={historyReady}
        />
      </div>
      <PaperTradingDrawer api={API} ticker={ticker} price={currentPrice} currency={currency} quotes={quotes} />
      <OptionChain api={API} ticker={ticker} price={currentPrice} currency={currency} />
      {scalper && <ScalperHud ticker={ticker} price={currentPrice} currency={currency} paused={layout === "grid"} />}
    </div>
  );
}

/**
 * Splash -> Auth Gate -> Terminal.
 * The terminal (all of its state, effects and DOM) lives in <Terminal /> and is only mounted once
 * AuthGate has a verified session, so signed-out visitors can never see a flash of the dashboard.
 */
function App() {
  const [splash, setSplash] = useState(() => {
    try { return sessionStorage.getItem(SPLASH_KEY) !== "1"; } catch { return true; }
  });
  const hideSplash = useCallback(() => {
    setSplash(false);
    try { sessionStorage.setItem(SPLASH_KEY, "1"); } catch { /* storage unavailable */ }
  }, []);
  return (
    <AuthGate splash={splash} splashNode={<SplashScreen onDone={hideSplash} />}>
      <Terminal />
    </AuthGate>
  );
}

export default App;
