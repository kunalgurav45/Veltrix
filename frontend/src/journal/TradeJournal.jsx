import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice } from "../chart/chartData.js";
import {
  JOURNAL_KEY, MAX_NOTE_LENGTH, MAX_TAG_LENGTH, UNTAGGED, allTags, emptyJournal, filterRows, journalRows,
  parseJournal, pruneJournal, setNote, setTag, strategyBreakdown, tradesToCsv,
} from "./journalLogic.js";
import "./journal.css";

const inr = (value) => formatPrice(value, "INR");
const signed = (value) => (value == null ? "--" : `${value >= 0 ? "+" : "-"}${inr(Math.abs(value))}`);
const tone = (value) => (value == null || value === 0 ? "" : value > 0 ? "tj-up" : "tj-down");
const when = (time) => new Date(time).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const CUSTOM = "__custom__";
const OUTCOMES = [["ALL", "All"], ["WIN", "Win"], ["LOSS", "Loss"]];

function loadJournal() {
  try {
    const stored = localStorage.getItem(JOURNAL_KEY);
    return stored === null ? emptyJournal() : parseJournal(stored);
  } catch { return emptyJournal(); }
}

/** Downloads text as a file through a temporary object URL (revoked straight after the click). */
function downloadCsv(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Inline "new custom tag" input for one trade. Enter or leaving the field saves it; an empty value cancels. */
function CustomTagInput({ onCommit }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <input ref={ref} type="text" className="tj-input tj-customInput" maxLength={MAX_TAG_LENGTH} placeholder="New tag name"
      aria-label="Custom strategy tag"
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
      onBlur={(event) => onCommit(event.target.value)} />
  );
}

/**
 * Trading Journal for the closed paper trades: strategy tag + note per trade, filters, CSV export and a
 * per-strategy performance breakdown. It only READS the wallet state it is given; tags and notes are kept
 * in their own localStorage entry, so the wallet and the analytics maths are never touched.
 */
export default function TradeJournal({ state }) {
  const [journal, setJournal] = useState(loadJournal);
  const [strategy, setStrategy] = useState("ALL");
  const [outcome, setOutcome] = useState("ALL");
  const [query, setQuery] = useState("");
  const [customFor, setCustomFor] = useState(null);

  const rows = useMemo(() => journalRows(state, journal), [state, journal]);
  const visible = useMemo(() => filterRows(rows, { strategy, outcome, query }), [rows, strategy, outcome, query]);
  const breakdown = useMemo(() => strategyBreakdown(rows), [rows]);
  const tags = allTags(journal);
  const filtered = strategy !== "ALL" || outcome !== "ALL" || query.trim() !== "";
  // A strategy filter that no longer exists (e.g. its trades dropped out of the wallet log) reads as "All".
  const strategyOptions = new Set(["ALL", "UNTAGGED", ...tags]);
  const activeStrategy = strategyOptions.has(strategy) ? strategy : "ALL";

  const idsKey = state?.trades?.map((trade) => trade.id).join("|") ?? "";
  useEffect(() => {
    // Tags and notes of trades that fell out of the wallet's capped trade log are dropped when saving.
    const ids = idsKey === "" ? [] : idsKey.split("|");
    try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(pruneJournal(journal, ids))); } catch { /* storage unavailable */ }
  }, [journal, idsKey]);

  function chooseTag(row, value) {
    if (value === CUSTOM) { setCustomFor(row.id); return; }
    setCustomFor(null);
    setJournal((current) => setTag(current, row.id, value));
  }

  function commitCustom(row, value) {
    setCustomFor(null);
    if (value.trim()) setJournal((current) => setTag(current, row.id, value));
  }

  function clearFilters() { setStrategy("ALL"); setOutcome("ALL"); setQuery(""); }

  function exportCsv() {
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(tradesToCsv(visible), `veltrix-trade-journal-${date}.csv`);
  }

  return (
    <>
      <section className="pa-panel tj" aria-label="Strategy performance">
        <h3>Strategy performance <small>by tag, all closed trades</small></h3>
        {rows.length === 0 ? <p className="pa-empty">Tag your closed trades to compare strategies.</p> : (
          <ul className="tj-breakdown">
            <li className="tj-bHead" aria-hidden="true"><span>Strategy</span><span>Trades</span><span>Win rate</span><span>Net P&amp;L</span></li>
            {breakdown.map((group) => (
              <li key={group.name} className="tj-bRow">
                <span className={group.name === UNTAGGED ? "tj-badge tj-badge--none" : "tj-badge"}>{group.name}</span>
                <span>{group.trades}</span>
                <span>{group.winRate == null ? "--" : `${group.winRate.toFixed(0)}%`}<small>{group.wins}W · {group.losses}L</small></span>
                <span className={tone(group.net)}>{signed(group.net)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="pa-panel tj" aria-label="Trading journal">
        <h3>Trading journal <small>tag and annotate closed trades</small></h3>
        {rows.length === 0 ? <p className="pa-empty">No closed trades to journal yet.</p> : (
          <>
            <div className="tj-filters">
              <label className="tj-field">
                <span className="pa-label">Strategy</span>
                <select className="tj-input" value={activeStrategy} onChange={(event) => setStrategy(event.target.value)}>
                  <option value="ALL">All strategies</option>
                  <option value="UNTAGGED">Untagged</option>
                  {tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                </select>
              </label>
              <div className="tj-field">
                <span className="pa-label" id="tj-outcome">Outcome</span>
                <div className="tj-seg" role="group" aria-labelledby="tj-outcome">
                  {OUTCOMES.map(([key, label]) => (
                    <button key={key} type="button" aria-pressed={outcome === key} onClick={() => setOutcome(key)}>{label}</button>
                  ))}
                </div>
              </div>
              <label className="tj-field tj-field--search">
                <span className="pa-label">Symbol</span>
                <input type="search" className="tj-input" value={query} placeholder="Search symbol" autoComplete="off"
                  onChange={(event) => setQuery(event.target.value)} />
              </label>
              <div className="tj-actions">
                {filtered && <button type="button" className="tj-btn" onClick={clearFilters}>Clear</button>}
                <button type="button" className="tj-btn tj-btn--gold" onClick={exportCsv} disabled={visible.length === 0}
                  title="Download the trades shown below as a CSV file">Export CSV</button>
              </div>
            </div>
            <p className="tj-count" role="status">Showing {visible.length} of {rows.length} closed trade{rows.length === 1 ? "" : "s"}</p>

            {visible.length === 0 ? <p className="pa-empty">No trades match these filters.</p> : (
              <ul className="tj-list">
                {visible.map((row) => (
                  <li key={row.id} className="tj-row">
                    <div className="tj-trade">
                      <b>{row.symbol}</b>
                      <small>{row.product} · {when(row.time)}</small>
                    </div>
                    <div className="tj-pnl">
                      <span className={tone(row.pnl)}>{signed(row.pnl)}</span>
                      <small className={`tj-outcome tj-outcome--${row.outcome.toLowerCase()}`}>{row.outcome}</small>
                    </div>
                    <div className="tj-tag">
                      {customFor === row.id
                        ? <CustomTagInput onCommit={(value) => commitCustom(row, value)} />
                        : (
                          <select className={row.tag ? "tj-input tj-tagSelect tj-tagSelect--set" : "tj-input tj-tagSelect"} value={row.tag}
                            onChange={(event) => chooseTag(row, event.target.value)} aria-label={`Strategy tag for ${row.symbol} trade ${row.n}`}>
                            <option value="">Untagged</option>
                            {tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                            <option value={CUSTOM}>+ Custom tag…</option>
                          </select>
                        )}
                    </div>
                    <div className="tj-note">
                      <input type="text" className="tj-input" value={row.note} maxLength={MAX_NOTE_LENGTH} placeholder="Add a note"
                        aria-label={`Note for ${row.symbol} trade ${row.n}`}
                        onChange={(event) => setJournal((current) => setNote(current, row.id, event.target.value))} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </>
  );
}
