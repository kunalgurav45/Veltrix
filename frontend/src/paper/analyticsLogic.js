/**
 * Pure Portfolio Analytics maths (no React, no browser APIs) so it can be unit tested.
 * Everything is derived from the EXISTING paper-trading state (state.trades, state.realized) and the
 * existing summarize() result; nothing new is stored and nothing is invented.
 *
 * A "closed trade" is a SELL entry in the trade log: it carries qty, exit price and realised P&L.
 * The entry (average) price is recovered exactly as exit - pnl / qty, because squareOff() computes
 * pnl = (exit - avg) * qty. The log is not timestamped with an entry time, so no holding period is shown.
 */
import { STARTING_BALANCE } from "./paperLogic.js";

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Closed (SELL) trades in chronological order, each with its derived metrics and the running realised P&L. */
export function closedTrades(trades) {
  if (!Array.isArray(trades)) return [];
  // The log is stored newest first; reverse it so equal timestamps keep their real order, then sort by time (stable).
  const closed = [...trades].reverse()
    .filter((t) => t && t.side === "SELL" && isNum(t.pnl) && isNum(t.price) && Number.isInteger(t.qty) && t.qty > 0)
    .sort((a, b) => a.time - b.time);
  let running = 0;
  return closed.map((t, index) => {
    const entry = t.price - t.pnl / t.qty;
    const invested = entry * t.qty;
    running = round2(running + t.pnl);
    return {
      id: t.id, n: index + 1, time: t.time, symbol: t.symbol, product: t.product, qty: t.qty,
      entry: round2(entry), exit: t.price, invested: round2(invested), pnl: t.pnl,
      returnPct: invested > 0 ? (t.pnl / invested) * 100 : null,
      cumulative: running,
    };
  });
}

/**
 * Full analytics bundle.
 *  - overallReturnPct / netPnl use the wallet's live equity (cash + positions at the latest prices) vs the starting balance.
 *  - win/loss, averages, profit factor and the equity curve use closed trades only.
 *  - The trade log is capped by the wallet; if older closed trades were dropped, the curve starts from the capital
 *    those dropped trades produced, so it always ends at STARTING_BALANCE + realised P&L.
 */
export function computeAnalytics(state, summary) {
  const trades = closedTrades(state?.trades);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl < 0);
  const breakeven = trades.length - wins.length - losses.length;
  const grossProfit = round2(wins.reduce((sum, t) => sum + t.pnl, 0));
  const grossLoss = round2(Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0)));
  const loggedPnl = round2(trades.reduce((sum, t) => sum + t.pnl, 0));
  const realized = isNum(state?.realized) ? state.realized : loggedPnl;
  const truncated = Math.abs(realized - loggedPnl) > 0.01;
  const startCapital = round2(STARTING_BALANCE + realized - loggedPnl);

  const curve = [{ n: 0, time: null, equity: startCapital }].concat(
    trades.map((t) => ({ n: t.n, time: t.time, equity: round2(startCapital + t.cumulative), symbol: t.symbol, pnl: t.pnl })),
  );

  let peak = curve[0].equity;
  let maxDrawdown = 0;
  for (const point of curve) {
    if (point.equity > peak) peak = point.equity;
    if (peak - point.equity > maxDrawdown) maxDrawdown = peak - point.equity;
  }

  const equity = isNum(summary?.equity) ? summary.equity : round2(STARTING_BALANCE + realized);
  const netPnl = round2(equity - STARTING_BALANCE);
  const decided = wins.length + losses.length;
  return {
    totalTrades: trades.length,
    wins: wins.length, losses: losses.length, breakeven,
    winRate: decided > 0 ? (wins.length / decided) * 100 : null,
    // Wins per loss; null when there are no losses (shown as "--" rather than a made-up infinity).
    winLossRatio: losses.length > 0 ? wins.length / losses.length : null,
    expectancy: trades.length ? round2(loggedPnl / trades.length) : null,
    avgWin: wins.length ? round2(grossProfit / wins.length) : null,
    avgLoss: losses.length ? round2(-grossLoss / losses.length) : null,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    best: trades.length ? trades.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null,
    worst: trades.length ? trades.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null,
    realized: round2(realized),
    unrealized: isNum(summary?.unrealized) ? summary.unrealized : 0,
    netPnl,
    equity,
    overallReturnPct: (netPnl / STARTING_BALANCE) * 100,
    maxDrawdown: round2(maxDrawdown),
    startCapital, curve, truncated,
    history: [...trades].reverse(),
  };
}
