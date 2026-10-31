import { useEffect, useMemo, useState } from "react";
import StockSelector from "../components/StockSelector.jsx";
import { formatNumber, formatPrice } from "../chart/chartData.js";
import { formatPercent } from "../chart/signals.js";
import MiniChart from "./MiniChart.jsx";
import { GRID_TIMEFRAMES, paneCandles, paneLabel, paneRequest, paneStats, sanitizeSymbol } from "./gridLogic.js";

/**
 * One independent cell of the grid: its own symbol box, timeframe switch, data request and chart. It reads nothing from
 * the main chart and reports only its own symbol/timeframe changes upward, so no pane can affect another pane.
 */
export default function GridPane({ api, pane, onChange }) {
  const { symbol, timeframe } = pane;
  const [draft, setDraft] = useState(symbol);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);

  const request = useMemo(() => paneRequest(symbol, timeframe), [symbol, timeframe]);
  const resultKey = `${request.key}|${retry}`;

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`${api}${request.path}`, { signal: controller.signal });
        let data = null;
        try { data = await response.json(); } catch { /* non-JSON error body */ }
        if (controller.signal.aborted) return;
        if (!response.ok) setResult({ key: resultKey, error: typeof data?.detail === "string" ? data.detail : "Unable to load this symbol." });
        else if (!data) setResult({ key: resultKey, error: "The server returned an unreadable response." });
        else setResult({ key: resultKey, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({ key: resultKey, error: error?.message ? "The market data server could not be reached." : "Unable to load this symbol." });
      }
    })();
    return () => controller.abort();
  }, [api, request, resultKey]);

  // Only results for the symbol/timeframe on screen are used, so a slow earlier request can never repaint the pane.
  const ready = result?.key === resultKey;
  const data = ready ? result.data : null;
  const error = ready ? result.error : "";
  const candles = useMemo(() => paneCandles(request, data), [request, data]);
  const stats = useMemo(() => paneStats(candles, request.intraday), [candles, request.intraday]);
  const currency = data?.currency;
  const tone = stats?.change == null ? "flat" : stats.change >= 0 ? "up" : "down";

  function applySymbol(raw) {
    const next = sanitizeSymbol(raw);
    if (!next) { setNotice("Enter a valid symbol, for example TCS.NS or ^NSEI."); return; }
    setNotice("");
    setDraft(next);
    if (next !== symbol) onChange({ symbol: next });
  }

  function submit(event) {
    event.preventDefault();
    applySymbol(draft);
  }

  let body;
  if (error) {
    body = <div className="gl-state gl-state--error" role="alert">{error}<button type="button" className="gl-retry" onClick={() => setRetry((count) => count + 1)}>Retry</button></div>;
  } else if (!ready) {
    body = <div className="gl-state" role="status">Loading {paneLabel(symbol)}...</div>;
  } else if (!candles.length) {
    body = <div className="gl-state">No candles were returned for {paneLabel(symbol)} at {timeframe}.</div>;
  } else {
    body = <MiniChart candles={candles} currency={currency} intraday={request.intraday} label={`${paneLabel(symbol)} ${timeframe} candlestick chart`} />;
  }

  return (
    <article className="gl-pane" aria-label={`${paneLabel(symbol)} chart pane`}>
      <header className="gl-paneHead">
        <div className="gl-quote">
          <strong className="gl-name">{paneLabel(symbol)}</strong>
          {stats && <span className="gl-price">{formatPrice(stats.price, currency)}</span>}
          {stats && stats.changePercent != null && (
            <span className={`gl-badge gl-badge--${tone}`}
              title={request.intraday ? "Change versus the first bar on screen" : "Change of the latest daily bar versus the previous one"}>
              {formatPercent(stats.changePercent)}
            </span>
          )}
          {stats && stats.change != null && <span className="gl-abs">{`${stats.change >= 0 ? "+" : ""}${formatNumber(stats.change, currency)}`}</span>}
        </div>
        <div className="gl-tools">
          <div className="gl-seg" role="group" aria-label={`${paneLabel(symbol)} timeframe`}>
            {GRID_TIMEFRAMES.map(({ key, label }) => (
              <button type="button" key={key} aria-pressed={timeframe === key} onClick={() => onChange({ timeframe: key })}>{label}</button>
            ))}
          </div>
          <button type="button" className="gl-icon" aria-label={`Reload ${paneLabel(symbol)}`} title="Reload this pane" onClick={() => setRetry((count) => count + 1)}>↻</button>
        </div>
      </header>
      <form className="gl-symbolForm" onSubmit={submit}>
        <StockSelector api={api} market="" value={draft} onChange={(value) => { setDraft(value); setNotice(""); }}
          onPick={(item) => applySymbol(item.symbol)} placeholder="Symbol, e.g. TCS.NS" />
        <button type="submit" className="gl-go">Load</button>
      </form>
      {notice && <p className="gl-notice" role="alert">{notice}</p>}
      <div className="gl-body">{body}</div>
    </article>
  );
}
