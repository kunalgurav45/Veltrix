import test from "node:test";
import assert from "node:assert/strict";
import { initialState, placeBuy, squareOff } from "../src/paper/paperLogic.js";
import {
  PRESET_TAGS, UNTAGGED, allTags, emptyJournal, filterRows, journalRows, normalizeTag, parseJournal, pruneJournal,
  setNote, setTag, strategyBreakdown, tradesToCsv,
} from "../src/journal/journalLogic.js";

// Buy then fully close at `exit`; `at` keeps timestamps strictly increasing.
function round(state, { symbol = "TCS.NS", qty = 10, entry = 100, exit, at }) {
  let next = placeBuy(state, { symbol, product: "MIS", qty, price: entry, now: at }).state;
  next = squareOff(next, { symbol, product: "MIS", price: exit, now: at + 1 }).state;
  return next;
}
function sample() {
  let s = initialState();
  s = round(s, { symbol: "TCS.NS", exit: 110, at: 1000 });        // +100
  s = round(s, { symbol: "INFY.NS", exit: 90, at: 2000 });        // -100
  s = round(s, { symbol: "RELIANCE.NS", exit: 120, at: 3000 });   // +200
  s = round(s, { symbol: "TCS.NS", exit: 100, at: 4000 });        // 0 (flat)
  return s;
}
const ids = (state) => journalRows(state, emptyJournal()).map((r) => r.id);

test("rows are closed trades, newest first, with outcome and empty tag/note", () => {
  const rows = journalRows(sample(), emptyJournal());
  assert.deepEqual(rows.map((r) => r.symbol), ["TCS.NS", "RELIANCE.NS", "INFY.NS", "TCS.NS"]);
  assert.deepEqual(rows.map((r) => r.outcome), ["FLAT", "WIN", "LOSS", "WIN"]);
  assert.ok(rows.every((r) => r.tag === "" && r.note === ""));
  assert.deepEqual(journalRows(initialState(), emptyJournal()), []);
});

test("normalizeTag trims, collapses spaces, caps length and rejects non-strings", () => {
  assert.equal(normalizeTag("  Gap   Fill "), "Gap Fill");
  assert.equal(normalizeTag("x".repeat(60)).length, 24);
  assert.equal(normalizeTag(null), "");
  assert.equal(normalizeTag("   "), "");
});

test("setTag stores presets, remembers new custom tags once, matches case-insensitively and clears", () => {
  const [a, b] = ids(sample());
  let j = setTag(emptyJournal(), a, "scalp");
  assert.equal(j.tags[a], "Scalp");
  assert.deepEqual(j.custom, []);
  j = setTag(j, b, "Gap Fill");
  assert.deepEqual(j.custom, ["Gap Fill"]);
  j = setTag(j, a, "gap fill");
  assert.equal(j.tags[a], "Gap Fill");
  assert.deepEqual(j.custom, ["Gap Fill"]);
  assert.deepEqual(allTags(j), [...PRESET_TAGS, "Gap Fill"]);
  j = setTag(j, a, "");
  assert.equal(a in j.tags, false);
  assert.equal(setTag(j, b, "untagged").tags[b], undefined);
});

test("setNote saves text, ignores blank notes and caps the length", () => {
  const [a] = ids(sample());
  let j = setNote(emptyJournal(), a, "Chased the open");
  assert.equal(j.notes[a], "Chased the open");
  assert.equal(setNote(j, a, "   ").notes[a], undefined);
  assert.equal(setNote(emptyJournal(), a, "y".repeat(900)).notes[a].length, 500);
});

test("parseJournal survives corrupt storage and keeps only valid entries", () => {
  assert.deepEqual(parseJournal("{not json"), emptyJournal());
  assert.deepEqual(parseJournal("null"), emptyJournal());
  assert.deepEqual(parseJournal("[1,2]"), emptyJournal());
  const j = parseJournal(JSON.stringify({ tags: { a: "breakout", b: 5, c: "Untagged" }, notes: { a: "ok", b: 7, c: "  " }, custom: ["Mine", "mine", "Scalp", 3] }));
  assert.deepEqual(j, { tags: { a: "Breakout" }, notes: { a: "ok" }, custom: ["Mine"] });
  const roundTrip = setNote(setTag(emptyJournal(), "x", "Mine"), "x", "n");
  assert.deepEqual(parseJournal(JSON.stringify(roundTrip)), roundTrip);
});

test("pruneJournal drops entries of trades no longer in the log and keeps the same object when nothing changes", () => {
  let j = setNote(setTag(setTag(emptyJournal(), "a", "Scalp"), "b", "Breakout"), "b", "n");
  assert.equal(pruneJournal(j, ["a", "b"]), j);
  const pruned = pruneJournal(j, ["a"]);
  assert.deepEqual(Object.keys(pruned.tags), ["a"]);
  assert.deepEqual(pruned.notes, {});
});

test("filters: strategy, untagged, outcome and symbol search combine", () => {
  const s = sample();
  const [tcsFlat, rel, infy, tcsWin] = ids(s);
  let j = setTag(emptyJournal(), tcsWin, "Breakout");
  j = setTag(j, rel, "Breakout");
  j = setTag(j, infy, "Scalp");
  const rows = journalRows(s, j);
  assert.equal(filterRows(rows).length, 4);
  assert.deepEqual(filterRows(rows, { strategy: "Breakout" }).map((r) => r.id), [rel, tcsWin]);
  assert.deepEqual(filterRows(rows, { strategy: "UNTAGGED" }).map((r) => r.id), [tcsFlat]);
  assert.deepEqual(filterRows(rows, { outcome: "LOSS" }).map((r) => r.id), [infy]);
  assert.deepEqual(filterRows(rows, { outcome: "WIN" }).map((r) => r.id), [rel, tcsWin]);
  assert.deepEqual(filterRows(rows, { query: "  tcs" }).map((r) => r.id), [tcsFlat, tcsWin]);
  assert.deepEqual(filterRows(rows, { strategy: "Breakout", outcome: "WIN", query: "rel" }).map((r) => r.id), [rel]);
  assert.deepEqual(filterRows(rows, { strategy: "Scalp", outcome: "WIN" }), []);
});

test("strategy breakdown: counts, win rate (flat excluded), net P&L, Untagged last", () => {
  const s = sample();
  const [tcsFlat, rel, infy, tcsWin] = ids(s);
  let j = setTag(emptyJournal(), tcsWin, "Breakout");
  j = setTag(j, rel, "Breakout");
  j = setTag(j, infy, "Scalp");
  const b = strategyBreakdown(journalRows(s, j));
  assert.deepEqual(b.map((g) => g.name), ["Breakout", "Scalp", UNTAGGED]);
  assert.deepEqual([b[0].trades, b[0].wins, b[0].losses, b[0].net, b[0].winRate], [2, 2, 0, 300, 100]);
  assert.deepEqual([b[1].trades, b[1].net, b[1].winRate], [1, -100, 0]);
  assert.deepEqual([b[2].trades, b[2].net, b[2].winRate], [1, 0, null]); // only a flat trade: no win rate
  assert.equal(b.reduce((n, g) => n + g.trades, 0), 4);
  assert.deepEqual(strategyBreakdown([]), []);
});

test("CSV: header, one line per row, quoting, formula-injection guard and BOM", () => {
  const s = sample();
  const [tcsFlat, rel] = ids(s);
  let j = setTag(emptyJournal(), rel, "Breakout");
  j = setNote(j, rel, 'said "go", then\nwaited');
  j = setNote(j, tcsFlat, "=HYPERLINK(\"x\")");
  const csv = tradesToCsv(journalRows(s, j));
  assert.ok(csv.startsWith("\uFEFF#,Date,Symbol,Product,Strategy,Outcome,Qty,Entry,Exit,P&L,Return %,Cumulative P&L,Note\r\n"));
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 5);
  assert.ok(lines[2].includes(",RELIANCE.NS,MIS,Breakout,WIN,10,100,120,200,20,200,"));
  assert.ok(lines[2].endsWith('"said ""go"", then waited"'));
  assert.ok(lines[1].endsWith(",\"'=HYPERLINK(\"\"x\"\")\""));
  assert.ok(lines[3].includes(",INFY.NS,MIS,Untagged,LOSS,10,100,90,-100,-10,"));
  assert.equal(tradesToCsv([]).trimEnd().split("\r\n").length, 1);
});
