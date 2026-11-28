import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORIES, appendsMarketSuffix, assetMark, chartPriceDigits, classifyAsset, cleanCurrency, exchangeLabel, formatMoney, parseCryptoPair,
  priceDigits, resolveCurrency,
} from "../src/markets/index.js";
import { buildLegend, formatPrice } from "../src/chart/chartData.js";
import { logoUrl, monogram } from "../src/logos/logoLogic.js";
import { blockReason } from "../src/scalper/scalperLogic.js";

test("quick-filter categories are All, India, Global, Crypto, Commodities in that order", () => {
  assert.deepEqual(CATEGORIES.map((c) => c.label), ["All", "India", "Global", "Crypto", "Commodities"]);
  assert.deepEqual(CATEGORIES.map((c) => c.id), ["all", "india", "global", "crypto", "commodities"]);
});

test("global equity, crypto and commodity tickers are all recognised", () => {
  const cases = {
    "RELIANCE.NS": ["india", "INR", "NSE"], "TCS.BO": ["india", "INR", "BSE"], AAPL: ["global", "USD", "US"], NVDA: ["global", "USD", "US"],
    "VOD.L": ["global", "GBp", "LSE"], "7203.T": ["global", "JPY", "TSE"], "SAP.DE": ["global", "EUR", "XETRA"], "0700.HK": ["global", "HKD", "HKEX"],
    "BTC-USD": ["crypto", "USD", "CRYPTO"], "ETH-USD": ["crypto", "USD", "CRYPTO"], "SOL-USD": ["crypto", "USD", "CRYPTO"],
    "GC=F": ["commodity", "USD", "FUT"], "SI=F": ["commodity", "USD", "FUT"], "CL=F": ["commodity", "USD", "FUT"],
    "GOLDBEES.NS": ["commodity", "INR", "NSE"], "^NSEI": ["index", "INR", "INDEX"], "^GSPC": ["index", "USD", "INDEX"],
  };
  for (const [symbol, [assetClass, currency, exchange]] of Object.entries(cases)) {
    const asset = classifyAsset(symbol);
    assert.deepEqual([asset.assetClass, asset.currency, asset.exchange], [assetClass, currency, exchange], symbol);
    assert.equal(exchangeLabel(symbol), exchange, symbol);
  }
  assert.equal(classifyAsset("^FTSEMIB").currency, null); // unknown index: the data API decides
  assert.equal(classifyAsset("").assetClass, "unknown");
  assert.equal(exchangeLabel("XYZ.QQ"), "US"); // unrecognised suffix keeps the watchlist's historic default
  assert.equal(classifyAsset(" btc-usd ").symbol, "BTC-USD");
});

test("Yahoo-style hyphenated US tickers are not mistaken for crypto pairs", () => {
  assert.equal(parseCryptoPair("BRK-B"), null);
  assert.deepEqual(parseCryptoPair("BTC-USD"), { base: "BTC", quote: "USD" });
  assert.equal(classifyAsset("BRK-B").assetClass, "global");
  assert.equal(classifyAsset("BTC-USDT").currency, "USD");
  assert.equal(classifyAsset("BTC-INR").currency, "INR");
});

test("currency: INR for .NS/.BO always, USD for crypto, futures and US names, the API wins elsewhere", () => {
  assert.equal(resolveCurrency("RELIANCE.NS", undefined), "INR");
  assert.equal(resolveCurrency("TCS.BO", "USD"), "INR"); // INR paper-trading guard cannot be bypassed by a bad provider value
  assert.equal(resolveCurrency("GOLDBEES.NS", null), "INR");
  for (const symbol of ["BTC-USD", "ETH-USD", "SOL-USD", "GC=F", "SI=F", "CL=F", "AAPL", "NVDA"]) assert.equal(resolveCurrency(symbol, undefined), "USD", symbol);
  assert.equal(resolveCurrency("SAP.DE", "EUR"), "EUR");
  assert.equal(resolveCurrency("SAP.DE", undefined), "EUR");
  assert.equal(resolveCurrency("VOD.L", "GBp"), "GBp");
  assert.equal(resolveCurrency("^FTSEMIB", undefined), undefined);
  assert.equal(resolveCurrency("AAPL", "not-a-code"), "USD");
  assert.equal(cleanCurrency("usd"), "USD");
  assert.equal(cleanCurrency("USDT"), null);
  assert.equal(cleanCurrency(null), null);
});

test("resolved currency keeps the existing INR-only paper and scalper guards intact", () => {
  const ctx = (symbol, apiCurrency) => ({ symbol, price: 100, currency: resolveCurrency(symbol, apiCurrency) });
  assert.equal(blockReason(ctx("RELIANCE.NS", "INR")), ""); // Indian stocks and GOLDBEES stay tradable in the INR wallet
  assert.equal(blockReason(ctx("GOLDBEES.NS", undefined)), "");
  assert.equal(blockReason(ctx("TCS.BO", "USD")), ""); // a bad provider value cannot flip an INR listing
  assert.match(blockReason(ctx("BTC-USD", "USD")), /Paper wallet is in ₹; BTC-USD trades in USD/);
  assert.match(blockReason(ctx("GC=F", undefined)), /trades in USD/);
  assert.match(blockReason(ctx("AAPL", "USD")), /trades in USD/);
  assert.match(blockReason({ symbol: "RELIANCE.NS", price: 100, currency: undefined }), /Waiting for the stock's currency/); // pre-load state is unchanged
});

test("market suffix from the toolbar is never glued onto complete symbols", () => {
  for (const symbol of ["BTC-USD", "ETH-USD", "GC=F", "SI=F", "^NSEI", "BTC-USDT"]) assert.equal(appendsMarketSuffix(symbol), false, symbol);
  for (const symbol of ["RELIANCE", "TCS", "AAPL", "BRK-B"]) assert.equal(appendsMarketSuffix(symbol), true, symbol);
  assert.equal(appendsMarketSuffix(""), false);
});

test("formatting: ₹ for INR, $ for USD, identical to the previous output at 2 decimals", () => {
  assert.equal(formatPrice(1234567.891, "INR"), "₹12,34,567.89");
  assert.equal(formatPrice(1234.5, "USD"), "$1,234.50");
  assert.equal(formatPrice(2650.1, "USD"), "$2,650.10");
  assert.equal(formatPrice(97123.456, "USD"), "$97,123.46");
  assert.equal(formatPrice(150, undefined), "150.00");
  assert.equal(formatPrice(null, "USD"), "--");
  assert.equal(formatMoney(Number.NaN, "INR"), "--");
  assert.equal(formatMoney(0.45, "INR"), "₹0.45"); // P&L style values keep 2 decimals
});

test("formatting never throws on odd currency codes and handles pence and euro", () => {
  assert.equal(formatMoney(12.5, "USDT"), "12.50");
  assert.equal(formatMoney(12.5, ""), "12.50");
  assert.equal(formatMoney(1234.5, "GBp"), "1,234.50p");
  assert.equal(formatMoney(1234.5, "GBX"), "1,234.50p");
  assert.match(formatMoney(1234.5, "EUR"), /€1,234\.50/);
  assert.match(formatMoney(2845, "JPY"), /¥2,845\.00/);
});

test("precision follows the magnitude: 2 decimals from 1.00 up, more for sub-1 crypto", () => {
  assert.equal(priceDigits(97000), 2);
  assert.equal(priceDigits(1), 2);
  assert.equal(priceDigits(0.5234), 4);
  assert.equal(priceDigits(0.00001234), 6);
  assert.equal(priceDigits(undefined), 2);
  assert.equal(priceDigits(0), 2);
  assert.equal(formatMoney(0.5234, "USD", priceDigits(0.5234)), "$0.5234");
  assert.equal(formatMoney(0.00001234, "USD", priceDigits(0.00001234)), "$0.000012");
  assert.equal(chartPriceDigits([{ low: 2650, close: 2660 }, { low: 2600, close: 2620 }]), 2);
  assert.equal(chartPriceDigits([{ low: 0.4, close: 0.5 }, { low: 0.52, close: 0.6 }]), 4);
  assert.equal(chartPriceDigits([]), 2);
  assert.equal(chartPriceDigits(undefined), 2);
});

test("legend (chart tooltip) uses the asset's precision and currency symbol", () => {
  const candle = { time: "2026-11-27", open: 0.5, high: 0.55, low: 0.48, close: 0.52, volume: 1000 };
  const indicators = {};
  const sub = buildLegend({ candle, previousClose: 0.5, indicators, index: 0, enabled: {}, currency: "USD", digits: 4 });
  assert.deepEqual(sub.ohlc.map((row) => row.value), ["$0.5000", "$0.5500", "$0.4800", "$0.5200"]);
  const usual = buildLegend({ candle: { ...candle, open: 97000, high: 97500, low: 96000, close: 97200 }, previousClose: 96500, indicators, index: 0, enabled: {}, currency: "USD" });
  assert.equal(usual.ohlc[3].value, "$97,200.00");
});

test("monograms for crypto and commodity tickers", () => {
  const cases = {
    "BTC-USD": "BTC", "ETH-USD": "ETH", "SOL-USD": "SOL", "DOGE-USD": "DOGE", "GC=F": "GOLD", "SI=F": "SLV", "CL=F": "OIL",
    "GOLDBEES.NS": "GOLD", "SILVERBEES.NS": "SLV", "7203.T": "7203", "0700.HK": "0700",
  };
  for (const [symbol, mark] of Object.entries(cases)) assert.equal(monogram(symbol), mark, symbol);
  assert.equal(monogram(" btc-usd "), "BTC");
  assert.equal(assetMark("AAPL"), null);
  assert.equal(assetMark("ZZ=F"), "ZZ");
});

test("existing monograms are unchanged and new assets never request a remote logo", () => {
  assert.equal(monogram("RELIANCE.NS"), "R");
  assert.equal(monogram("AAPL"), "A");
  assert.equal(monogram("BRK-B"), "B");
  assert.equal(monogram("VOD.L"), "V");
  assert.equal(monogram("^NSEI"), "N50");
  for (const symbol of ["BTC-USD", "ETH-USD", "GC=F", "SI=F", "CL=F", "GOLDBEES.NS", "7203.T"]) assert.equal(logoUrl(symbol), null, symbol);
  assert.match(logoUrl("RELIANCE.NS"), /^https:\/\/www\.google\.com\/s2\/favicons/);
});
