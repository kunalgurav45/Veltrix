import { useEffect, useState } from "react";
import { formatPrice } from "../chart/chartData.js";
import { PRODUCTS, positionMetrics } from "./paperLogic.js";
import usePaperTrading from "./usePaperTrading.js";
import PortfolioAnalytics from "./PortfolioAnalytics.jsx";
import useScalperBridge from "../scalper/useScalperBridge.js";
import "./paper.css";

const inr = (value) => formatPrice(value, "INR");
const tone = (value) => (value == null ? "" : value >= 0 ? "pt-up" : "pt-down");
const signed = (value) => (value == null ? "--" : `${value >= 0 ? "+" : ""}${inr(value)}`);
const TABS = [["MIS", "Positions"], ["CNC", "Holdings"], ["ORDERS", "Orders"], ["HISTORY", "History"]];
const ORDER_TYPES = [["MARKET", "Market"], ["LIMIT", "Limit"], ["GTT", "GTT"]];

/** Lets a long symbol such as HDFCBANK.NS wrap before the exchange suffix instead of mid-word in a narrow column. */
function SymbolName({ symbol }) {
  const dot = symbol.indexOf(".");
  return dot > 0 ? <>{symbol.slice(0, dot)}<wbr />{symbol.slice(dot)}</> : symbol;
}

/**
 * Self-contained Paper Trading drawer. Props come straight from App state:
 *  ticker (active symbol), price (live/latest price), currency, api (backend base URL), quotes (watchlist quotes).
 */
export default function PaperTradingDrawer({ api, ticker, price, currency, quotes }) {
  const { state, summary, priceFor, buy, placeOrder, cancel, close, reset, setState } = usePaperTrading({ api, activeSymbol: ticker, activePrice: price, quotes });
  useScalperBridge({ state, setState, priceFor, ticker, currency }); // lets Scalper mode trade through this same wallet
  const [open, setOpen] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [qty, setQty] = useState("1");
  const [product, setProduct] = useState("MIS");
  const [orderType, setOrderType] = useState("MARKET");
  // The typed limit/trigger price belongs to one stock: it reads as empty once another stock is selected.
  const [priceDraft, setPriceDraft] = useState({ ticker: "", value: "" });
  const priceInput = priceDraft.ticker === ticker ? priceDraft.value : "";
  const setPriceInput = (value) => setPriceDraft({ ticker, value });
  const [tab, setTab] = useState("MIS");
  const [message, setMessage] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  // Quantity typed in each position row's exit box, keyed by symbol|product. A row with no entry exits its full quantity.
  const [exitDraft, setExitDraft] = useState({});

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
  const pending = orderType !== "MARKET";
  const orderPrice = pending ? Number(priceInput) : ltp;
  const validOrderPrice = Number.isFinite(orderPrice) && orderPrice > 0 && (!pending || priceInput.trim() !== "");
  const estCost = validQty && validOrderPrice ? quantity * orderPrice : null;

  function chooseOrderType(key) {
    setOrderType(key);
    setPriceInput(key !== "MARKET" && hasPrice ? ltp.toFixed(2) : "");
  }

  function submit(event) {
    event.preventDefault();
    if (!pending) {
      const result = buy({ symbol: ticker, product, qty: quantity, price: ltp });
      setMessage(result.error ? { bad: true, text: result.error } : { text: `Bought ${quantity} ${ticker} (${product}) at ${inr(ltp)}.` });
      if (!result.error) setTab(product);
      return;
    }
    const result = placeOrder({ symbol: ticker, product, qty: quantity, type: orderType, price: orderPrice, ref: ltp });
    if (result.error) { setMessage({ bad: true, text: result.error }); return; }
    if (result.filled) {
      setMessage({ text: `Limit price already met: bought ${quantity} ${ticker} (${product}) at ${inr(ltp)}.` });
      setTab(product);
    } else {
      setMessage({ text: orderType === "LIMIT"
        ? `Limit order placed: buy ${quantity} ${ticker} at ${inr(orderPrice)} or lower.`
        : `GTT created: buys ${quantity} ${ticker} when the price ${orderPrice < ltp ? "falls to" : "rises to"} ${inr(orderPrice)}.` });
      setTab("ORDERS");
    }
  }

  function cancelPending(order) {
    const result = cancel(order.id);
    setMessage(result.error ? { bad: true, text: result.error } : { text: `Cancelled ${order.type} order for ${order.symbol}.` });
  }

  const legKey = (position) => `${position.symbol}|${position.product}`;
  const exitValue = (position) => exitDraft[legKey(position)] ?? String(position.qty);
  const isValidExit = (position) => {
    const exitQty = Number(exitValue(position));
    return Number.isInteger(exitQty) && exitQty >= 1 && exitQty <= position.qty;
  };

  // Typing more than the held quantity snaps back to the held quantity, so an over-exit can never be submitted.
  function changeExitQty(position, raw) {
    const next = raw !== "" && Number(raw) > position.qty ? String(position.qty) : raw;
    setExitDraft((current) => ({ ...current, [legKey(position)]: next }));
  }

  function squareOffPosition(position) {
    if (!isValidExit(position)) {
      setMessage({ bad: true, text: `Enter an exit quantity between 1 and ${position.qty}.` });
      return;
    }
    const result = close({
      symbol: position.symbol, product: position.product, price: priceFor(position.symbol), qty: Number(exitValue(position)),
    });
    if (result.error) { setMessage({ bad: true, text: result.error }); return; }
    setExitDraft((current) => {
      const next = { ...current };
      delete next[legKey(position)];
      return next;
    });
    setMessage({ text: result.remaining > 0
      ? `Sold ${result.qty} of ${position.qty} ${position.symbol}: realised ${signed(result.pnl)}; ${result.remaining} still open.`
      : `Squared off ${position.symbol}: realised ${signed(result.pnl)}.` });
  }

  const rows = state.positions.filter((p) => p.product === tab);
  const legCount = (key) => (key === "ORDERS" ? state.orders.length : state.positions.filter((p) => p.product === key).length);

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
        <button type="button" className="pt-analyticsBtn" onClick={() => setAnalyticsOpen(true)}>Analytics</button>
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
          <div className="pt-toggle pt-toggle--3" role="group" aria-label="Order type">
            {ORDER_TYPES.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={orderType === key} onClick={() => chooseOrderType(key)}>
                {label}<small>{key === "MARKET" ? "At LTP" : key === "LIMIT" ? "Price or better" : "Trigger"}</small>
              </button>
            ))}
          </div>
          {pending && (
            <label className="pt-qty">
              <span className="pt-label">{orderType === "LIMIT" ? "Limit price" : "Trigger price"}</span>
              <input type="number" min="0" step="0.05" inputMode="decimal" value={priceInput} onChange={(event) => setPriceInput(event.target.value)} />
            </label>
          )}
          <label className="pt-qty">
            <span className="pt-label">Quantity</span>
            <input type="number" min="1" step="1" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value)} />
          </label>
          <div className="pt-est"><span>{pending ? "Required if it fires" : "Approx. required"}</span><strong>{estCost == null ? "--" : inr(estCost)}</strong></div>
          <button type="submit" className="pt-buy" disabled={Boolean(blocked) || !validQty || !validOrderPrice}>
            {orderType === "MARKET" ? `BUY ${ticker}` : orderType === "LIMIT" ? "PLACE LIMIT BUY" : "CREATE GTT"}
          </button>
          {blocked && <p className="pt-note">{blocked}</p>}
          {pending && <p className="pt-note">{orderType === "LIMIT"
            ? "Buys when the price is at or below your limit, at the price seen then."
            : "Buys when the price reaches the trigger, from the side it is on now, at the price seen then."} Orders are checked only while VELTRIX is open, against delayed prices. No funds are held.</p>}
          {message && <p className={message.bad ? "pt-msg pt-msg--bad" : "pt-msg"} role="status">{message.text}</p>}
        </form>

        <div className="pt-tabs" role="tablist">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {label}{key !== "HISTORY" && <span>{legCount(key)}</span>}
            </button>
          ))}
        </div>

        {tab === "ORDERS" ? (
          state.orders.length === 0 ? <p className="pt-empty">No pending orders.</p> : (
            <div className="pt-scroll"><table className="pt-table">
              <thead><tr><th>Order</th><th>Trigger</th><th>LTP</th><th><span className="pt-sr">Action</span></th></tr></thead>
              <tbody>{state.orders.map((order) => {
                const live = priceFor(order.symbol);
                return (
                  <tr key={order.id}>
                    <td><b>{order.symbol}</b><small>BUY {order.qty} × {order.product}</small></td>
                    <td>{order.type === "LIMIT" ? "≤ " : order.dir === "down" ? "↓ " : "↑ "}{inr(order.price)}<small>{order.type}</small></td>
                    <td>{live ? inr(live) : "--"}</td>
                    <td><button type="button" className="pt-square" onClick={() => cancelPending(order)}>Cancel</button></td>
                  </tr>);
              })}</tbody>
            </table></div>
          )
        ) : tab === "HISTORY" ? (
          state.trades.length === 0 ? <p className="pt-empty">No trades yet.</p> : (
            <div className="pt-scroll"><table className="pt-table">
              <thead><tr><th>Trade</th><th>Qty</th><th>Price</th><th>P&amp;L</th></tr></thead>
              <tbody>{state.trades.map((trade) => (
                <tr key={trade.id}>
                  <td><b className={trade.side === "BUY" ? "pt-up" : "pt-down"}>{trade.side}</b> {trade.symbol}<small>{trade.product}{trade.via && trade.via !== "MARKET" ? ` · ${trade.via}` : ""}{trade.side === "REJECTED" ? " · insufficient funds" : ""} · {new Date(trade.time).toLocaleString("en-IN")}</small></td>
                  <td>{trade.qty}</td><td>{inr(trade.price)}</td>
                  <td className={tone(trade.pnl)}>{trade.pnl == null ? "--" : signed(trade.pnl)}</td>
                </tr>))}</tbody>
            </table></div>
          )
        ) : rows.length === 0 ? <p className="pt-empty">No open {tab === "MIS" ? "intraday positions" : "holdings"}.</p> : (
          <div className="pt-scroll"><table className="pt-table pt-table--pos">
            <thead><tr><th>Instrument</th><th>Avg / LTP</th><th>Invested</th><th>P&amp;L</th><th><span className="pt-sr">Action</span></th></tr></thead>
            <tbody>{rows.map((position) => {
              const live = priceFor(position.symbol);
              const m = positionMetrics(position, live);
              const validExit = isValidExit(position);
              return (
                <tr key={`${position.symbol}|${position.product}`}>
                  <td><b><SymbolName symbol={position.symbol} /></b><small>{position.qty} × {position.product}</small></td>
                  <td>{inr(position.avg)}<small>{live ? inr(live) : "--"}</small></td>
                  <td>{inr(m.invested)}</td>
                  <td className={tone(m.pnl)}>{signed(m.pnl)}<small>{m.pnlPercent == null ? "" : `${m.pnlPercent >= 0 ? "+" : ""}${m.pnlPercent.toFixed(2)}%`}</small></td>
                  <td className="pt-actionCell">
                    <div className="pt-exit">
                      <input type="number" className="pt-exitQty" min="1" max={position.qty} step="1" inputMode="numeric"
                        value={exitValue(position)} onChange={(event) => changeExitQty(position, event.target.value)}
                        aria-label={`Quantity to exit for ${position.symbol}`} aria-invalid={!validExit} title={`Quantity to exit (max ${position.qty})`} />
                      <button type="button" className="pt-square" disabled={!live || !validExit} onClick={() => squareOffPosition(position)}
                        title={!live ? "Waiting for a live price" : validExit ? undefined : `Enter 1 to ${position.qty}`}>Square Off</button>
                    </div>
                  </td>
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
      {analyticsOpen && <PortfolioAnalytics state={state} summary={summary} onClose={() => setAnalyticsOpen(false)} />}
    </aside>
  );
}
