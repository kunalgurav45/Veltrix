import { useEffect, useMemo, useState } from "react";
import StockSelector from "./components/StockSelector.jsx";
import TradingChart from "./components/TradingChart.jsx";
import {
  INDICATORS, RANGES, computeIndicators, forecastLineData, formatPrice, indicatorNotes, intradayViewStart,
  normalizeDailyCandles, normalizeIntradayCandles, resolveDailyRange, sliceIndicators,
} from "./chart/chartData.js";
import "./App.css";

const API = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const CHART_TYPES = [["candles", "Candles"], ["line", "Line"], ["area", "Area"]];

async function fetchData(path, signal) {
  const response = await fetch(`${API}${path}`, { signal });
  let data = null;
  try { data = await response.json(); } catch { /* non-JSON error page from a proxy */ }
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Unable to load this stock. Please try again.");
  if (!data) throw new Error("The server returned an unreadable response. Please try again.");
  return data;
}

function App() {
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
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showForecast, setShowForecast] = useState(true);
  const [tablePage, setTablePage] = useState(0);
  const [chartType, setChartType] = useState("candles");
  const [enabled, setEnabled] = useState({ volume: true });
  const [chartTheme, setChartTheme] = useState(() => {
    try { return localStorage.getItem("chartTheme") === "light" ? "light" : "dark"; } catch { return "dark"; }
  });
  const ticker = request?.ticker || "";
  const isIntraday = RANGES.find((range) => range.key === period)?.kind === "intraday";
  const historyReady = Boolean(request && historyResult?.request === request);
  const forecastReady = Boolean(request && forecastResult?.request === request && forecastResult?.options === forecastOptions);
  const intradayReady = Boolean(isIntraday && request && intradayResult?.request === request
    && intradayResult?.range === period && intradayResult?.retry === intradayRetry);
  const historyData = historyReady ? historyResult.data : null;
  const forecastData = forecastReady ? forecastResult.data : null;
  const intradayData = intradayReady ? intradayResult.data : null;
  const historyError = historyReady ? historyResult.error : "";
  const forecastError = forecastReady ? forecastResult.error : "";
  const intradayError = intradayReady ? intradayResult.error : "";
  const currentPrice = quote?.request === request ? quote?.price : historyData?.latest_price;
  const currency = historyData?.currency || intradayData?.currency;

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
    fetchData(`/intraday/${encodeURIComponent(request.ticker)}?range=${period}`, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setIntradayResult({ request, range: period, retry: intradayRetry, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIntradayResult({ request, range: period, retry: intradayRetry, error: error.message });
      });
    return () => controller.abort();
  }, [request, period, isIntraday, intradayRetry]);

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

  function submitSymbol(raw, { exact = false } = {}) {
    let symbol = raw.trim().toUpperCase();
    if (!symbol) return;
    if (!exact && market && !symbol.includes(".") && !symbol.startsWith("^")) symbol += market;
    setRequest({ ticker: symbol });
    setStartDate("");
    setEndDate("");
    setPeriod("3M");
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

  const money = (value) => formatPrice(value == null ? null : Number(value), currency);

  // Daily candles and their indicators are computed once over the FULL history, then
  // sliced, so a short range such as 1M still shows correctly warmed-up SMA 50 / MACD.
  const dailyCandles = useMemo(() => normalizeDailyCandles(historyData?.history), [historyData]);
  const dailyIndicators = useMemo(() => computeIndicators(dailyCandles), [dailyCandles]);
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
  const notes = indicatorNotes({
    enabled, candleCount: chartModel.allCandles.length, indicators: chartModel.allIndicators,
    visibleStart: chartModel.start, visibleEnd: chartModel.end, visibleCandles: visible,
  });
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

  return (
    <div className={`page${ticker ? "" : " page--search-only"}`}>
      <div className="container">
        {ticker && <header>
          <div>
            <p className="eyebrow">STOCK ANALYTICS</p>
            <h1>AI Stock Predictor</h1>
            <p className="subtitle">Explore price history and customize your forecast.</p>
          </div>
          <div className="liveBadge">US · NSE · BSE</div>
        </header>}

        <form className="search" onSubmit={searchStock}>
          <select aria-label="Stock market" value={market} onChange={(event) => setMarket(event.target.value)}>
            <option value="">US / Full ticker</option>
            <option value=".NS">India · NSE</option>
            <option value=".BO">India · BSE</option>
          </select>
          <StockSelector api={API} market={market} value={tickerInput} onChange={setTickerInput} onPick={pickInstrument}
            placeholder={market ? "Search RELIANCE, TCS, Infosys..." : "Search AAPL, Reliance, RELIANCE.NS..."} />
          <button type="submit">Search</button>
        </form>

        {ticker && <>
          <section className="cards" aria-label="Stock summary">
            <div className="card"><span>Stock</span><strong>{ticker}</strong></div>
            <div className="card"><span>Latest available price {currency && `(${currency})`}</span><strong>{money(currentPrice)}</strong></div>
            <div className="card">
              <span>{forecastOptions.days}-weekday forecast (estimate)</span>
              <strong className={forecastData?.predicted_change_percent >= 0 ? "positive" : "negative"}>
                {forecastData ? `${forecastData.predicted_change_percent >= 0 ? "+" : ""}${forecastData.predicted_change_percent}%` : "--"}
              </strong>
              <small>Estimated change from the latest daily close, not a guaranteed price</small>
            </div>
          </section>

          <section className="forecastControls" aria-label="Forecast settings">
            <form className="toolbar" onSubmit={updateForecast}>
              <label htmlFor="forecast-days">Forecast length (weekdays)
                <input id="forecast-days" type="number" min="1" max="30" step="1" required
                  value={forecastInput} onChange={(event) => setForecastInput(event.target.value)} />
              </label>
              <button type="submit">Update forecast</button>
            </form>
            <p className="muted">Choose 1–30 weekdays. Weekends are skipped; exchange holidays are not excluded.</p>
            {!forecastReady && <p role="status" className="muted">Generating {forecastOptions.days}-weekday forecast...</p>}
            {forecastError && <p role="alert" className="error">Forecast: {forecastError}</p>}
          </section>

          <section className="chartCard" data-theme={chartTheme}>
            <div className="chartHeader">
              <h2>Price chart & forecast estimate</h2>
              <p>{isIntraday ? "Intraday bars from the data provider" : historyData ? `Available history: ${firstDate} to ${lastDate}` : "Loading available history..."}</p>
            </div>
            <div className="periods" role="group" aria-label="Chart range">
              {RANGES.map(({ key, label }) => <button type="button" key={key} aria-pressed={period === key}
                onClick={() => { setPeriod(key); setTablePage(0); }}>{label}</button>)}
            </div>
            {period === "CUSTOM" && <div className="toolbar dateControls">
              <label>From<input aria-label="History start date" type="date" min={firstDate} max={lastDate}
                value={startDate || firstDate} onChange={(event) => { setStartDate(event.target.value); setTablePage(0); }} /></label>
              <label>To<input aria-label="History end date" type="date" min={startDate || firstDate} max={lastDate}
                value={endDate || lastDate} onChange={(event) => { setEndDate(event.target.value); setTablePage(0); }} /></label>
            </div>}
            <div className="chartToolbar">
              <div className="segmented" role="group" aria-label="Chart type">
                {CHART_TYPES.map(([key, label]) => <button type="button" key={key} aria-pressed={chartType === key}
                  onClick={() => setChartType(key)}>{label}</button>)}
              </div>
              <div className="indicatorChips" role="group" aria-label="Indicators">
                {INDICATORS.map(({ key, label }) => <label key={key} className="chip">
                  <input type="checkbox" checked={Boolean(enabled[key])}
                    onChange={() => setEnabled((current) => ({ ...current, [key]: !current[key] }))} />{label}</label>)}
              </div>
              <button type="button" className="themeToggle" aria-pressed={chartTheme === "light"} onClick={toggleTheme}>
                {chartTheme === "dark" ? "Light chart" : "Dark chart"}
              </button>
            </div>
            <div className="chartTools">
              <label className="checkbox"><input type="checkbox" checked={showForecast}
                onChange={(event) => setShowForecast(event.target.checked)} /> Show forecast estimate on chart</label>
              <button type="button" disabled={isIntraday || !visible.length} onClick={downloadHistory}
                title={isIntraday ? "CSV export is available for daily ranges (1M and longer)" : undefined}>Download history CSV</button>
            </div>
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
            {!isIntraday && historyReady && !historyError && !invalidRange && visible.length > 0 && (
              <details className="historyTable">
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
          </section>
          <div className="warning">Forecasts are estimates, not guaranteed future prices. The model is experimental and educational, and stock prices cannot be predicted reliably from past prices alone. Do not use this application as financial advice.</div>
        </>}
      </div>
    </div>
  );
}

export default App;
