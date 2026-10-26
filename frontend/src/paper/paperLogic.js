/**
 * Pure paper-trading logic (no React, no browser APIs) so it can be unit tested.
 * All money is in INR. No brokerage, taxes, slippage or leverage are modelled.
 */
export const STARTING_BALANCE = 100000;
export const STORAGE_KEY = "veltrixPaperTrading_v1";
export const PRODUCTS = ["MIS", "CNC"];
export const ORDER_TYPES = ["MARKET", "LIMIT", "GTT"];
const MAX_TRADES = 50;

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const round4 = (value) => Math.round((value + Number.EPSILON) * 10000) / 10000;

export const initialState = () => ({ cash: STARTING_BALANCE, realized: 0, positions: [], trades: [], orders: [] });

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
    const orders = Array.isArray(data.orders) ? data.orders.filter((o) => o
      && typeof o.id === "string" && typeof o.symbol === "string" && PRODUCTS.includes(o.product)
      && (o.type === "LIMIT" || o.type === "GTT") && (o.dir === "down" || o.dir === "up")
      && Number.isInteger(o.qty) && o.qty > 0 && isNum(o.price) && o.price > 0) : [];
    return { cash: round2(data.cash), realized: isNum(data.realized) ? round2(data.realized) : 0, positions, trades, orders };
  } catch {
    return initialState();
  }
}

const sameLeg = (p, symbol, product) => p.symbol === symbol && p.product === product;

/** BUY at `price`. Returns { state } or { error }. Buying more of the same symbol/product averages the price. */
export function placeBuy(state, { symbol, product, qty, price, now = Date.now(), via = "MARKET" }) {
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
  const trade = { id: `${now}-${symbol}-B`, time: now, symbol, product, side: "BUY", via, qty, price: round4(price), pnl: null };
  return { state: { ...state, cash: round2(state.cash - cost), positions, trades: [trade, ...state.trades].slice(0, MAX_TRADES) } };
}

/**
 * Sell `qty` shares of a position at `price` (omit `qty` to close the whole position). Cash goes up by the
 * sale value and P&L is realised on exactly the quantity sold, at the position's average price. Any
 * remaining quantity stays open with the same average; selling the full quantity removes the position.
 */
export function squareOff(state, { symbol, product, price, qty, now = Date.now() }) {
  const position = state.positions.find((p) => sameLeg(p, symbol, product));
  if (!position) return { error: "Position not found." };
  const exitQty = qty === undefined ? position.qty : qty;
  if (!Number.isInteger(exitQty) || exitQty < 1) return { error: "Exit quantity must be a whole number of at least 1." };
  if (exitQty > position.qty) return { error: `You hold only ${position.qty}; exit quantity cannot be more than that.` };
  if (!isNum(price) || price <= 0) return { error: "No live price is available to square off this position." };
  const remaining = position.qty - exitQty;
  const proceeds = round2(exitQty * price);
  const pnl = round2((price - position.avg) * exitQty);
  const trade = { id: `${now}-${symbol}-S`, time: now, symbol, product, side: "SELL", via: "MARKET", qty: exitQty, price: round4(price), pnl };
  return {
    state: {
      ...state,
      cash: round2(state.cash + proceeds), realized: round2(state.realized + pnl),
      positions: remaining === 0
        ? state.positions.filter((p) => p !== position)
        : state.positions.map((p) => (p === position ? { ...p, qty: remaining } : p)),
      trades: [trade, ...state.trades].slice(0, MAX_TRADES),
    },
    pnl, qty: exitQty, remaining,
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

/**
 * Place a LIMIT or GTT buy order. `ref` is the price the person sees right now.
 *  - LIMIT: buy at the limit price or better. If the price is already at or below it, it fills now at `ref`.
 *  - GTT: good-till-triggered. It waits for the price to reach the trigger from the side it is on now
 *    (trigger below `ref` -> fires when the price falls to it; above -> when it rises to it), then buys
 *    at the price seen at that moment. It stays until it triggers or is cancelled.
 * Funds are checked now (at the entered price) and again when the order fires; nothing is reserved.
 */
export function placePending(state, { symbol, product, qty, type, price, ref, now = Date.now() }) {
  if (type !== "LIMIT" && type !== "GTT") return { error: "Choose Limit or GTT." };
  if (!symbol) return { error: "Select a stock first." };
  if (!PRODUCTS.includes(product)) return { error: "Choose MIS or CNC." };
  if (!Number.isInteger(qty) || qty < 1) return { error: "Quantity must be a whole number of at least 1." };
  if (!isNum(price) || price <= 0) return { error: `${type === "LIMIT" ? "Limit" : "Trigger"} price must be greater than zero.` };
  if (!isNum(ref) || ref <= 0) return { error: "No usable price is available for this stock yet." };
  if (round2(qty * price) > state.cash) return { error: "Insufficient virtual funds for this order." };
  if (type === "LIMIT" && ref <= price) return { ...placeBuy(state, { symbol, product, qty, price: ref, now, via: "LIMIT" }), filled: true };
  if (type === "GTT" && price === ref) return { error: "Trigger price equals the current price. Use a Market order instead." };
  const order = {
    id: `${now}-${symbol}-${type}-${state.orders.length}-${state.trades.length}`, time: now,
    symbol, product, qty, type, price: round4(price), dir: type === "LIMIT" || price < ref ? "down" : "up",
  };
  return { state: { ...state, orders: [...state.orders, order] }, filled: false };
}

export function cancelOrder(state, id) {
  if (!state.orders.some((o) => o.id === id)) return { error: "Order not found." };
  return { state: { ...state, orders: state.orders.filter((o) => o.id !== id) } };
}

const shouldFire = (order, price) => (order.dir === "down" ? price <= order.price : price >= order.price);

/**
 * Check every pending order against the latest prices. Fired orders buy at the price seen; if funds
 * are short at that moment the order is rejected and logged. Returns the SAME state object when
 * nothing fired, so callers can skip a re-render.
 */
export function evaluateOrders(state, priceFor, now = Date.now()) {
  if (!state.orders.length) return state;
  let next = state;
  let changed = false;
  for (const order of state.orders) {
    const price = priceFor(order.symbol);
    if (!isNum(price) || price <= 0 || !shouldFire(order, price)) continue;
    const rest = { ...next, orders: next.orders.filter((o) => o.id !== order.id) };
    const result = placeBuy(rest, { symbol: order.symbol, product: order.product, qty: order.qty, price, now, via: order.type });
    changed = true;
    if (result.state) next = result.state;
    else {
      const rejected = { id: `${now}-${order.symbol}-R-${order.id}`, time: now, symbol: order.symbol, product: order.product,
        side: "REJECTED", via: order.type, qty: order.qty, price: order.price, pnl: null };
      next = { ...rest, trades: [rejected, ...rest.trades].slice(0, MAX_TRADES) };
    }
  }
  return changed ? next : state;
}
