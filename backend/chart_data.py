"""Pure helpers for the Phase 2 chart endpoints.

Nothing here talks to the network or to FastAPI, so it can be unit-tested with
plain pandas frames. Prices come straight from the provider response; nothing
is interpolated, filled in or invented.
"""
from __future__ import annotations

import re

import pandas as pd

from market_assets import round_price

DATA_SOURCE = "Yahoo Finance via yfinance (unofficial)"
INTRADAY_NOTICE = (
    "Intraday bars come from Yahoo Finance and may be delayed, incomplete or "
    "missing. This is not an exchange-grade real-time feed."
)

# Each range fetches extra earlier sessions so indicators (SMA 50, MACD, ...)
# are already "warmed up" when the visible window starts. `sessions` is how many
# of the most recent trading sessions are actually shown.
INTRADAY_RANGES = {
    "1D": {"fetch_period": "5d", "interval": "5m", "interval_label": "5 minutes", "sessions": 1},
    "1W": {"fetch_period": "1mo", "interval": "15m", "interval_label": "15 minutes", "sessions": 5},
}

# Optional bar sizes for the intraday ranges. Omitting `interval` keeps the original
# behaviour (1D -> 5m, 1W -> 15m). The fetch period must reach back far enough to
# warm up indicators such as SMA 50 before the visible window starts.
INTRADAY_INTERVALS = {
    "5m": "5 minutes",
    "15m": "15 minutes",
    "1h": "1 hour",
}
_FETCH_PERIODS = {
    ("1D", "5m"): "5d", ("1D", "15m"): "5d", ("1D", "1h"): "1mo",
    ("1W", "5m"): "1mo", ("1W", "15m"): "1mo", ("1W", "1h"): "1mo",
}


def resolve_intraday_spec(range_key: str, interval: str | None = None) -> dict:
    """Return the fetch/display spec for a range, optionally with a chosen bar size."""
    if range_key not in INTRADAY_RANGES:
        raise ValueError(f"Unsupported intraday range: {range_key}")
    spec = dict(INTRADAY_RANGES[range_key])
    if interval is None or interval == spec["interval"]:
        return spec
    if interval not in INTRADAY_INTERVALS:
        raise ValueError(f"Unsupported intraday interval: {interval}")
    spec.update(
        interval=interval,
        interval_label=INTRADAY_INTERVALS[interval],
        fetch_period=_FETCH_PERIODS[(range_key, interval)],
    )
    return spec


class NoChartData(Exception):
    """The provider returned no usable candles for the request."""


def _date_column(frame: pd.DataFrame) -> str:
    for name in ("Datetime", "Date"):
        if name in frame.columns:
            return name
    raise NoChartData("Provider response has no timestamp column")


def build_intraday_payload(frame: pd.DataFrame, range_key: str, interval: str | None = None) -> dict:
    """Shape a cleaned intraday frame (see main.clean_history) for the chart.

    `time` is the exchange's *wall-clock* time encoded as seconds since the
    epoch (i.e. 09:15 in Mumbai is sent as 09:15 "UTC"). The chart library
    renders UTC, so axis labels show exchange-local time with no timezone maths
    in the browser. `last_bar_time` carries the real ISO timestamp with offset.
    """
    spec = resolve_intraday_spec(range_key, interval)
    if frame is None or frame.empty:
        raise NoChartData("No intraday candles returned")

    column = _date_column(frame)
    data = frame.copy()
    stamps = pd.to_datetime(data[column])
    data = data.assign(_ts=stamps)
    data = data.dropna(subset=["_ts"]).sort_values("_ts")
    data = data.drop_duplicates(subset="_ts", keep="last")
    if data.empty:
        raise NoChartData("No intraday candles returned")

    real_ts = data["_ts"]
    wall = real_ts.dt.tz_localize(None) if real_ts.dt.tz is not None else real_ts
    epoch = pd.Timestamp("1970-01-01")
    seconds = ((wall - epoch) // pd.Timedelta(seconds=1)).astype("int64").tolist()

    sessions = wall.dt.date
    ordered_sessions = list(dict.fromkeys(sessions.tolist()))
    visible_sessions = set(ordered_sessions[-spec["sessions"]:])
    view_start_index = next(i for i, day in enumerate(sessions.tolist()) if day in visible_sessions)

    candles = [
        {
            "time": int(seconds[i]),
            "open": round_price(row.Open),
            "high": round_price(row.High),
            "low": round_price(row.Low),
            "close": round_price(row.Close),
            "volume": int(row.Volume),
        }
        for i, row in enumerate(data.itertuples(index=False))
    ]

    return {
        "range": range_key,
        "interval": spec["interval"],
        "interval_label": spec["interval_label"],
        "candles": candles,
        "view_start_index": int(view_start_index),
        "session_dates": [day.isoformat() for day in ordered_sessions if day in visible_sessions],
        "available_from": wall.iloc[view_start_index].isoformat(),
        "available_to": wall.iloc[-1].isoformat(),
        "last_bar_time": real_ts.iloc[-1].isoformat(),
        "time_basis": "exchange_wall_clock_as_utc_seconds",
    }


_RATE_LIMIT = re.compile(r"too many requests|rate.?limit|\b429\b", re.IGNORECASE)
_TIMEOUT = re.compile(r"timed? ?out|timeout", re.IGNORECASE)
_CONNECTION = re.compile(r"connection|name resolution|network is unreachable|max retries", re.IGNORECASE)


def classify_provider_error(error: BaseException) -> tuple[int, str]:
    """Map a provider/library exception to (HTTP status, safe public message).

    The raw exception text is never returned to the client.
    """
    haystack = f"{type(error).__name__} {error}"
    if _RATE_LIMIT.search(haystack):
        return 429, "The market data provider is rate limiting requests. Please wait a minute and try again."
    if _TIMEOUT.search(haystack):
        return 504, "The market data provider timed out. Please try again."
    if _CONNECTION.search(haystack):
        return 503, "Unable to reach the market data provider. Please try again shortly."
    return 502, "Market data provider request failed"
