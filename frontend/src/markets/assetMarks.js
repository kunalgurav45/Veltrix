// Monogram marks for crypto and commodity tickers. Pure helper, used by logos/logoLogic.js.
// These assets never request a remote logo: they always render the styled badge (no broken images).
import { normalizeSymbol, parseCryptoPair } from "./assetClass.js";

const FUTURES_MARKS = {
  "GC=F": "GOLD", "SI=F": "SLV", "CL=F": "OIL", "BZ=F": "BRNT", "NG=F": "GAS", "HG=F": "CU", "PL=F": "PLT", "PA=F": "PAL",
  "ZC=F": "CORN", "ZW=F": "WHT", "ZS=F": "SOY", "KC=F": "COFE", "SB=F": "SUGR", "CT=F": "COT",
};
const FUND_MARKS = { "GOLDBEES.NS": "GOLD", "SILVERBEES.NS": "SLV" };
const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);

/** Badge text for a crypto pair, futures contract, commodity fund or numeric exchange code; null when the default applies. */
export function assetMark(symbol) {
  const key = normalizeSymbol(symbol);
  if (!key) return null;
  const pair = parseCryptoPair(key);
  if (pair) return pair.base.slice(0, 4);
  const known = own(FUTURES_MARKS, key) || own(FUND_MARKS, key);
  if (known) return known;
  const futures = /^([A-Z0-9]{1,6})=F$/.exec(key);
  if (futures) return futures[1].slice(0, 4);
  const numeric = /^(\d{3,6})\.[A-Z]{1,2}$/.exec(key); // 7203.T, 0700.HK: a letter would be meaningless
  return numeric ? numeric[1].slice(0, 4) : null;
}
