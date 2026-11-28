// Pure helpers for company logos / symbol badges. No DOM, no network.
import { assetMark } from "../markets/assetMarks.js";
// Logos are only requested for symbols with a known company domain; everything
// else (indices, unknown tickers) renders the monogram badge directly.

const DOMAINS = {
  // India (NSE)
  "RELIANCE.NS": "ril.com", "HDFCBANK.NS": "hdfcbank.com", "ICICIBANK.NS": "icicibank.com",
  "BHARTIARTL.NS": "airtel.in", "INFY.NS": "infosys.com", "TCS.NS": "tcs.com", "LT.NS": "larsentoubro.com",
  "ITC.NS": "itcportal.com", "SBIN.NS": "sbi.co.in", "AXISBANK.NS": "axisbank.com", "KOTAKBANK.NS": "kotak.com",
  "M&M.NS": "mahindra.com", "BAJFINANCE.NS": "bajajfinserv.in", "HINDUNILVR.NS": "hul.co.in",
  "SUNPHARMA.NS": "sunpharma.com", "MARUTI.NS": "marutisuzuki.com", "TITAN.NS": "titancompany.in",
  "NTPC.NS": "ntpc.co.in", "TATASTEEL.NS": "tatasteel.com", "POWERGRID.NS": "powergrid.in",
  "ULTRACEMCO.NS": "ultratechcement.com", "ADANIPORTS.NS": "adaniports.com", "ONGC.NS": "ongcindia.com",
  "BEL.NS": "bel-india.in", "JSWSTEEL.NS": "jsw.in", "COALINDIA.NS": "coalindia.in", "TRENT.NS": "trentlimited.com",
  "BAJAJFINSV.NS": "bajajfinserv.in", "GRASIM.NS": "grasim.com", "HCLTECH.NS": "hcltech.com",
  "TECHM.NS": "techmahindra.com", "ASIANPAINT.NS": "asianpaints.com", "NESTLEIND.NS": "nestle.in",
  "CIPLA.NS": "cipla.com", "DRREDDY.NS": "drreddys.com", "EICHERMOT.NS": "eicher.in",
  "INDUSINDBK.NS": "indusind.com", "APOLLOHOSP.NS": "apollohospitals.com", "TATACONSUM.NS": "tataconsumer.com",
  "SHRIRAMFIN.NS": "shriramfinance.in", "ADANIENT.NS": "adani.com", "BAJAJ-AUTO.NS": "bajajauto.com",
  "HINDALCO.NS": "hindalco.com", "ETERNAL.NS": "eternal.com", "ZOMATO.NS": "eternal.com",
  "TMPV.NS": "tatamotors.com", "BSE.NS": "bseindia.com", "MAXHEALTH.NS": "maxhealthcare.in",
  "INDIGO.NS": "goindigo.in", "JIOFIN.NS": "jfs.in", "HEROMOTOCO.NS": "heromotocorp.com",
  "DMART.NS": "dmartindia.com", "PIDILITIND.NS": "pidilite.com", "DABUR.NS": "dabur.com",
  "GODREJCP.NS": "godrejcp.com", "HAVELLS.NS": "havells.com", "DLF.NS": "dlf.in", "HAL.NS": "hal-india.co.in",
  "IRCTC.NS": "irctc.co.in", "IOC.NS": "iocl.com", "PNB.NS": "pnbindia.in", "CANBK.NS": "canarabank.com",
  "BANKBARODA.NS": "bankofbaroda.in", "IDFCFIRSTB.NS": "idfcfirstbank.com", "FEDERALBNK.NS": "federalbank.co.in",
  "UNIONBANK.NS": "unionbankofindia.co.in", "PFC.NS": "pfcindia.com", "RECLTD.NS": "recindia.nic.in",
  "POLICYBZR.NS": "pbfintech.in", "PAYTM.NS": "paytm.com", "NYKAA.NS": "nykaa.com", "RVNL.NS": "rvnl.org",
  "CONCOR.NS": "concorindia.co.in", "NMDC.NS": "nmdc.co.in", "VEDL.NS": "vedantalimited.com",
  "SAIL.NS": "sail.co.in", "BIOCON.NS": "biocon.com", "LUPIN.NS": "lupin.com",
  // BSE listings of the same companies
  "TCS.BO": "tcs.com", "RELIANCE.BO": "ril.com", "INFY.BO": "infosys.com", "HDFCBANK.BO": "hdfcbank.com",
  // US
  AAPL: "apple.com", MSFT: "microsoft.com", NVDA: "nvidia.com", AMZN: "amazon.com", GOOGL: "abc.xyz",
  GOOG: "abc.xyz", META: "meta.com", TSLA: "tesla.com", "BRK-B": "berkshirehathaway.com", LLY: "lilly.com",
  AVGO: "broadcom.com", JPM: "jpmorganchase.com", V: "visa.com", WMT: "walmart.com", XOM: "exxonmobil.com",
  MA: "mastercard.com", ORCL: "oracle.com", COST: "costco.com", NFLX: "netflix.com", JNJ: "jnj.com",
  ABBV: "abbvie.com", HD: "homedepot.com", PG: "pg.com", BAC: "bankofamerica.com", KO: "coca-colacompany.com",
  AMD: "amd.com", CRM: "salesforce.com", ADBE: "adobe.com", CSCO: "cisco.com", INTC: "intel.com",
};

const INDEX_MARKS = { "^NSEI": "N50", "^BSESN": "SX", "^NSEBANK": "BNK", "^INDIAVIX": "VIX" };

export const normalizeSymbol = (symbol) => (typeof symbol === "string" ? symbol.trim().toUpperCase() : "");

/** Company domain for a symbol, or null when we have no confident mapping. */
export function logoDomain(symbol) {
  const key = normalizeSymbol(symbol);
  return Object.prototype.hasOwnProperty.call(DOMAINS, key) ? DOMAINS[key] : null;
}

/** Logo image URL (64px favicon-style icon) or null when no logo should be requested. */
export function logoUrl(symbol) {
  const domain = logoDomain(symbol);
  return domain ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64` : null;
}

/** Base ticker without exchange suffix: RELIANCE.NS -> RELIANCE, ^NSEI -> NSEI. */
export function baseTicker(symbol) {
  const key = normalizeSymbol(symbol).replace(/^\^/, "");
  return key.replace(/\.(NS|BO)$/, "");
}

/** Short text mark for the monogram badge: first letter for stocks, a compact mark for indices. */
export function monogram(symbol) {
  const key = normalizeSymbol(symbol);
  if (!key) return "?";
  if (INDEX_MARKS[key]) return INDEX_MARKS[key];
  const mark = assetMark(key); // crypto pairs, futures, commodity funds, numeric exchange codes
  if (mark) return mark;
  const base = baseTicker(key);
  const letters = base.replace(/[^A-Z0-9]/g, "");
  if (key.startsWith("^")) return letters.slice(0, 3) || "IX";
  return letters.slice(0, 1) || "?";
}

/** A loaded image this small is a generic placeholder icon, not a real logo: use the monogram. */
export const isUsableLogo = (width, height) => Number(width) > 16 && Number(height) > 16;
