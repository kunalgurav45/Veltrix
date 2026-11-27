/**
 * Pure Trading Journal logic (no React, no browser APIs) so it can be unit tested.
 *
 * The journal is a thin layer on top of the existing closed-trade list from analyticsLogic.closedTrades():
 *  - it never changes the paper wallet, the analytics maths or their storage key;
 *  - strategy tags and notes live in their own localStorage entry, keyed by the closed trade's id.
 */
import { closedTrades } from "../paper/analyticsLogic.js";

export const JOURNAL_KEY = "veltrixTradeJournal_v1";
export const PRESET_TAGS = ["Breakout", "Scalp", "VWAP Bounce", "Trend Follow", "Reversal"];
export const UNTAGGED = "Untagged";
export const MAX_TAG_LENGTH = 24;
export const MAX_NOTE_LENGTH = 500;
export const MAX_CUSTOM_TAGS = 20;

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const emptyJournal = () => ({ tags: {}, notes: {}, custom: [] });

/** Collapse whitespace and cap the length. Returns "" for anything that is not a usable tag. */
export function normalizeTag(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_LENGTH).trim();
}

const sameTag = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Returns the canonical spelling of a tag: a preset or already-saved custom tag wins over a different casing. */
export function canonicalTag(raw, custom = []) {
  const tag = normalizeTag(raw);
  if (!tag) return "";
  if (sameTag(tag, UNTAGGED)) return "";
  return [...PRESET_TAGS, ...custom].find((known) => sameTag(known, tag)) ?? tag;
}

/** Parse stored JSON defensively; anything malformed falls back to an empty journal. */
export function parseJournal(raw) {
  try {
    const data = JSON.parse(raw);
    if (!isPlainObject(data)) return emptyJournal();
    const custom = [];
    if (Array.isArray(data.custom)) {
      for (const item of data.custom) {
        const tag = normalizeTag(item);
        if (tag && !sameTag(tag, UNTAGGED) && ![...PRESET_TAGS, ...custom].some((known) => sameTag(known, tag))) custom.push(tag);
      }
    }
    const tags = {};
    if (isPlainObject(data.tags)) {
      for (const [id, value] of Object.entries(data.tags)) {
        const tag = canonicalTag(value, custom);
        if (tag) tags[id] = tag;
      }
    }
    const notes = {};
    if (isPlainObject(data.notes)) {
      for (const [id, value] of Object.entries(data.notes)) {
        if (typeof value === "string" && value.trim()) notes[id] = value.slice(0, MAX_NOTE_LENGTH);
      }
    }
    return { tags, notes, custom: custom.slice(0, MAX_CUSTOM_TAGS) };
  } catch {
    return emptyJournal();
  }
}

/** Set (or clear, with "") the strategy tag of one trade. A new non-preset tag is remembered as a custom tag. */
export function setTag(journal, id, rawTag) {
  const tag = canonicalTag(rawTag, journal.custom);
  const tags = { ...journal.tags };
  if (!tag) {
    delete tags[id];
    return { ...journal, tags };
  }
  tags[id] = tag;
  const known = [...PRESET_TAGS, ...journal.custom].some((item) => sameTag(item, tag));
  const custom = known ? journal.custom : [...journal.custom, tag].slice(-MAX_CUSTOM_TAGS);
  return { ...journal, tags, custom };
}

/** Set (or clear, when blank) the note of one trade. */
export function setNote(journal, id, rawNote) {
  const notes = { ...journal.notes };
  const note = typeof rawNote === "string" ? rawNote.slice(0, MAX_NOTE_LENGTH) : "";
  if (note.trim()) notes[id] = note;
  else delete notes[id];
  return { ...journal, notes };
}

/** Drop tags and notes of trades that are no longer in the wallet log (it keeps only the latest trades). */
export function pruneJournal(journal, ids) {
  const keep = new Set(ids);
  const tags = Object.fromEntries(Object.entries(journal.tags).filter(([id]) => keep.has(id)));
  const notes = Object.fromEntries(Object.entries(journal.notes).filter(([id]) => keep.has(id)));
  const unchanged = Object.keys(tags).length === Object.keys(journal.tags).length
    && Object.keys(notes).length === Object.keys(journal.notes).length;
  return unchanged ? journal : { ...journal, tags, notes };
}

/** Closed trades (newest first) joined with their tag, note and outcome. */
export function journalRows(state, journal) {
  return closedTrades(state?.trades).reverse().map((trade) => ({
    ...trade,
    tag: journal.tags[trade.id] ?? "",
    note: journal.notes[trade.id] ?? "",
    outcome: trade.pnl > 0 ? "WIN" : trade.pnl < 0 ? "LOSS" : "FLAT",
  }));
}

/** Tags offered in the selector: presets first, then saved custom tags. */
export const allTags = (journal) => [...PRESET_TAGS, ...journal.custom];

/**
 * Filter rows. strategy: "ALL" | "UNTAGGED" | a tag name. outcome: "ALL" | "WIN" | "LOSS".
 * query matches the symbol, case-insensitively.
 */
export function filterRows(rows, { strategy = "ALL", outcome = "ALL", query = "" } = {}) {
  const needle = String(query).trim().toLowerCase();
  return rows.filter((row) => {
    if (strategy === "UNTAGGED" ? row.tag !== "" : strategy !== "ALL" && row.tag !== strategy) return false;
    if (outcome !== "ALL" && row.outcome !== outcome) return false;
    return needle === "" || row.symbol.toLowerCase().includes(needle);
  });
}

/** Per-strategy trade count, win rate (wins / decided trades, flat excluded, as in the analytics view) and net P&L. */
export function strategyBreakdown(rows) {
  const groups = new Map();
  for (const row of rows) {
    const name = row.tag || UNTAGGED;
    const group = groups.get(name) ?? { name, trades: 0, wins: 0, losses: 0, net: 0 };
    group.trades += 1;
    if (row.pnl > 0) group.wins += 1;
    else if (row.pnl < 0) group.losses += 1;
    group.net += row.pnl;
    groups.set(name, group);
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      net: round2(group.net),
      winRate: group.wins + group.losses > 0 ? (group.wins / (group.wins + group.losses)) * 100 : null,
    }))
    // Biggest contributors first; Untagged always last so it never hides the named strategies.
    .sort((a, b) => (a.name === UNTAGGED) - (b.name === UNTAGGED) || b.trades - a.trades || a.name.localeCompare(b.name));
}

const CSV_HEADER = ["#", "Date", "Symbol", "Product", "Strategy", "Outcome", "Qty", "Entry", "Exit", "P&L", "Return %", "Cumulative P&L", "Note"];

/** Quote a text cell. Cells that start with = + - @ are prefixed with ' so a spreadsheet never runs them as formulas. */
function textCell(value) {
  let text = String(value ?? "").replace(/\r\n|\r|\n/g, " ");
  if (/^[=+\-@\t]/.test(text)) text = `'${text}`;
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const numberCell = (value) => (typeof value === "number" && Number.isFinite(value) ? String(value) : "");

/** CSV text (with a UTF-8 BOM so Excel reads it correctly) for the given rows, in the order given. */
export function tradesToCsv(rows) {
  const lines = [CSV_HEADER.join(",")];
  for (const row of rows) {
    lines.push([
      numberCell(row.n),
      textCell(typeof row.time === "number" ? new Date(row.time).toISOString() : ""),
      textCell(row.symbol), textCell(row.product), textCell(row.tag || UNTAGGED), textCell(row.outcome),
      numberCell(row.qty), numberCell(row.entry), numberCell(row.exit), numberCell(row.pnl),
      numberCell(row.returnPct == null ? null : round2(row.returnPct)), numberCell(row.cumulative),
      textCell(row.note),
    ].join(","));
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
