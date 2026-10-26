import test from "node:test";
import assert from "node:assert/strict";
import { STARTING_BALANCE, initialState, parseState, placeBuy, positionMetrics, squareOff, summarize } from "../src/paper/paperLogic.js";

const buy = (state, o) => placeBuy(state, { symbol: "TCS.NS", product: "MIS", qty: 10, price: 100, ...o });

test("starts with ₹1,00,000", () => assert.equal(initialState().cash, STARTING_BALANCE));

test("buy reduces cash and opens a position", () => {
  const { state } = buy(initialState(), {});
  assert.equal(state.cash, 99000);
  assert.deepEqual(state.positions[0], { symbol: "TCS.NS", product: "MIS", qty: 10, avg: 100 });
});

test("buying again averages the price; MIS and CNC stay separate", () => {
  let { state } = buy(initialState(), {});
  ({ state } = buy(state, { qty: 10, price: 120 }));
  assert.equal(state.positions[0].qty, 20);
  assert.equal(state.positions[0].avg, 110);
  ({ state } = buy(state, { product: "CNC", qty: 1 }));
  assert.equal(state.positions.length, 2);
});

test("rejects bad quantity, bad price and insufficient funds", () => {
  assert.ok(buy(initialState(), { qty: 0 }).error);
  assert.ok(buy(initialState(), { qty: 1.5 }).error);
  assert.ok(buy(initialState(), { price: NaN }).error);
  assert.ok(buy(initialState(), { qty: 1001 }).error);
  assert.ok(!buy(initialState(), { qty: 1000 }).error);
});

test("square off returns cash and realises P&L", () => {
  const { state } = buy(initialState(), {});
  const closed = squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 110 });
  assert.equal(closed.pnl, 100);
  assert.equal(closed.state.cash, 100100);
  assert.equal(closed.state.realized, 100);
  assert.equal(closed.state.positions.length, 0);
  assert.equal(closed.state.trades[0].side, "SELL");
});

test("square off keeps pending orders so the drawer never loses state.orders", () => {
  const { state } = buy(initialState(), {});
  const order = { id: "o1", symbol: "INFY.NS", product: "CNC", type: "LIMIT", dir: "down", qty: 1, price: 50 };
  const closed = squareOff({ ...state, orders: [order] }, { symbol: "TCS.NS", product: "MIS", price: 105 });
  assert.deepEqual(closed.state.orders, [order]);
  assert.ok(Array.isArray(squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 105 }).state.orders));
});

test("partial exit sells the entered quantity, realises P&L proportionally and keeps the rest open", () => {
  const { state } = buy(initialState(), { qty: 100 });
  const part = squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 110, qty: 40 });
  assert.equal(part.pnl, 400);
  assert.equal(part.qty, 40);
  assert.equal(part.remaining, 60);
  assert.equal(part.state.cash, STARTING_BALANCE - 10000 + 4400);
  assert.equal(part.state.realized, 400);
  assert.deepEqual(part.state.positions, [{ symbol: "TCS.NS", product: "MIS", qty: 60, avg: 100 }]);
  assert.equal(part.state.trades[0].qty, 40);
  assert.equal(part.state.trades[0].pnl, 400);
  // exiting the remainder closes the position and the two P&Ls add up to the full-exit P&L
  const rest = squareOff(part.state, { symbol: "TCS.NS", product: "MIS", price: 110, qty: 60, now: Date.now() + 1 });
  assert.equal(rest.remaining, 0);
  assert.equal(rest.state.positions.length, 0);
  assert.equal(rest.state.realized, squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 110 }).pnl);
  assert.equal(rest.state.cash, STARTING_BALANCE + 1000);
});

test("exiting exactly the held quantity closes the position like a full square off", () => {
  const { state } = buy(initialState(), { qty: 7 });
  const closed = squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 90, qty: 7 });
  assert.equal(closed.state.positions.length, 0);
  assert.equal(closed.pnl, -70);
});

test("exit quantity is validated: whole number, at least 1, never more than held", () => {
  const { state } = buy(initialState(), { qty: 50 });
  const sell = (qty) => squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 100, qty });
  for (const bad of [0, -1, 1.5, 51, NaN, null, "10"]) assert.ok(sell(bad).error, `qty ${String(bad)} should be rejected`);
  assert.equal(sell(50).error, undefined);
  assert.equal(sell(1).remaining, 49);
});

test("square off at a loss and without a price", () => {
  const { state } = buy(initialState(), {});
  assert.equal(squareOff(state, { symbol: "TCS.NS", product: "MIS", price: 90 }).pnl, -100);
  assert.ok(squareOff(state, { symbol: "TCS.NS", product: "MIS", price: null }).error);
  assert.ok(squareOff(state, { symbol: "NOPE", product: "MIS", price: 1 }).error);
});

test("metrics never invent a price", () => {
  const p = { symbol: "A", product: "CNC", qty: 2, avg: 50 };
  assert.deepEqual(positionMetrics(p, null), { invested: 100, value: null, pnl: null, pnlPercent: null });
  assert.equal(positionMetrics(p, 55).pnl, 10);
  const s = summarize(buy(initialState(), {}).state, () => null);
  assert.equal(s.unpriced, 1);
  assert.equal(s.equity, STARTING_BALANCE);
});

test("parseState survives corrupt storage", () => {
  assert.equal(parseState("not json").cash, STARTING_BALANCE);
  assert.equal(parseState(JSON.stringify({ cash: -5 })).cash, STARTING_BALANCE);
  const kept = parseState(JSON.stringify({ cash: 500, positions: [{ symbol: "A", product: "XX", qty: 1, avg: 1 }, { symbol: "B", product: "CNC", qty: 2, avg: 3 }] }));
  assert.equal(kept.positions.length, 1);
});

import { cancelOrder, evaluateOrders, placePending } from "../src/paper/paperLogic.js";

const pend = (state, o) => placePending(state, { symbol: "TCS.NS", product: "CNC", qty: 10, type: "LIMIT", price: 90, ref: 100, ...o });

test("limit below market waits; limit at or above market fills now at the market price", () => {
  const waiting = pend(initialState(), {});
  assert.equal(waiting.filled, false);
  assert.equal(waiting.state.orders.length, 1);
  assert.equal(waiting.state.cash, STARTING_BALANCE);
  const now = pend(initialState(), { price: 105 });
  assert.equal(now.filled, true);
  assert.equal(now.state.positions[0].avg, 100);
  assert.equal(now.state.trades[0].via, "LIMIT");
});

test("limit order fires only once price falls to the limit, at the price seen", () => {
  const { state } = pend(initialState(), {});
  assert.equal(evaluateOrders(state, () => 95), state);
  assert.equal(evaluateOrders(state, () => null), state);
  const fired = evaluateOrders(state, () => 88);
  assert.equal(fired.orders.length, 0);
  assert.equal(fired.positions[0].avg, 88);
  assert.equal(fired.cash, 100000 - 880);
});

test("GTT direction comes from where the price is when it is created", () => {
  const down = pend(initialState(), { type: "GTT", price: 90 }).state.orders[0];
  const up = pend(initialState(), { type: "GTT", price: 110 }).state.orders[0];
  assert.equal(down.dir, "down");
  assert.equal(up.dir, "up");
  assert.equal(evaluateOrders({ ...initialState(), orders: [up] }, () => 109).orders.length, 1);
  const hit = evaluateOrders({ ...initialState(), orders: [up] }, () => 112);
  assert.equal(hit.orders.length, 0);
  assert.equal(hit.positions[0].avg, 112);
  assert.equal(hit.trades[0].via, "GTT");
});

test("pending order validation", () => {
  assert.ok(pend(initialState(), { type: "GTT", price: 100 }).error);
  assert.ok(pend(initialState(), { price: 0 }).error);
  assert.ok(pend(initialState(), { qty: 0 }).error);
  assert.ok(pend(initialState(), { ref: null }).error);
  assert.ok(pend(initialState(), { qty: 2000, price: 90 }).error);
  assert.ok(placePending(initialState(), { symbol: "A", product: "MIS", qty: 1, type: "MARKET", price: 1, ref: 1 }).error);
});

test("a fired order with too little cash is rejected and logged, not silently dropped", () => {
  const { state } = pend(initialState(), { qty: 1000, price: 90 });
  const poor = { ...state, cash: 500 };
  const out = evaluateOrders(poor, () => 80);
  assert.equal(out.orders.length, 0);
  assert.equal(out.positions.length, 0);
  assert.equal(out.cash, 500);
  assert.equal(out.trades[0].side, "REJECTED");
});

test("cancel removes only that order; orders persist through parseState", () => {
  let { state } = pend(initialState(), {});
  ({ state } = pend(state, { symbol: "INFY.NS", price: 80 }));
  const id = state.orders[0].id;
  assert.notEqual(state.orders[0].id, state.orders[1].id);
  const cancelled = cancelOrder(state, id).state;
  assert.equal(cancelled.orders.length, 1);
  assert.ok(cancelOrder(state, "nope").error);
  assert.equal(parseState(JSON.stringify(state)).orders.length, 2);
  assert.equal(parseState(JSON.stringify({ cash: 5 })).orders.length, 0);
  assert.equal(parseState(JSON.stringify({ cash: 5, orders: [{ id: "x", symbol: "A", product: "MIS", type: "MARKET", dir: "down", qty: 1, price: 1 }] })).orders.length, 0);
});
