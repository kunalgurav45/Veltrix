"""Option-chain helpers: turn a provider option chain into the JSON shape the Veltrix Option Chain module reads.

Pure Python on purpose (no FastAPI / yfinance import) so it can be unit tested offline. Yahoo Finance does
not publish a "change in open interest" figure, so that field is always None here; the UI shows "--"
rather than inventing one.
"""
from __future__ import annotations

import math
from datetime import date, datetime

OPTIONS_NOTICE = (
    "Option chain from Yahoo Finance. It is unofficial, may be delayed or incomplete, and does not include "
    "change in open interest."
)


class NoOptionChain(Exception):
    """The provider has no listed options for this symbol (common for Indian stocks and indices)."""


def _number(value, minimum=None):
    """Finite float or None. NaN, inf, bools and non-numbers become None."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(result):
        return None
    if minimum is not None and result < minimum:
        return None
    return result


def _whole(value):
    result = _number(value, minimum=0)
    return None if result is None else int(round(result))


def clean_expiry(value):
    """ISO date string (YYYY-MM-DD) or None."""
    if isinstance(value, (date, datetime)):
        return value.strftime("%Y-%m-%d")
    try:
        return datetime.strptime(str(value), "%Y-%m-%d").strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        return None


def normalize_rows(rows):
    """Provider rows -> sorted list of {strike, last, bid, ask, volume, oi, iv, change, oi_change}.

    Rows without a usable strike are dropped; duplicate strikes keep the first row. Yahoo reports
    implied volatility as a fraction (0.25 = 25%), which is converted to percent here. A zero IV is
    treated as "not available" because Yahoo uses 0 / ~0 when it could not solve for it.
    """
    seen = {}
    for row in rows or []:
        strike = _number(row.get("strike"), minimum=0)
        if strike is None or strike <= 0 or strike in seen:
            continue
        iv = _number(row.get("impliedVolatility"), minimum=0)
        seen[strike] = {
            "strike": strike,
            "last": _number(row.get("lastPrice"), minimum=0),
            "bid": _number(row.get("bid"), minimum=0),
            "ask": _number(row.get("ask"), minimum=0),
            "volume": _whole(row.get("volume")),
            "oi": _whole(row.get("openInterest")),
            "iv": round(iv * 100, 2) if iv and iv > 0.0001 else None,
            "change": _number(row.get("change")),
            "oi_change": None,
        }
    return [seen[key] for key in sorted(seen)]


def frame_rows(frame):
    """A pandas DataFrame (or anything list-of-dict like) -> list of dict rows."""
    if frame is None:
        return []
    if hasattr(frame, "to_dict"):
        try:
            return frame.to_dict("records")
        except TypeError:
            return list(frame)
    return list(frame)


def build_chain_payload(ticker, spot, expiries, expiry, calls, puts):
    """Assemble the response body. `expiries` is every listed date; `expiry` the one the rows belong to."""
    clean_dates = [d for d in (clean_expiry(item) for item in expiries or []) if d]
    call_rows = normalize_rows(calls)
    put_rows = normalize_rows(puts)
    if not clean_dates or not (call_rows or put_rows):
        raise NoOptionChain(ticker)
    chosen = clean_expiry(expiry)
    if chosen not in clean_dates:
        chosen = clean_dates[0]
    return {
        "ticker": ticker,
        "spot": _number(spot, minimum=0),
        "expiries": clean_dates,
        "expiry": chosen,
        "calls": call_rows,
        "puts": put_rows,
        "data_kind": "options",
        "source": "Yahoo Finance (unofficial, may be delayed)",
        "notice": OPTIONS_NOTICE,
    }
