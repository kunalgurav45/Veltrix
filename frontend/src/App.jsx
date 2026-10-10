import { useEffect, useState } from "react";
import { Brush, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import "./App.css";

const API = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const PERIODS = [["1mo", "1 month"], ["3mo", "3 months"], ["6mo", "6 months"],
  ["1y", "1 year"], ["5y", "5 years"], ["max", "All history"], ["custom", "Custom dates"]];

async function fetchData(path, signal) {
  const response = await fetch(`${API}${path}`, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Unable to load this stock. Please try again.");
  return data;
}

function rangeStart(lastDate, period) {
  const months = { "1mo": 1, "3mo": 3, "6mo": 6, "1y": 12, "5y": 60 }[period];
  if (!months || !lastDate) return "";
  const date = new Date(`${lastDate}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function App() {
  const [tickerInput, setTickerInput] = useState("");
  const [market, setMarket] = useState("");
  const [request, setRequest] = useState(null);
  const [historyResult, setHistoryResult] = useState(null);
  const [forecastInput, setForecastInput] = useState("7");
  const [forecastOptions, setForecastOptions] = useState({ days: 7 });
  const [forecastResult, setForecastResult] = useState(null);
  const [quote, setQuote] = useState(null);
  const [period, setPeriod] = useState("3mo");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showForecast, setShowForecast] = useState(true);
  const [tablePage, setTablePage] = useState(0);
  const ticker = request?.ticker || "";
  const historyReady = Boolean(request && historyResult?.request === request);
  const forecastReady = Boolean(request && forecastResult?.request === request && forecastResult?.options === forecastOptions);
  const historyData = historyReady ? historyResult.data : null;
  const forecastData = forecastReady ? forecastResult.data : null;
  const historyError = historyReady ? historyResult.error : "";
  const forecastError = forecastReady ? forecastResult.error : "";
  const history = historyData?.history || [];
  const currentPrice = quote?.request === request ? quote?.price : historyData?.latest_price;
  const currency = historyData?.currency;

  // Associate results with the submitted ticker/settings so stale results stay hidden.
  useEffect(() => {
    if (!request) return;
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
    if (!request) return;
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

  useEffect(() => {
    if (!request || !historyData) return;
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

  function searchStock(event) {
    event.preventDefault();
    let symbol = tickerInput.trim().toUpperCase();
    if (!symbol) return;
    if (market && !symbol.includes(".")) symbol += market;
    setRequest({ ticker: symbol });
    setStartDate("");
    setEndDate("");
    setPeriod("3mo");
    setTablePage(0);
  }

  function updateForecast(event) {
    event.preventDefault();
    const days = Number(forecastInput);
    if (Number.isInteger(days) && days >= 1 && days <= 30) setForecastOptions({ days });
  }

  function money(value) {
    if (!Number.isFinite(Number(value)) || value == null) return "--";
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      ...(currency ? { style: "currency", currency } : {}),
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(value);
  }

  const firstDate = history[0]?.date || "";
  const lastDate = history.at(-1)?.date || "";
  const from = period === "custom" ? startDate || firstDate : rangeStart(lastDate, period);
  const to = period === "custom" ? endDate || lastDate : lastDate;
  const invalidRange = Boolean(from && to && from > to);
  const visibleHistory = invalidRange ? [] : history.filter((row) => (!from || row.date >= from) && row.date <= to);
  const includesLatest = Boolean(lastDate && visibleHistory.at(-1)?.date === lastDate);
  const plotForecast = showForecast && includesLatest && Boolean(forecastData);
  const chartData = visibleHistory.map((row, index) => ({
    date: row.date, actual: row.close,
    predicted: plotForecast && index === visibleHistory.length - 1 ? row.close : null,
  }));
  if (plotForecast) chartData.push(...forecastData.predictions.map((row) => ({
    date: row.date, actual: null, predicted: row.predicted,
  })));
  const pageCount = Math.max(1, Math.ceil(visibleHistory.length / 50));
  const page = Math.min(tablePage, pageCount - 1);

  function downloadHistory() {
    const rows = ["Date,Open,High,Low,Close,Volume,Currency", ...visibleHistory.map((row) =>
      [row.date, row.open, row.high, row.low, row.close, row.volume, currency || ""].join(","))];
    const url = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${ticker.replace(/[^A-Z0-9.-]/g, "_")}-${visibleHistory[0].date}-${visibleHistory.at(-1).date}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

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
          <input aria-label="Stock ticker" autoComplete="off" required list="stock-examples"
            value={tickerInput} onChange={(event) => setTickerInput(event.target.value)}
            placeholder={market ? "RELIANCE, TCS, INFY..." : "AAPL, RELIANCE.NS, TCS.BO..."} />
          <datalist id="stock-examples">
            {(market ? ["RELIANCE", "TCS", "INFY", "HDFCBANK", "SBIN"] : ["AAPL", "MSFT", "TSLA", "RELIANCE.NS", "TCS.NS", "INFY.BO"]).map((symbol) => <option key={symbol} value={symbol} />)}
          </datalist>
          <button type="submit">Search</button>
        </form>

        {ticker && <>
          <section className="cards" aria-label="Stock summary">
            <div className="card"><span>Stock</span><strong>{ticker}</strong></div>
            <div className="card"><span>Latest available price {currency && `(${currency})`}</span><strong>{money(currentPrice)}</strong></div>
            <div className="card">
              <span>{forecastOptions.days}-weekday forecast</span>
              <strong className={forecastData?.predicted_change_percent >= 0 ? "positive" : "negative"}>
                {forecastData ? `${forecastData.predicted_change_percent >= 0 ? "+" : ""}${forecastData.predicted_change_percent}%` : "--"}
              </strong>
              <small>Change from the latest daily close</small>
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

          <section className="chartCard">
            <div className="chartHeader">
              <h2>Price history & prediction</h2>
              <p>{historyData ? `Available history: ${firstDate} to ${lastDate}` : "Loading available history..."}</p>
            </div>
            <div className="periods" aria-label="History period">
              {PERIODS.map(([value, label]) => <button type="button" key={value} aria-pressed={period === value}
                onClick={() => { setPeriod(value); setTablePage(0); }}>{label}</button>)}
            </div>
            {period === "custom" && <div className="toolbar dateControls">
              <label>From<input aria-label="History start date" type="date" min={firstDate} max={lastDate}
                value={startDate || firstDate} onChange={(event) => { setStartDate(event.target.value); setTablePage(0); }} /></label>
              <label>To<input aria-label="History end date" type="date" min={startDate || firstDate} max={lastDate}
                value={endDate || lastDate} onChange={(event) => { setEndDate(event.target.value); setTablePage(0); }} /></label>
            </div>}
            <div className="chartTools">
              <label className="checkbox"><input type="checkbox" checked={showForecast}
                onChange={(event) => setShowForecast(event.target.checked)} /> Show forecast on chart</label>
              <button type="button" disabled={!visibleHistory.length} onClick={downloadHistory}>Download history CSV</button>
            </div>
            {historyError ? <div className="error" role="alert">{historyError} Search again to retry.</div>
              : !historyReady ? <div className="loading" role="status">Loading market history...</div>
              : invalidRange ? <div className="error" role="alert">The start date must be on or before the end date.</div>
              : !visibleHistory.length ? <div className="loading">No trading data in this date range. Choose different dates.</div>
              : <>
                <p className="muted rangeSummary">{visibleHistory[0].date} to {visibleHistory.at(-1).date} · {visibleHistory.length.toLocaleString()} daily records{currency && ` · ${currency}`}</p>
                {showForecast && !includesLatest && <p className="muted">To see the forecast on the chart, choose a range that includes the latest available trading date ({lastDate}).</p>}
                <div className="chart">
                  <ResponsiveContainer width="100%" height={430}>
                    <LineChart key={`${ticker}-${period}-${from}-${to}-${plotForecast}-${forecastData?.days}`} data={chartData} margin={{ top: 15, right: 15, left: 15, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#293044" />
                      <XAxis dataKey="date" minTickGap={40} />
                      <YAxis width={85} domain={["auto", "auto"]} tickFormatter={(value) => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { notation: "compact" }).format(value)} />
                      <Tooltip formatter={(value) => money(value)} contentStyle={{ background: "#101522", borderColor: "#293044", color: "#fff" }} />
                      <Legend />
                      <Line type="monotone" dataKey="actual" name="Historical close" stroke="#22c55e" strokeWidth={2} dot={false} isAnimationActive={false} />
                      {plotForecast && <Line type="monotone" dataKey="predicted" name="Prediction" stroke="#a855f7" strokeWidth={3} strokeDasharray="8 5" dot={false} isAnimationActive={false} />}
                      <Brush dataKey="date" height={28} stroke="#8992a7" fill="#101522" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <p className="muted">Drag the handles below the chart to zoom. All history shows the earliest records available from Yahoo Finance, which may begin after listing. Historical prices are adjusted for splits and dividends.</p>
                <details className="historyTable">
                  <summary>View daily price history ({visibleHistory.length.toLocaleString()} records)</summary>
                  <div className="tableScroll">
                    <table>
                      <caption>Selected history {currency && `(${currency})`} · oldest first</caption>
                      <thead><tr>{["Date", "Open", "High", "Low", "Close", "Volume"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
                      <tbody>{visibleHistory.slice(page * 50, (page + 1) * 50).map((row) => <tr key={row.date}>
                        <td>{row.date}</td>{["open", "high", "low", "close"].map((field) => <td key={field}>{money(row[field])}</td>)}<td>{row.volume.toLocaleString()}</td>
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
              </>}
          </section>
          <div className="warning">Prediction is experimental and educational. Stock prices cannot be predicted reliably from past prices alone. Do not use this application as financial advice.</div>
        </>}
      </div>
    </div>
  );
}

export default App;
