import test from "node:test";
import assert from "node:assert/strict";
import { STARTING_BALANCE, initialState, placeBuy, squareOff, summarize } from "../src/paper/paperLogic.js";
import { closedTrades, computeAnalytics } from "../src/paper/analyticsLogic.js";

const noPrice = () => null;
// Buy then fully close at `exit`; `at` makes timestamps strictly increasing.
function round(state, { symbol = "TCS.NS", qty = 10, entry = 100, exit, at }) {
  let next = placeBuy(state, { symbol, product: "MIS", qty, price: entry, now: at }).state;
  next = squareOff(next, { symbol, product: "MIS", price: exit, now: at + 1 }).state;
  return next;
}
const analyse = (state, priceFor = noPrice) => computeAnalytics(state, summarize(state, priceFor));

test("fresh wallet: zero everything, no NaN, single-point curve", () => {
  const a = analyse(initialState());
  assert.equal(a.totalTrades, 0);
  assert.equal(a.netPnl, 0);
  assert.equal(a.overallReturnPct, 0);
  assert.equal(a.winRate, null);
  assert.equal(a.winLossRatio, null);
  assert.equal(a.profitFactor, null);
  assert.equal(a.best, null);
  assert.deepEqual(a.curve, [{ n: 0, time: null, equity: STARTING_BALANCE }]);
  assert.deepEqual(a.history, []);
  assert.equal(a.truncated, false);
});

test("win/loss counts, ratio, win rate, averages and profit factor", () => {
  let s = initialState();
  s = round(s, { exit: 110, at: 1000 }); // +100
  s = round(s, { exit: 120, at: 2000 }); // +200
  s = round(s, { exit: 90, at: 3000 });  // -100
  const a = analyse(s);
  assert.equal(a.totalTrades, 3);
  assert.equal(a.wins, 2);
  assert.equal(a.losses, 1);
  assert.equal(a.winLossRatio, 2);
  assert.ok(Math.abs(a.winRate - 66.6667) < 0.001);
  assert.equal(a.avgWin, 150);
  assert.equal(a.avgLoss, -100);
  assert.equal(a.profitFactor, 3);
  assert.equal(a.best.pnl, 200);
  assert.equal(a.worst.pnl, -100);
  assert.equal(a.realized, 200);
  assert.equal(a.netPnl, 200);
  assert.ok(Math.abs(a.overallReturnPct - 0.2) < 1e-9);
});

test("only wins: ratio and profit factor are null (never Infinity), flat trades are counted separately", () => {
  let s = initialState();
  s = round(s, { exit: 110, at: 1000 });
  s = round(s, { exit: 100, at: 2000 }); // flat
  const a = analyse(s);
  assert.equal(a.wins, 1);
  assert.equal(a.losses, 0);
  assert.equal(a.breakeven, 1);
  assert.equal(a.winLossRatio, null);
  assert.equal(a.profitFactor, null);
  assert.equal(a.winRate, 100);
});

test("equity curve is chronological, starts at the starting balance and ends at start + realised P&L", () => {
  let s = initialState();
  s = round(s, { exit: 110, at: 1000 });
  s = round(s, { exit: 90, at: 2000 });
  s = round(s, { exit: 130, at: 3000 });
  const a = analyse(s);
  assert.deepEqual(a.curve.map((p) => p.equity), [100000, 100100, 100000, 100300]);
  assert.equal(a.curve[a.curve.length - 1].equity, STARTING_BALANCE + s.realized);
  assert.equal(a.maxDrawdown, 100);
});

test("history lists closed trades newest first with entry, exit, return % and cumulative P&L", () => {
  let s = initialState();
  s = round(s, { symbol: "INFY.NS", qty: 5, entry: 200, exit: 220, at: 1000 }); // +100, +10%
  s = round(s, { qty: 10, entry: 100, exit: 95, at: 2000 });                    // -50, -5%
  const a = analyse(s);
  assert.deepEqual(a.history.map((t) => t.symbol), ["TCS.NS", "INFY.NS"]);
  const [latest, first] = a.history;
  assert.equal(first.entry, 200);
  assert.equal(first.exit, 220);
  assert.equal(first.returnPct, 10);
  assert.equal(latest.entry, 100);
  assert.ok(Math.abs(latest.returnPct + 5) < 1e-9);
  assert.equal(latest.cumulative, 50);
  assert.equal(first.n, 1);
  assert.equal(latest.n, 2);
});

test("partial exits are each one closed trade with their own metrics", () => {
  let s = placeBuy(initialState(), { symbol: "TCS.NS", product: "MIS", qty: 100, price: 100, now: 1 }).state;
  s = squareOff(s, { symbol: "TCS.NS", product: "MIS", price: 110, qty: 40, now: 2 }).state;
  s = squareOff(s, { symbol: "TCS.NS", product: "MIS", price: 95, qty: 60, now: 3 }).state;
  const a = analyse(s);
  assert.equal(a.totalTrades, 2);
  assert.deepEqual(a.history.map((t) => [t.qty, t.pnl]), [[60, -300], [40, 400]]);
  assert.equal(a.realized, 100);
});

test("buys, rejected orders and open positions are not closed trades; open P&L feeds net P&L and return", () => {
  let s = placeBuy(initialState(), { symbol: "TCS.NS", product: "CNC", qty: 10, price: 100, now: 1 }).state;
  s = { ...s, trades: [{ id: "r", time: 2, symbol: "X", product: "MIS", side: "REJECTED", via: "GTT", qty: 1, price: 5, pnl: null }, ...s.trades] };
  assert.equal(closedTrades(s.trades).length, 0);
  const a = analyse(s, () => 110);
  assert.equal(a.totalTrades, 0);
  assert.equal(a.unrealized, 100);
  assert.equal(a.netPnl, 100);
  assert.ok(Math.abs(a.overallReturnPct - 0.1) < 1e-9);
  assert.equal(a.curve.length, 1);
});

test("when the wallet log drops old trades, the curve still ends at start + realised P&L and truncation is flagged", () => {
  let s = initialState();
  for (let i = 0; i < 30; i += 1) s = round(s, { exit: 101, at: 1000 + i * 10 }); // 60 log entries, capped at 50 -> +10 each
  assert.equal(s.trades.length, 50);
  assert.equal(s.realized, 300);
  const a = analyse(s);
  assert.equal(a.totalTrades, 25);
  assert.equal(a.truncated, true);
  assert.equal(a.curve[0].equity, STARTING_BALANCE + 50);
  assert.equal(a.curve[a.curve.length - 1].equity, STARTING_BALANCE + 300);
});

test("tolerates malformed input without throwing", () => {
  assert.equal(computeAnalytics({}, {}).totalTrades, 0);
  assert.equal(computeAnalytics(undefined, undefined).netPnl, 0);
  assert.deepEqual(closedTrades(null), []);
  const a = computeAnalytics({ trades: [null, { side: "SELL", pnl: NaN, qty: 1, price: 1 }, { side: "SELL", pnl: 5, qty: 0, price: 1 }], realized: 0 }, null);
  assert.equal(a.totalTrades, 0);
});
