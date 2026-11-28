// Currency-aware price formatting with asset-aware precision. Pure: no DOM, no network.
import { cleanCurrency } from "./assetClass.js";

const PENCE = new Set(["GBp", "GBX"]);

/**
 * Decimal places for a price. Everything at or above 1 keeps the historical 2 decimals, so existing
 * stocks, indices and INR values render exactly as before; only sub-1 prices (small-cap crypto) get more.
 */
export function priceDigits(reference) {
  const value = Math.abs(Number(reference));
  if (!Number.isFinite(value) || value === 0 || value >= 1) return 2;
  return value >= 0.01 ? 4 : 6;
}

/** Same as priceDigits, taken from the smallest close in a candle list (axis precision for a whole chart). */
export function chartPriceDigits(candles) {
  let lowest = Infinity;
  for (const candle of candles ?? []) {
    const low = Math.abs(Number(candle?.low ?? candle?.close));
    if (Number.isFinite(low) && low > 0 && low < lowest) lowest = low;
  }
  return Number.isFinite(lowest) ? priceDigits(lowest) : 2;
}

const plain = (value, digits, locale = "en-US") => new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

/**
 * Format a price. INR uses lakh grouping and ₹, USD gives $, pence-quoted LSE prices print as 1,234.50p,
 * and a missing or malformed currency code falls back to a plain number instead of throwing.
 */
export function formatMoney(value, currency, digits = 2) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "--";
  const code = cleanCurrency(currency);
  if (code && PENCE.has(code)) return `${plain(value, digits, "en-GB")}p`;
  const locale = code === "INR" ? "en-IN" : "en-US";
  try {
    return new Intl.NumberFormat(locale, {
      ...(code ? { style: "currency", currency: code } : {}), minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return plain(value, digits, locale);
  }
}
