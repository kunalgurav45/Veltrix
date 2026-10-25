/**
 * Pure paper-trading logic (no React, no browser APIs) so it can be unit tested.
 * All money is in INR. No brokerage, taxes, slippage or leverage are modelled.
 */
export const STARTING_BALANCE = 100000;
export const STORAGE_KEY = "veltrixPaperTrading_v1";
export const PRODUCTS = ["MIS", "CNC"];
const MAX_TRADES = 50;

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const round4 = (value) => Math.round((value + Number.EPSILON) * 10000) / 10000;

export const initialState = () => ({ cash: STARTING_BALANCE, realized: 0, positions: [], trades: [] });

/** Parse stored JSON defensively; anything malformed falls back to a fresh wallet. */
export function parseState(raw) {
  try {
    const data = JSON.parse(raw);
    if (!data || !isNum(data.cash) || data.cash < 0) return initialState();
    const positions = Array.isArray(data.positions) ? data.positions.filter((p) => p
      && typeof p.symbol === "string" && PRODUCTS.includes(p.product)
      && Number.isInteger(p.qty) && p.qty > 0 && isNum(p.avg) && p.avg > 0) : [];
    const trades = Array.isArray(data.trades) ? data.trades.filter((t) => t
      && typeof t.symbol === "string" && isNum(t.price) && Number.isInteger(t.qty)).slice(0, MAX_TRADES) : [];
    return { cash: round2(data.cash), realized: isNum(data.realized) ? round2(data.realized) : 0, positions, trades };
  } catch {
    return initialState();
  }
}

const sameLeg = (p, symbol, product) => p.symbol === symbol && p.product === product;

/** BUY at `price`. Returns { state } or { error }. Buying more of the same symbol/product averages the price. */
export function placeBuy(state, { symbol, product, qty, price, now = Date.now() }) {
  if (!symbol) return { error: "Select a stock first." };
  if (!PRODUCTS.includes(product)) return { error: "Choose MIS or CNC." };
  if (!Number.isInteger(qty) || qty < 1) return { error: "Quantity must be a whole number of at least 1." };
  if (!isNum(price) || price <= 0) return { error: "No usable price is available for this stock yet." };
  const cost = round2(qty * price);
  if (cost > state.cash) return { error: "Insufficient virtual funds for this order." };
  const existing = state.positions.find((p) => sameLeg(p, symbol, product));
  const positions = existing
    ? state.positions.map((p) => (p === existing
      ? { ...p, qty: p.qty + qty, avg: round4((p.qty * p.avg + qty * price) / (p.qty + qty)) } : p))
    : [...state.positions, { symbol, product, qty, avg: round4(price) }];
  const trade = { id: `${now}-${symbol}-B`, time: now, symbol, product, side: "BUY", qty, price: round4(price), pnl: null };
  return { state: { ...state, cash: round2(state.cash - cost), positions, trades: [trade, ...state.trades].slice(0, MAX_TRADES) } };
}

/** Close the whole position at `price`: cash goes up by the sale value and P&L is realised. */
export function squareOff(state, { symbol, product, price, now = Date.now() }) {
  const position = state.positions.find((p) => sameLeg(p, symbol, product));
  if (!position) return { error: "Position not found." };
  if (!isNum(price) || price <= 0) return { error: "No live price is available to square off this position." };
  const proceeds = round2(position.qty * price);
  const pnl = round2((price - position.avg) * position.qty);
  const trade = { id: `${now}-${symbol}-S`, time: now, symbol, product, side: "SELL", qty: position.qty, price: round4(price), pnl };
  return {
    state: {
      cash: round2(state.cash + proceeds), realized: round2(state.realized + pnl),
      positions: state.positions.filter((p) => p !== position), trades: [trade, ...state.trades].slice(0, MAX_TRADES),
    },
    pnl,
  };
}

/** Per-position numbers. `ltp` may be missing; value/P&L are then null instead of invented. */
export function positionMetrics(position, ltp) {
  const invested = round2(position.qty * position.avg);
  if (!isNum(ltp) || ltp <= 0) return { invested, value: null, pnl: null, pnlPercent: null };
  const value = round2(position.qty * ltp);
  const pnl = round2(value - invested);
  return { invested, value, pnl, pnlPercent: invested > 0 ? (pnl / invested) * 100 : null };
}

/** Wallet summary. Positions without a live price count at cost and are reported in `unpriced`. */
export function summarize(state, priceFor) {
  let invested = 0;
  let value = 0;
  let unrealized = 0;
  let unpriced = 0;
  for (const position of state.positions) {
    const m = positionMetrics(position, priceFor(position.symbol));
    invested += m.invested;
    if (m.value === null) { unpriced += 1; value += m.invested; } else { value += m.value; unrealized += m.pnl; }
  }
  return {
    invested: round2(invested), value: round2(value), unrealized: round2(unrealized), unpriced,
    realized: state.realized, totalPnl: round2(unrealized + state.realized), equity: round2(state.cash + value),
  };
}
