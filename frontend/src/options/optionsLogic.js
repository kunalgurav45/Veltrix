/**
 * Pure option-chain logic (no React, no browser APIs) so it can be unit tested.
 *
 * Two chain sources share one shape: { source, symbol, spot, expiry, expiries, rows: [{ strike, ce, pe }] }.
 *  - "live": listed options returned by the backend /options endpoint (Yahoo Finance, unofficial / may be delayed).
 *  - "simulated": a MODEL chain. Premiums come from Black-Scholes at the current spot with an assumed IV smile;
 *    open interest, volume and change in OI are deterministic pseudo-random placeholders. It is NOT market data
 *    and the UI labels it as such everywhere.
 */
import { STORAGE_KEY, initialState, parseState } from "../paper/paperLogic.js";

export const OPTION_STORAGE_KEY = `${STORAGE_KEY}_options`;
export const RISK_FREE_RATE = 0.07;
export const SIM_STRIKES_EACH_SIDE = 20;
export const DEFAULT_LOT_SIZE = 50;

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

// ---------- Black-Scholes -------------------------------------------------------------------------------

/** Standard normal CDF (Abramowitz & Stegun 26.2.17, error < 1e-7). */
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const density = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const tail = density * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - tail : tail;
}

/** European option value. `vol` is a fraction (0.2 = 20%). Falls back to intrinsic value when time or vol is ~0. */
export function blackScholes({ spot, strike, years, vol, rate = RISK_FREE_RATE, type }) {
  if (!Number.isFinite(spot) || !Number.isFinite(strike)) return 0;
  const intrinsic = type === "CE" ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  if (!(spot > 0) || !(strike > 0) || !(years > 0) || !(vol > 0)) return intrinsic;
  const root = vol * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * years) / root;
  const d2 = d1 - root;
  const discounted = strike * Math.exp(-rate * years);
  return type === "CE" ? spot * normCdf(d1) - discounted * normCdf(d2) : discounted * normCdf(-d2) - spot * normCdf(-d1);
}

// ---------- strikes and expiries ------------------------------------------------------------------------

const STEPS = [0.5, 1, 2.5, 5, 10, 20, 25, 50, 100, 250, 500];

/** A tidy strike spacing (about 0.4% of spot) for the simulated chain. */
export function strikeStep(spot) {
  if (!(spot > 0)) return 1;
  const target = spot * 0.004;
  return STEPS.reduce((best, step) => (Math.abs(step - target) < Math.abs(best - target) ? step : best), STEPS[0]);
}

export function atmStrike(spot, step) {
  return Number((Math.round(spot / step) * step).toFixed(2));
}

const pad = (value) => String(value).padStart(2, "0");
export const isoDate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const EXPIRY_CLOSE = "15:30:00";

/** Next `count` weekly (Thursday) model expiries. Today counts only while it is before the 15:30 close. */
export function nextExpiries(now = new Date(), count = 4) {
  const result = [];
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let guard = 0; result.length < count && guard < 60; guard += 1) {
    const close = new Date(`${isoDate(day)}T${EXPIRY_CLOSE}`);
    if (day.getDay() === 4 && close > now) result.push(isoDate(day));
    day.setDate(day.getDate() + 1);
  }
  return result;
}

/** Years from `now` to the 15:30 close of the expiry date, never below one hour so the model stays finite. */
export function yearsToExpiry(expiry, now = new Date()) {
  const end = new Date(`${expiry}T${EXPIRY_CLOSE}`);
  const years = (end.getTime() - now.getTime()) / (365 * 24 * 3600 * 1000);
  return Number.isFinite(years) ? Math.max(years, 1 / (365 * 24)) : 1 / 365;
}

// ---------- contract naming -----------------------------------------------------------------------------

export const contractSymbol = (underlying, expiry, strike, type) => `${underlying} ${expiry} ${strike}${type}`;
const CONTRACT = /^(.+) (\d{4}-\d{2}-\d{2}) (\d+(?:\.\d+)?)(CE|PE)$/;

export function parseContract(symbol) {
  const match = CONTRACT.exec(symbol || "");
  return match ? { underlying: match[1], expiry: match[2], strike: Number(match[3]), type: match[4] } : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "RELIANCE 05 Nov 1400 CE" style label for display. */
export function contractLabel(symbol) {
  const parsed = parseContract(symbol);
  if (!parsed) return symbol;
  const [, month, day] = parsed.expiry.split("-");
  return `${parsed.underlying.replace(/\.(NS|BO)$/, "")} ${day} ${MONTHS[Number(month) - 1]} ${parsed.strike} ${parsed.type}`;
}

// ---------- simulated (model) chain ---------------------------------------------------------------------

/** Deterministic number in [0, 1) from a string, so the simulated chain does not flicker between refreshes. */
export function unitHash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const roundTick = (value) => Math.max(0.05, Math.round(value / 0.05) * 0.05);
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Model IV (percent) and premium for one contract at `spot`. Same inputs always give the same answer. */
export function simulateOption({ symbol, expiry, strike, type, spot, now = new Date() }) {
  const m = Math.log(strike / spot);
  const wobble = (unitHash(`${symbol}|${expiry}|${strike}|${type}|iv`) - 0.5) * 0.8;
  const iv = Math.max(5, round2(18 + 300 * m * m + 40 * Math.max(0, -m) + wobble));
  const value = blackScholes({ spot, strike, years: yearsToExpiry(expiry, now), vol: iv / 100, type });
  return { iv, last: round2(roundTick(value)) };
}

function simulatedLeg({ symbol, expiry, strike, type, spot, step, now }) {
  const distance = Math.round((strike - spot) / step);
  const bell = Math.exp(-(distance * distance) / (2 * 8 * 8));
  // Calls pile up above the spot (resistance) and puts below it (support), like a typical chain.
  const lean = type === "CE" ? sigmoid(distance / 6) : sigmoid(-distance / 6);
  const bump = Math.round(strike / step) % 5 === 0 ? 1.45 : 1;
  const key = `${symbol}|${expiry}|${strike}|${type}`;
  const oi = Math.round((1200000 * bell * (0.7 + 0.6 * lean) * bump * (0.65 + 0.7 * unitHash(`${key}|oi`))) / 25) * 25;
  const volume = Math.round(oi * (0.03 + 0.25 * unitHash(`${key}|vol`)) * (0.35 + 0.65 * bell));
  const oiChange = Math.round((oi * (unitHash(`${key}|chg`) - 0.42) * 0.25) / 25) * 25;
  const { iv, last } = simulateOption({ symbol, expiry, strike, type, spot, now });
  return { last, iv, volume, oi, oi_change: oiChange, change: null, simulated: true };
}

export function buildSimulatedChain({ symbol, spot, expiry, expiries, now = new Date() }) {
  const step = strikeStep(spot);
  const atm = atmStrike(spot, step);
  const rows = [];
  for (let i = -SIM_STRIKES_EACH_SIDE; i <= SIM_STRIKES_EACH_SIDE; i += 1) {
    const strike = Number((atm + i * step).toFixed(2));
    if (strike <= 0) continue;
    rows.push({
      strike,
      ce: simulatedLeg({ symbol, expiry, strike, type: "CE", spot, step, now }),
      pe: simulatedLeg({ symbol, expiry, strike, type: "PE", spot, step, now }),
    });
  }
  return { source: "simulated", symbol, spot, expiry, expiries, rows, step, asOf: now };
}

// ---------- live chain from the backend -----------------------------------------------------------------

const leg = (row) => (row ? {
  last: isNum(row.last) ? row.last : null, iv: isNum(row.iv) ? row.iv : null,
  volume: isNum(row.volume) ? row.volume : null, oi: isNum(row.oi) ? row.oi : null,
  oi_change: isNum(row.oi_change) ? row.oi_change : null, change: isNum(row.change) ? row.change : null,
} : null);

/** Backend /options payload -> chain shape. Returns null when the payload has no usable strikes. */
export function chainFromApi(payload, symbol, spotOverride) {
  if (!payload || !Array.isArray(payload.calls) || !Array.isArray(payload.puts)) return null;
  const map = new Map();
  for (const row of payload.calls) if (isNum(row?.strike) && row.strike > 0) map.set(row.strike, { strike: row.strike, ce: leg(row), pe: null });
  for (const row of payload.puts) {
    if (!isNum(row?.strike) || row.strike <= 0) continue;
    const existing = map.get(row.strike);
    if (existing) existing.pe = leg(row);
    else map.set(row.strike, { strike: row.strike, ce: null, pe: leg(row) });
  }
  const rows = [...map.values()].sort((a, b) => a.strike - b.strike);
  if (!rows.length) return null;
  const spot = isNum(spotOverride) && spotOverride > 0 ? spotOverride : isNum(payload.spot) && payload.spot > 0 ? payload.spot : null;
  return { source: "live", symbol, spot, expiry: payload.expiry, expiries: payload.expiries || [], rows, step: null };
}

// ---------- views and metrics ---------------------------------------------------------------------------

export function atmIndex(rows, spot) {
  if (!rows.length || !(spot > 0)) return -1;
  let best = 0;
  rows.forEach((row, index) => { if (Math.abs(row.strike - spot) < Math.abs(rows[best].strike - spot)) best = index; });
  return best;
}

/** The rows shown on screen: `width` strikes either side of the strike nearest the spot. */
export function windowRows(rows, spot, width) {
  const centre = atmIndex(rows, spot);
  if (centre < 0) return rows.slice(0, width * 2 + 1);
  return rows.slice(Math.max(0, centre - width), centre + width + 1);
}

const sumOf = (rows, side, field) => rows.reduce((total, row) => total + (isNum(row[side]?.[field]) ? row[side][field] : 0), 0);
const hasAny = (rows, side, field) => rows.some((row) => isNum(row[side]?.[field]));

export const SENTIMENT_BANDS = [
  { max: 0.7, label: "Bearish", tone: "down", note: "Calls dominate open interest." },
  { max: 0.9, label: "Mildly bearish", tone: "down", note: "Slightly more call than put open interest." },
  { max: 1.1, label: "Neutral", tone: "flat", note: "Call and put open interest are balanced." },
  { max: 1.3, label: "Mildly bullish", tone: "up", note: "Slightly more put than call open interest." },
  { max: Infinity, label: "Bullish", tone: "up", note: "Puts dominate open interest." },
];

export function sentimentFor(pcr) {
  if (!isNum(pcr)) return { label: "No data", tone: "flat", note: "Open interest is not available for this expiry." };
  return SENTIMENT_BANDS.find((band) => pcr < band.max);
}

/** Strike where option writers would pay out the least at expiry (needs open interest on at least one side). */
export function maxPain(rows) {
  if (!rows.length || !(hasAny(rows, "ce", "oi") || hasAny(rows, "pe", "oi"))) return null;
  let best = null;
  for (const candidate of rows) {
    let pain = 0;
    for (const row of rows) {
      pain += (row.ce?.oi || 0) * Math.max(0, candidate.strike - row.strike);
      pain += (row.pe?.oi || 0) * Math.max(0, row.strike - candidate.strike);
    }
    if (best === null || pain < best.pain) best = { strike: candidate.strike, pain };
  }
  return best.strike;
}

const peak = (rows, side) => {
  let top = null;
  for (const row of rows) if (isNum(row[side]?.oi) && row[side].oi > 0 && (top === null || row[side].oi > top.oi)) top = { strike: row.strike, oi: row[side].oi };
  return top;
};

/** PCR, sentiment and the headline derivatives numbers over the WHOLE chain (not just the strikes on screen). */
export function summarizeChain(chain) {
  const rows = chain?.rows || [];
  const callOi = sumOf(rows, "ce", "oi");
  const putOi = sumOf(rows, "pe", "oi");
  const callVol = sumOf(rows, "ce", "volume");
  const putVol = sumOf(rows, "pe", "volume");
  const pcr = callOi > 0 && hasAny(rows, "pe", "oi") ? putOi / callOi : null;
  const pcrVolume = callVol > 0 && hasAny(rows, "pe", "volume") ? putVol / callVol : null;
  const centre = atmIndex(rows, chain?.spot);
  const atmRow = centre >= 0 ? rows[centre] : null;
  const atmIvs = [atmRow?.ce?.iv, atmRow?.pe?.iv].filter(isNum);
  return {
    callOi, putOi, callVol, putVol, pcr, pcrVolume, sentiment: sentimentFor(pcr),
    callOiChange: hasAny(rows, "ce", "oi_change") ? sumOf(rows, "ce", "oi_change") : null,
    putOiChange: hasAny(rows, "pe", "oi_change") ? sumOf(rows, "pe", "oi_change") : null,
    maxPain: maxPain(rows), resistance: peak(rows, "ce"), support: peak(rows, "pe"),
    atmStrike: atmRow ? atmRow.strike : null,
    atmIv: atmIvs.length ? round2(atmIvs.reduce((a, b) => a + b, 0) / atmIvs.length) : null,
  };
}

/** Price lookup for open option positions: contract symbol -> premium, or null when it cannot be priced honestly. */
export function priceContract(chain, symbol, now = chain?.asOf || new Date()) {
  const parsed = parseContract(symbol);
  if (!parsed || !chain || parsed.underlying !== chain.symbol) return null;
  if (chain.source === "simulated") {
    return isNum(chain.spot) && chain.spot > 0 ? simulateOption({ symbol: chain.symbol, expiry: parsed.expiry, strike: parsed.strike, type: parsed.type, spot: chain.spot, now }).last : null;
  }
  if (parsed.expiry !== chain.expiry) return null;
  const row = chain.rows.find((item) => item.strike === parsed.strike);
  const value = row?.[parsed.type === "CE" ? "ce" : "pe"]?.last;
  return isNum(value) && value > 0 ? value : null;
}

// ---------- paper ledger (separate from the main wallet) ------------------------------------------------

export function loadOptionLedger(storage) {
  try {
    const stored = storage.getItem(OPTION_STORAGE_KEY);
    return stored === null ? initialState() : parseState(stored);
  } catch { return initialState(); }
}

/** Indian-style short count: 1.2K, 4.67L (lakh), 2.43Cr (crore). Locale independent; "--" when missing. */
export function compactCount(value) {
  if (!isNum(value)) return "--";
  const size = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const short = (divisor, unit) => `${sign}${Number((size / divisor).toFixed(2))}${unit}`;
  if (size >= 1e7) return short(1e7, "Cr");
  if (size >= 1e5) return short(1e5, "L");
  if (size >= 1e3) return short(1e3, "K");
  return String(value);
}
