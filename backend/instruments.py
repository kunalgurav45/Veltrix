"""Instrument catalogue and deterministic search ranking."""
from __future__ import annotations
import json
import re
from pathlib import Path
from functools import lru_cache

DATA_PATH = Path(__file__).resolve().parent / "data" / "instruments.json"

@lru_cache(maxsize=1)
def load_instruments():
    with DATA_PATH.open(encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, list):
        raise ValueError("Instrument catalogue must be a JSON list")
    seen = set()
    for item in data:
        for field in ("symbol", "name", "exchange", "currency", "type"):
            if not item.get(field):
                raise ValueError(f"Instrument missing {field}")
        key = item["symbol"].upper()
        if key in seen:
            raise ValueError(f"Duplicate instrument symbol: {key}")
        seen.add(key)
    return data

def search_instruments(query: str, limit: int = 10, exchange: str | None = None, pool: list | None = None):
    q = re.sub(r"\s+", " ", (query or "").strip()).casefold()
    if not 1 <= limit <= 50:
        raise ValueError("limit must be between 1 and 50")
    items = load_instruments() if pool is None else pool  # `pool` lets market_assets search extra instruments
    if exchange:
        exchange = exchange.upper()
        items = [i for i in items if i["exchange"].upper() == exchange]
    if not q:
        return items[:limit]
    def rank(item):
        symbol = item["symbol"].casefold()
        base = item.get("base_symbol", "").casefold()
        aliases = [alias.casefold() for alias in item.get("aliases", [])]
        name = item["name"].casefold()
        if q in (symbol, base): score = 0
        elif q in aliases: score = 1
        elif symbol.startswith(q) or base.startswith(q): score = 1
        elif name.startswith(q): score = 2
        elif any(word.startswith(q) for word in re.findall(r"[a-z0-9]+", name)): score = 3
        elif len(q) >= 4 and (q in symbol or q in name): score = 4
        else: return None
        return (score, len(name), name)
    ranked = [(rank(i), i) for i in items]
    ranked = [(score, item) for score, item in ranked if score is not None]
    ranked.sort(key=lambda pair: pair[0])
    return [dict(item) for _, item in ranked[:limit]]
