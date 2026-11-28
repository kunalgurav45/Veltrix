import { useState } from "react";
import { formatPrice } from "../chart/chartData.js";
import { formatPercent } from "../chart/signals.js";
import SymbolLogo from "../logos/SymbolLogo.jsx";
import { exchangeLabel as exchangeOf, priceDigits, resolveCurrency } from "../markets/index.js";

/**
 * Left sidebar. Prices are the latest daily close and its change versus the
 * previous close, taken from the existing /stock endpoint. They are not live ticks.
 */
export default function Watchlist({ symbols, quotes, refresh, active, onSelect, onRemove, onRefresh }) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toUpperCase();
  const shown = needle ? symbols.filter((symbol) => symbol.includes(needle)) : symbols;

  return (
    <aside className="watchlist panel" aria-label="Watchlist">
      <div className="panelHead">
        <h2>Watchlist <span className="count">{symbols.length}</span></h2>
        <button type="button" className="iconBtn" onClick={onRefresh} aria-label="Refresh watchlist prices" title="Refresh prices">↻</button>
      </div>
      <input className="filterInput" type="search" aria-label="Filter watchlist" placeholder="Filter watchlist"
        autoComplete="off" value={filter} onChange={(event) => setFilter(event.target.value)} />
      {symbols.length === 0 && <p className="panelNote">Your watchlist is empty. Search for a symbol, then use the ☆ button above the chart to add it.</p>}
      {symbols.length > 0 && shown.length === 0 && <p className="panelNote">No watchlist symbol matches “{filter.trim()}”.</p>}
      <ul className="wlList">
        {shown.map((symbol) => {
          const quote = quotes[symbol];
          const loading = !quote || quote.refresh !== refresh;
          const failed = Boolean(quote?.error);
          const percent = quote?.percent;
          const tone = failed || percent == null ? "flat" : percent >= 0 ? "up" : "down";
          return (
            <li key={symbol} className={`wlRow${symbol === active ? " wlRow--active" : ""}`}>
              <button type="button" className="wlSelect" onClick={() => onSelect(symbol)}
                aria-current={symbol === active ? "true" : undefined} title={failed ? quote.error : `Open ${symbol}`}>
                <SymbolLogo symbol={symbol} size="sm" />
                <span className="wlSymbol"><strong>{symbol}</strong><small>{exchangeOf(symbol)}</small></span>
                <span className="wlQuote" aria-busy={loading && !quote?.price}>
                  <span className="wlPrice">{failed ? "—" : quote?.price != null ? formatPrice(quote.price, resolveCurrency(symbol, quote.currency), priceDigits(quote.price)) : "…"}</span>
                  <span className={`badge badge--${tone}`}>{failed ? "n/a" : percent != null ? formatPercent(percent) : "…"}</span>
                </span>
              </button>
              <button type="button" className="wlRemove" onClick={() => onRemove(symbol)} aria-label={`Remove ${symbol} from watchlist`} title="Remove">×</button>
            </li>
          );
        })}
      </ul>
      <p className="panelFoot">Latest daily close and change vs the previous close. Yahoo Finance data is unofficial and may be delayed; it is not a real-time feed.</p>
    </aside>
  );
}
