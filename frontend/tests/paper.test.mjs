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
