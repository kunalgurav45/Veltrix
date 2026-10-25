import { useEffect, useState } from "react";
import { formatPrice } from "../chart/chartData.js";
import { PRODUCTS, positionMetrics } from "./paperLogic.js";
import usePaperTrading from "./usePaperTrading.js";
import "./paper.css";

const inr = (value) => formatPrice(value, "INR");
const tone = (value) => (value == null ? "" : value >= 0 ? "pt-up" : "pt-down");
const signed = (value) => (value == null ? "--" : `${value >= 0 ? "+" : ""}${inr(value)}`);
const TABS = [["MIS", "Positions"], ["CNC", "Holdings"], ["HISTORY", "History"]];

/**
 * Self-contained Paper Trading drawer. Props come straight from App state:
 *  ticker (active symbol), price (live/latest price), currency, api (backend base URL), quotes (watchlist quotes).
 */
export default function PaperTradingDrawer({ api, ticker, price, currency, quotes }) {
  const { state, summary, priceFor, buy, close, reset } = usePaperTrading({ api, activeSymbol: ticker, activePrice: price, quotes });
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState("1");
  const [product, setProduct] = useState("MIS");
  const [tab, setTab] = useState("MIS");
  const [message, setMessage] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const ltp = Number(price);
  const hasPrice = Number.isFinite(ltp) && ltp > 0;
  const quantity = Number(qty);
  const validQty = Number.isInteger(quantity) && quantity >= 1;
  let blocked = "";
  if (!ticker) blocked = "Select a stock to place an order.";
  else if (currency !== "INR") blocked = currency ? `Paper wallet is in ₹; ${ticker} trades in ${currency}, so orders are limited to INR stocks.` : "Waiting for the stock's currency...";
  else if (!hasPrice) blocked = "Waiting for a price...";
  const estCost = validQty && hasPrice ? quantity * ltp : null;

  function submit(event) {
    event.preventDefault();
    const result = buy({ symbol: ticker, product, qty: quantity, price: ltp });
    setMessage(result.error ? { bad: true, text: result.error } : { text: `Bought ${quantity} ${ticker} (${product}) at ${inr(ltp)}.` });
    if (!result.error) setTab(product);
  }

  function squareOffPosition(position) {
    const result = close({ symbol: position.symbol, product: position.product });
    setMessage(result.error ? { bad: true, text: result.error }
      : { text: `Squared off ${position.symbol}: realised ${signed(result.pnl)}.` });
  }

  const rows = state.positions.filter((p) => p.product === tab);
  const legCount = (key) => state.positions.filter((p) => p.product === key).length;

  if (!open) {
    return (
      <button type="button" className="pt pt-fab" onClick={() => setOpen(true)} aria-label="Open paper trading">
        Paper Trading
        {state.positions.length > 0 && <span className="pt-fabCount">{state.positions.length}</span>}
      </button>
    );
  }

  return (
    <aside className="pt pt-drawer" role="dialog" aria-label="Paper trading and virtual portfolio">
      <header className="pt-head">
        <h2>Paper Trading</h2>
        <span className="pt-tag">Virtual</span>
        <button type="button" className="pt-close" onClick={() => setOpen(false)} aria-label="Close paper trading">✕</button>
      </header>

      <div className="pt-body">
        <section className="pt-wallet" aria-label="Virtual wallet">
          <div><span>Available cash</span><strong>{inr(state.cash)}</strong></div>
          <div><span>Invested</span><strong>{inr(summary.invested)}</strong></div>
          <div><span>Current value</span><strong>{inr(summary.value)}</strong></div>
          <div><span>Total P&amp;L</span><strong className={tone(summary.totalPnl)}>{signed(summary.totalPnl)}</strong></div>
        </section>
        {summary.unpriced > 0 && <p className="pt-note">{summary.unpriced} position(s) have no live price yet and are counted at cost.</p>}

        <form className="pt-order" onSubmit={submit} aria-label="Place order">
          <div className="pt-orderTop">
            <div><span className="pt-label">Instrument</span><strong className="pt-sym">{ticker || "--"}</strong></div>
            <div className="pt-right"><span className="pt-label">Price (delayed)</span><strong>{hasPrice ? inr(ltp) : "--"}</strong></div>
          </div>
          <div className="pt-toggle" role="group" aria-label="Product type">
            {PRODUCTS.map((key) => (
              <button key={key} type="button" aria-pressed={product === key} onClick={() => setProduct(key)}>
                {key}<small>{key === "MIS" ? "Intraday" : "Delivery"}</small>
              </button>
            ))}
          </div>
          <label className="pt-qty">
            <span className="pt-label">Quantity</span>
            <input type="number" min="1" step="1" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
          </label>
          <div className="pt-est"><span>Approx. required</span><strong>{estCost == null ? "--" : inr(estCost)}</strong></div>
          <button type="submit" className="pt-buy" disabled={Boolean(blocked) || !validQty}>BUY {ticker}</button>
          {blocked && <p className="pt-note">{blocked}</p>}
          {message && <p className={message.bad ? "pt-msg pt-msg--bad" : "pt-msg"} role="status">{message.text}</p>}
        </form>

        <div className="pt-tabs" role="tablist">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {label}{key !== "HISTORY" && <span>{legCount(key)}</span>}
            </button>
          ))}
        </div>

        {tab === "HISTORY" ? (
          state.trades.length === 0 ? <p className="pt-empty">No trades yet.</p> : (
            <div className="pt-scroll"><table className="pt-table">
              <thead><tr><th>Trade</th><th>Qty</th><th>Price</th><th>P&amp;L</th></tr></thead>
              <tbody>{state.trades.map((trade) => (
                <tr key={trade.id}>
                  <td><b className={trade.side === "BUY" ? "pt-up" : "pt-down"}>{trade.side}</b> {trade.symbol}<small>{trade.product} · {new Date(trade.time).toLocaleString("en-IN")}</small></td>
                  <td>{trade.qty}</td><td>{inr(trade.price)}</td>
                  <td className={tone(trade.pnl)}>{trade.pnl == null ? "--" : signed(trade.pnl)}</td>
                </tr>))}</tbody>
            </table></div>
          )
        ) : rows.length === 0 ? <p className="pt-empty">No open {tab === "MIS" ? "intraday positions" : "holdings"}.</p> : (
          <div className="pt-scroll"><table className="pt-table">
            <thead><tr><th>Instrument</th><th>Avg / LTP</th><th>Invested</th><th>P&amp;L</th><th><span className="pt-sr">Action</span></th></tr></thead>
            <tbody>{rows.map((position) => {
              const live = priceFor(position.symbol);
              const m = positionMetrics(position, live);
              return (
                <tr key={`${position.symbol}|${position.product}`}>
                  <td><b>{position.symbol}</b><small>{position.qty} × {position.product}</small></td>
                  <td>{inr(position.avg)}<small>{live ? inr(live) : "--"}</small></td>
                  <td>{inr(m.invested)}</td>
                  <td className={tone(m.pnl)}>{signed(m.pnl)}<small>{m.pnlPercent == null ? "" : `${m.pnlPercent >= 0 ? "+" : ""}${m.pnlPercent.toFixed(2)}%`}</small></td>
                  <td><button type="button" className="pt-square" disabled={!live} onClick={() => squareOffPosition(position)}
                    title={live ? undefined : "Waiting for a live price"}>Square Off</button></td>
                </tr>);
            })}</tbody>
          </table></div>
        )}

        <footer className="pt-foot">
          <p>Simulated trading with virtual money. Prices come from Yahoo Finance and may be delayed; no brokerage, taxes, slippage or leverage are applied, and MIS positions are not auto-squared-off. Not financial advice.</p>
          <button type="button" className="pt-reset" onClick={() => {
            if (!confirmReset) { setConfirmReset(true); return; }
            reset(); setConfirmReset(false); setMessage({ text: "Wallet reset to ₹1,00,000." });
          }} onBlur={() => setConfirmReset(false)}>{confirmReset ? "Click again to confirm reset" : "Reset wallet"}</button>
        </footer>
      </div>
    </aside>
  );
}
