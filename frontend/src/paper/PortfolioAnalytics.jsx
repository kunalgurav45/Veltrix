import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "../chart/chartData.js";
import { computeAnalytics } from "./analyticsLogic.js";
import "./analytics.css";
import TradeJournal from "../journal/TradeJournal.jsx";

const inr = (value) => formatPrice(value, "INR");
const signed = (value) => (value == null ? "--" : `${value >= 0 ? "+" : "-"}${inr(Math.abs(value))}`);
const pct = (value) => (value == null ? "--" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`);
const tone = (value) => (value == null || value === 0 ? "" : value > 0 ? "pa-up" : "pa-down");
const when = (time) => (time == null ? "Start" : new Date(time).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }));

const VIEW_W = 600;
const VIEW_H = 180;
const PAD = 10;

/** Equity curve as inline SVG (no chart library): realised account value after each closed trade. */
function EquityCurve({ curve, startCapital }) {
  const [hover, setHover] = useState(null);
  const values = curve.map((point) => point.equity).concat(startCapital);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || Math.max(Math.abs(high) * 0.01, 1);
  const x = (index) => (curve.length === 1 ? VIEW_W / 2 : (index / (curve.length - 1)) * VIEW_W);
  const y = (value) => PAD + (1 - (value - low) / span) * (VIEW_H - PAD * 2);
  const line = curve.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(2)} ${y(point.equity).toFixed(2)}`).join(" ");
  const area = `${line} L${x(curve.length - 1).toFixed(2)} ${VIEW_H} L${x(0).toFixed(2)} ${VIEW_H} Z`;
  const active = hover == null ? curve[curve.length - 1] : curve[hover];

  function onMove(event) {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || curve.length < 2) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    setHover(Math.round(ratio * (curve.length - 1)));
  }

  return (
    <div className="pa-curve">
      <div className="pa-curveHead">
        <span>{hover == null ? "Latest" : active.n === 0 ? "Start" : `Trade #${active.n} · ${active.symbol}`}</span>
        <strong>{inr(active.equity)}</strong>
        <span className={tone(active.equity - startCapital)}>{signed(active.equity - startCapital)}</span>
      </div>
      <div className="pa-plot" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
        aria-label={`Equity curve over ${curve.length - 1} closed trades, from ${inr(curve[0].equity)} to ${inr(curve[curve.length - 1].equity)}`}>
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="paFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d4af37" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#d4af37" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <line x1="0" x2={VIEW_W} y1={y(startCapital)} y2={y(startCapital)} className="pa-base" vectorEffect="non-scaling-stroke" />
          {curve.length > 1 && <path d={area} fill="url(#paFill)" />}
          {curve.length > 1 && <path d={line} className="pa-line" vectorEffect="non-scaling-stroke" />}
        </svg>
        {hover != null && <span className="pa-cross" style={{ left: `${curve.length === 1 ? 50 : (hover / (curve.length - 1)) * 100}%` }} />}
        <span className="pa-axis pa-axis--hi">{inr(high)}</span>
        <span className="pa-axis pa-axis--lo">{inr(low)}</span>
      </div>
      <div className="pa-curveFoot"><span>{when(curve[1].time)}</span><span>Dashed line = starting capital</span><span>{when(curve[curve.length - 1].time)}</span></div>
    </div>
  );
}

/**
 * Full-screen Portfolio Analytics dashboard for the paper wallet. Rendered by PaperTradingDrawer when the
 * header "Analytics" button is pressed; it only reads the wallet state it is given.
 */
export default function PortfolioAnalytics({ state, summary, onClose }) {
  const data = useMemo(() => computeAnalytics(state, summary), [state, summary]);
  const closeRef = useRef(null);
  const decided = data.wins + data.losses;

  useEffect(() => { closeRef.current?.focus(); }, []);

  useEffect(() => {
    // Capture phase + stopPropagation: Escape closes only this view, not the paper drawer underneath it.
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const ratioText = data.winLossRatio != null ? data.winLossRatio.toFixed(2) : data.wins > 0 ? "No losses" : "--";
  const stats = [
    ["Win rate", data.winRate == null ? "--" : `${data.winRate.toFixed(1)}%`, ""],
    ["Profit factor", data.profitFactor == null ? "--" : data.profitFactor.toFixed(2), ""],
    ["Avg win", data.avgWin == null ? "--" : signed(data.avgWin), "pa-up"],
    ["Avg loss", data.avgLoss == null ? "--" : signed(data.avgLoss), "pa-down"],
    ["Avg P&L / trade", data.expectancy == null ? "--" : signed(data.expectancy), tone(data.expectancy)],
    ["Best trade", data.best ? signed(data.best.pnl) : "--", tone(data.best?.pnl)],
    ["Worst trade", data.worst ? signed(data.worst.pnl) : "--", tone(data.worst?.pnl)],
    ["Max drawdown", data.totalTrades ? inr(data.maxDrawdown) : "--", data.maxDrawdown > 0 ? "pa-down" : ""],
    ["Realised P&L", signed(data.realized), tone(data.realized)],
    ["Unrealised P&L", signed(data.unrealized), tone(data.unrealized)],
  ];

  return (
    <div className="pa-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="pa" role="dialog" aria-modal="true" aria-label="Portfolio analytics and P&L tracking">
        <header className="pa-head">
          <h2>Portfolio Analytics</h2>
          <span className="pa-tag">P&amp;L tracking</span>
          <button type="button" ref={closeRef} className="pa-close" onClick={onClose} aria-label="Close portfolio analytics">✕</button>
        </header>

        <div className="pa-body">
          <div className="pa-kpis">
            <div className="pa-card"><span className="pa-label">Overall return</span><strong className={tone(data.overallReturnPct)}>{pct(data.overallReturnPct)}</strong><small>Equity {inr(data.equity)}</small></div>
            <div className="pa-card"><span className="pa-label">Net P&amp;L</span><strong className={tone(data.netPnl)}>{signed(data.netPnl)}</strong><small>vs ₹1,00,000 start</small></div>
            <div className="pa-card"><span className="pa-label">Win / loss ratio</span><strong>{ratioText}</strong><small>{data.wins} W · {data.losses} L{data.breakeven ? ` · ${data.breakeven} flat` : ""}</small></div>
            <div className="pa-card"><span className="pa-label">Total trades</span><strong>{data.totalTrades}</strong><small>closed positions</small></div>
          </div>

          {decided > 0 && (
            <div className="pa-split" role="img" aria-label={`${data.wins} winning and ${data.losses} losing trades`}>
              <span className="pa-split--win" style={{ flexGrow: data.wins }} />
              <span className="pa-split--loss" style={{ flexGrow: data.losses }} />
            </div>
          )}

          <div className="pa-stats">
            {stats.map(([label, value, cls]) => (
              <div key={label}><span className="pa-label">{label}</span><strong className={cls}>{value}</strong></div>
            ))}
          </div>

          <section className="pa-panel" aria-label="Equity curve">
            <h3>Equity curve <small>realised, after each closed trade</small></h3>
            {data.totalTrades === 0
              ? <p className="pa-empty">Square off a position to start your equity curve.</p>
              : <EquityCurve curve={data.curve} startCapital={data.startCapital} />}
          </section>

          <section className="pa-panel pa-panel--grow" aria-label="Trade history">
            <h3>Trade history <small>closed positions, newest first</small></h3>
            {data.totalTrades === 0 ? <p className="pa-empty">No closed trades yet.</p> : (
              <div className="pa-tableWrap">
                <table className="pa-table">
                  <thead><tr><th>#</th><th>Instrument</th><th>Qty</th><th>Entry</th><th>Exit</th><th>P&amp;L</th><th>Return</th><th>Cum. P&amp;L</th></tr></thead>
                  <tbody>{data.history.map((trade) => (
                    <tr key={trade.id}>
                      <td>{trade.n}</td>
                      <td><b>{trade.symbol}</b><small>{trade.product} · {when(trade.time)}</small></td>
                      <td>{trade.qty}</td>
                      <td>{inr(trade.entry)}</td>
                      <td>{inr(trade.exit)}</td>
                      <td className={tone(trade.pnl)}>{signed(trade.pnl)}</td>
                      <td className={tone(trade.returnPct)}>{pct(trade.returnPct)}</td>
                      <td className={tone(trade.cumulative)}>{signed(trade.cumulative)}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
            {data.truncated && <p className="pa-note">Only the most recent trades are kept in the wallet log, so older closed trades are not listed. Overall return and Net P&amp;L still include them.</p>}
          </section>
          <TradeJournal state={state} />
          <p className="pa-note">Win rate counts winning vs losing trades (flat trades excluded). No brokerage, taxes or slippage are modelled. Simulated results; not financial advice.</p>
        </div>
      </section>
    </div>
  );
}
