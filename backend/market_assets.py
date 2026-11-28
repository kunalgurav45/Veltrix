"""Curated global assets (crypto, commodities, global equities) and asset-aware helpers.

Pure module: no FastAPI, no network. The bundled catalogue in data/instruments.json (122 India/US
instruments) is left untouched; this module layers curated extras on top of it for /search?category=...
Ticker symbols follow Yahoo Finance conventions and were not verified against the live provider here.
"""
from __future__ import annotations

import re

from instruments import load_instruments, search_instruments

CATEGORIES = ("all", "india", "global", "crypto", "commodities")

# Shown first (in this order) for an empty query, so the discovery list is useful before typing.
FEATURED = ("BTC-USD", "ETH-USD", "GC=F", "GOLDBEES.NS", "SI=F", "NVDA", "AAPL", "RELIANCE.NS")


def _asset(symbol, name, exchange, currency, kind, category, base=None, aliases=()):
    item = {"symbol": symbol, "name": name, "exchange": exchange, "currency": currency, "type": kind, "category": category}
    if base:
        item["base_symbol"] = base
    if aliases:
        item["aliases"] = list(aliases)
    return item


def _crypto(base, name, aliases=()):
    return _asset(f"{base}-USD", name, "CRYPTO", "USD", "crypto", "crypto", base=base, aliases=aliases)


CURATED = [
    # Crypto (quoted in USD)
    _crypto("BTC", "Bitcoin", ("xbt",)), _crypto("ETH", "Ethereum", ("ether",)), _crypto("SOL", "Solana"),
    _crypto("BNB", "BNB"), _crypto("XRP", "XRP", ("ripple",)), _crypto("ADA", "Cardano"), _crypto("DOGE", "Dogecoin"),
    _crypto("AVAX", "Avalanche"), _crypto("DOT", "Polkadot"), _crypto("LINK", "Chainlink"), _crypto("LTC", "Litecoin"),
    _crypto("TRX", "TRON"), _crypto("BCH", "Bitcoin Cash"), _crypto("XLM", "Stellar"),
    # Commodities: futures
    _asset("GC=F", "Gold Futures", "FUTURES", "USD", "commodity", "commodities", base="GOLD", aliases=("xau", "xauusd")),
    _asset("SI=F", "Silver Futures", "FUTURES", "USD", "commodity", "commodities", base="SILVER", aliases=("xag", "xagusd")),
    _asset("CL=F", "Crude Oil WTI Futures", "FUTURES", "USD", "commodity", "commodities", base="OIL", aliases=("wti",)),
    _asset("BZ=F", "Brent Crude Oil Futures", "FUTURES", "USD", "commodity", "commodities", base="BRENT"),
    _asset("NG=F", "Natural Gas Futures", "FUTURES", "USD", "commodity", "commodities", base="GAS"),
    _asset("HG=F", "Copper Futures", "FUTURES", "USD", "commodity", "commodities", base="COPPER"),
    _asset("PL=F", "Platinum Futures", "FUTURES", "USD", "commodity", "commodities", base="PLATINUM"),
    _asset("PA=F", "Palladium Futures", "FUTURES", "USD", "commodity", "commodities", base="PALLADIUM"),
    # Commodities: exchange-traded funds
    _asset("GOLDBEES.NS", "Nippon India ETF Gold BeES", "NSE", "INR", "etf", "commodities", base="GOLDBEES"),
    _asset("SILVERBEES.NS", "Nippon India ETF Silver BeES", "NSE", "INR", "etf", "commodities", base="SILVERBEES"),
    _asset("GLD", "SPDR Gold Shares", "US", "USD", "etf", "commodities"),
    _asset("SLV", "iShares Silver Trust", "US", "USD", "etf", "commodities"),
    # Global equities outside the bundled US/India catalogue
    _asset("7203.T", "Toyota Motor", "TSE", "JPY", "equity", "global", base="7203"),
    _asset("6758.T", "Sony Group", "TSE", "JPY", "equity", "global", base="6758"),
    _asset("SAP.DE", "SAP SE", "XETRA", "EUR", "equity", "global", base="SAP"),
    _asset("SIE.DE", "Siemens", "XETRA", "EUR", "equity", "global", base="SIE"),
    _asset("VOD.L", "Vodafone Group", "LSE", "GBp", "equity", "global", base="VOD"),
    _asset("HSBA.L", "HSBC Holdings", "LSE", "GBp", "equity", "global", base="HSBA"),
    _asset("SHEL.L", "Shell plc", "LSE", "GBp", "equity", "global", base="SHEL"),
    _asset("AZN.L", "AstraZeneca", "LSE", "GBp", "equity", "global", base="AZN"),
    _asset("0700.HK", "Tencent Holdings", "HKEX", "HKD", "equity", "global", base="0700"),
    _asset("9988.HK", "Alibaba Group", "HKEX", "HKD", "equity", "global", base="9988"),
    _asset("MC.PA", "LVMH", "PARIS", "EUR", "equity", "global", base="MC"),
    _asset("ASML", "ASML Holding", "US", "USD", "equity", "global"),
    _asset("TSM", "Taiwan Semiconductor (ADR)", "US", "USD", "equity", "global"),
]

_QUOTE_CURRENCY = {"USDT": "USD", "USDC": "USD"}
_CRYPTO_QUOTES = ("USDT", "USDC", "USD", "EUR", "GBP", "INR", "JPY", "CAD", "AUD", "BTC", "ETH")
_SUFFIX_CURRENCY = {
    "NS": "INR", "BO": "INR", "L": "GBp", "T": "JPY", "DE": "EUR", "F": "EUR", "PA": "EUR", "AS": "EUR", "MI": "EUR",
    "MC": "EUR", "HE": "EUR", "BR": "EUR", "LS": "EUR", "VI": "EUR", "SW": "CHF", "HK": "HKD", "TO": "CAD", "V": "CAD",
    "AX": "AUD", "NZ": "NZD", "SI": "SGD", "KS": "KRW", "KQ": "KRW", "TW": "TWD", "SS": "CNY", "SZ": "CNY",
    "SA": "BRL", "MX": "MXN", "ST": "SEK", "CO": "DKK", "OL": "NOK",
}
_INDIA_INDEX_PREFIXES = ("^NSE", "^BSE", "^CNX", "^INDIAVIX")


def infer_currency(ticker: str) -> str | None:
    """Best-effort currency from the ticker text alone; None when it cannot be known (e.g. most ^indices)."""
    key = (ticker or "").strip().upper()
    if not key:
        return None
    if key.startswith("^"):
        return "INR" if key.startswith(_INDIA_INDEX_PREFIXES) else None
    if key.endswith("=F"):
        return "USD"
    if "-" in key:
        base, _, quote = key.rpartition("-")
        if base and quote in _CRYPTO_QUOTES:
            return _QUOTE_CURRENCY.get(quote, quote)
    if "." in key:
        return _SUFFIX_CURRENCY.get(key.rpartition(".")[2])
    return "USD" if "=" not in key else None


_CRYPTO_PAIR = re.compile(r"^[A-Z0-9]{2,10}-(?:%s)$" % "|".join(_CRYPTO_QUOTES))


def has_fixed_currency(ticker: str) -> bool:
    """True when the ticker text alone fixes the currency (India listings, crypto pairs, futures)."""
    key = (ticker or "").strip().upper()
    return key.endswith((".NS", ".BO", "=F")) or bool(_CRYPTO_PAIR.match(key))


def round_price(value: float) -> float:
    """Round a price for JSON: 2 decimals as before for anything >= 1, more for sub-1 prices (small crypto)."""
    magnitude = abs(float(value))
    if magnitude == 0 or magnitude >= 1:
        return round(float(value), 2)
    return round(float(value), 4 if magnitude >= 0.01 else 8)


def category_of(item: dict) -> str:
    if item.get("category"):
        return item["category"]
    return "india" if item["exchange"].upper() in {"NSE", "BSE"} else "global"


def asset_pool() -> list[dict]:
    """Bundled catalogue plus curated extras, each tagged with a category. Catalogue entries win on duplicates."""
    pool = [{**item, "category": category_of(item)} for item in load_instruments()]
    known = {item["symbol"].upper() for item in pool}
    pool.extend(dict(item) for item in CURATED if item["symbol"].upper() not in known)
    return pool


def search_assets(query: str, limit: int = 10, exchange: str | None = None, category: str = "all"):
    """Search the combined pool. An empty query lists FEATURED first, then the rest of the category."""
    if category not in CATEGORIES:
        raise ValueError(f"category must be one of {', '.join(CATEGORIES)}")
    pool = asset_pool()
    if category != "all":
        pool = [item for item in pool if item["category"] == category]
    if exchange:
        pool = [item for item in pool if item["exchange"].upper() == exchange.upper()]
    if (query or "").strip():
        return search_instruments(query, limit=limit, pool=pool)
    if not 1 <= limit <= 50:
        raise ValueError("limit must be between 1 and 50")
    order = {symbol: index for index, symbol in enumerate(FEATURED)}
    ranked = sorted(enumerate(pool), key=lambda pair: (order.get(pair[1]["symbol"], len(order)), pair[0]))
    return [dict(item) for _, item in ranked[:limit]]
