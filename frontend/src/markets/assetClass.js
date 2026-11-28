// Pure asset-class helpers for global equities, crypto and commodities. No DOM, no network.
// Everything here is derived from the ticker text (Yahoo Finance conventions); the data API's own
// currency always wins where it exists, except for .NS / .BO listings, which are always INR.

export const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "india", label: "India" },
  { id: "global", label: "Global" },
  { id: "crypto", label: "Crypto" },
  { id: "commodities", label: "Commodities" },
];

// Exchange suffix -> [default currency, short exchange label]. "GBp" = pence, which is how Yahoo quotes LSE stocks.
const SUFFIXES = {
  NS: ["INR", "NSE"], BO: ["INR", "BSE"], L: ["GBp", "LSE"], T: ["JPY", "TSE"], DE: ["EUR", "XETRA"], F: ["EUR", "FRA"],
  PA: ["EUR", "PARIS"], AS: ["EUR", "AMS"], MI: ["EUR", "MILAN"], MC: ["EUR", "MADRID"], HE: ["EUR", "HELSINKI"],
  BR: ["EUR", "BRUSSELS"], LS: ["EUR", "LISBON"], VI: ["EUR", "VIENNA"], SW: ["CHF", "SIX"], HK: ["HKD", "HKEX"],
  TO: ["CAD", "TSX"], V: ["CAD", "TSXV"], AX: ["AUD", "ASX"], NZ: ["NZD", "NZX"], SI: ["SGD", "SGX"],
  KS: ["KRW", "KRX"], KQ: ["KRW", "KOSDAQ"], TW: ["TWD", "TWSE"], SS: ["CNY", "SSE"], SZ: ["CNY", "SZSE"],
  SA: ["BRL", "B3"], MX: ["MXN", "BMV"], ST: ["SEK", "STO"], CO: ["DKK", "CPH"], OL: ["NOK", "OSLO"],
};

// Index symbols whose currency is known; any other ^SYMBOL is left to the data API.
const INDEX_CURRENCY = {
  "^NSEI": "INR", "^BSESN": "INR", "^NSEBANK": "INR", "^INDIAVIX": "INR",
  "^GSPC": "USD", "^DJI": "USD", "^IXIC": "USD", "^RUT": "USD", "^VIX": "USD",
  "^FTSE": "GBP", "^N225": "JPY", "^GDAXI": "EUR", "^HSI": "HKD",
};

// Gold / silver / oil exchange-traded funds are commodity exposure even though they list on an equity exchange.
const COMMODITY_FUNDS = new Set(["GOLDBEES.NS", "SILVERBEES.NS", "GLD", "SLV", "IAU", "USO"]);

const CRYPTO_QUOTES = ["USDT", "USDC", "USD", "EUR", "GBP", "INR", "JPY", "CAD", "AUD", "BTC", "ETH"];
const CRYPTO_PAIR = new RegExp(`^([A-Z0-9]{2,10})-(${CRYPTO_QUOTES.join("|")})$`);
const FUTURES = /^([A-Z0-9]{1,6})=F$/;
const ISO_CURRENCY = /^[A-Za-z]{3}$/;

export const normalizeSymbol = (symbol) => (typeof symbol === "string" ? symbol.trim().toUpperCase() : "");

function suffixOf(symbol) {
  const match = /\.([A-Z]{1,2})$/.exec(symbol);
  return match && Object.prototype.hasOwnProperty.call(SUFFIXES, match[1]) ? match[1] : null;
}

/** "BTC-USD" -> { base: "BTC", quote: "USD" }, or null for anything that is not a crypto pair. */
export function parseCryptoPair(symbol) {
  const match = CRYPTO_PAIR.exec(normalizeSymbol(symbol));
  return match ? { base: match[1], quote: match[2] } : null;
}

/**
 * Classify a Yahoo-style ticker.
 * assetClass: "india" | "global" | "crypto" | "commodity" | "index" | "unknown"
 * currency is null when the ticker alone does not tell us (the data API's value is used then).
 */
export function classifyAsset(symbol) {
  const key = normalizeSymbol(symbol);
  if (!key) return { symbol: key, assetClass: "unknown", currency: null, exchange: "" };

  if (key.startsWith("^")) {
    return { symbol: key, assetClass: "index", currency: INDEX_CURRENCY[key] ?? null, exchange: "INDEX" };
  }
  const pair = parseCryptoPair(key);
  if (pair) {
    const currency = pair.quote === "USDT" || pair.quote === "USDC" ? "USD" : pair.quote;
    return { symbol: key, assetClass: "crypto", currency, exchange: "CRYPTO" };
  }
  if (FUTURES.test(key)) return { symbol: key, assetClass: "commodity", currency: "USD", exchange: "FUT" };

  const suffix = suffixOf(key);
  if (suffix) {
    const [currency, exchange] = SUFFIXES[suffix];
    const assetClass = COMMODITY_FUNDS.has(key) ? "commodity" : suffix === "NS" || suffix === "BO" ? "india" : "global";
    return { symbol: key, assetClass, currency, exchange };
  }
  if (key.includes(".") || key.includes("=")) return { symbol: key, assetClass: "global", currency: null, exchange: "" };
  return { symbol: key, assetClass: COMMODITY_FUNDS.has(key) ? "commodity" : "global", currency: "USD", exchange: "US" };
}

/** Short exchange tag for watchlist rows: NSE, BSE, INDEX, CRYPTO, FUT, LSE, TSE, XETRA ... US. */
export const exchangeLabel = (symbol) => classifyAsset(symbol).exchange || "US";

/** Keep a well-formed 3-letter currency code (case preserved for pence codes like GBp), else null. */
export function cleanCurrency(code) {
  if (typeof code !== "string" || !ISO_CURRENCY.test(code.trim())) return null;
  const value = code.trim();
  return value === "GBp" ? value : value.toUpperCase();
}

/**
 * Currency to display for a symbol. .NS / .BO are always INR (this is what the INR paper-trading
 * guards rely on); otherwise the data API's code wins and the ticker-derived currency fills gaps.
 */
export function resolveCurrency(symbol, apiCurrency) {
  const asset = classifyAsset(symbol);
  if (asset.exchange === "NSE" || asset.exchange === "BSE") return "INR";
  return cleanCurrency(apiCurrency) || asset.currency || undefined;
}

/**
 * Whether the toolbar's market selector (.NS / .BO) may be appended to a typed symbol.
 * BTC-USD, GC=F and ^indices are complete as typed.
 */
export const appendsMarketSuffix = (symbol) => {
  const key = normalizeSymbol(symbol);
  return Boolean(key) && !key.startsWith("^") && !key.includes("=") && !parseCryptoPair(key);
};
