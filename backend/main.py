import os
import re
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

import yfinance as yf
import pandas as pd
import numpy as np

try:
    from sklearn.linear_model import LinearRegression
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import Pipeline
except Exception:
    # sklearn/scipy DLL may be blocked by an Application Control policy; keep the server booting.
    LinearRegression = None
    StandardScaler = None
    Pipeline = None

from cache import TTLCache
from chart_data import (
    DATA_SOURCE,
    INTRADAY_NOTICE,
    INTRADAY_RANGES,
    NoChartData,
    build_intraday_payload,
    classify_provider_error,
    resolve_intraday_spec,
)
from instruments import load_instruments, search_instruments
from market_assets import has_fixed_currency, infer_currency, round_price, search_assets
from options_data import NoOptionChain, build_chain_payload, frame_rows
from auth_routes import router as auth_router


app = FastAPI(title="Stock Prediction API")

# Provider responses are cached briefly to reduce duplicate Yahoo requests.
# This is process-local caching, not a persistent or exchange-grade feed.
_market_cache = TTLCache(ttl_seconds=45, max_entries=256)
TICKER_PATTERN = re.compile(r"^\^?[A-Z0-9][A-Z0-9.^=-]{0,19}$")


def normalize_ticker(ticker: str) -> str:
    value = (ticker or "").strip().upper()
    if not value or not TICKER_PATTERN.fullmatch(value) or ".." in value or value.endswith("."):
        raise HTTPException(status_code=400, detail="Invalid stock symbol format")
    return value


def fetch_history_cached(ticker: str, period: str, interval: str, auto_adjust: bool = True):
    key = f"history:{ticker}:{period}:{interval}:{int(auto_adjust)}"

    def fetch():
        frame = yf.Ticker(ticker).history(period=period, interval=interval, auto_adjust=auto_adjust)
        # Return a defensive copy so callers cannot mutate cached data.
        return frame.copy(deep=True) if frame is not None else pd.DataFrame()

    frame = _market_cache.get_or_set(key, fetch)
    return frame.copy(deep=True) if frame is not None else pd.DataFrame()


# ---------------------------------------------------------------------------
# CORS: allow the local React dev server AND the deployed Vercel frontend.
# Extra origins can be added on Render via the CORS_ORIGINS env variable
# (comma separated, plain URLs, no trailing slash, no brackets).
# ---------------------------------------------------------------------------
_default_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://veltrix-navy-xi.vercel.app",
]
_extra_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Veltrix accounts: sign-up / login / OTP / sessions live in auth_routes.py (isolated module).
app.include_router(auth_router)


@app.get("/")
def home():
    return {
        "message": "Stock Prediction API is running"
    }


@app.get("/health")
def health():
    """Liveness check. Does not call the market data provider."""
    return {"status": "ok"}


@app.get("/instruments")
def get_instruments(exchange: str | None = None, instrument_type: Literal["equity", "index"] | None = None):
    """Return the bundled searchable instrument catalogue."""
    instruments = [dict(item) for item in load_instruments()]
    if exchange:
        instruments = [item for item in instruments if item["exchange"].upper() == exchange.upper()]
    if instrument_type:
        instruments = [item for item in instruments if item["type"] == instrument_type]
    return {"count": len(instruments), "instruments": instruments}


@app.get("/search")
def search_stock_symbols(
    q: str = Query(default="", max_length=80),
    limit: int = Query(default=10, ge=1, le=50),
    exchange: str | None = Query(default=None, max_length=8),
    category: Literal["all", "india", "global", "crypto", "commodities"] | None = Query(default=None),
):
    """Search known instruments by ticker or company name; does not call Yahoo.

    category is optional: without it the original India/US catalogue search runs unchanged. With it,
    crypto, commodities and global equities are included and an empty query lists featured assets.
    """
    if exchange and exchange.upper() not in {"NSE", "BSE", "US"}:
        raise HTTPException(status_code=400, detail="Unsupported exchange filter")
    try:
        if category:
            results = search_assets(q, limit=limit, exchange=exchange, category=category)
        else:
            results = search_instruments(q, limit=limit, exchange=exchange)
    except ValueError as error:
        raise HTTPException(status_code=400, detail="Market data provider request failed")
    return {"query": q, "count": len(results), "results": results}


def clean_history(data):
    """
    Convert Yahoo Finance result into a simple DataFrame.
    """

    if data is None or data.empty:
        return pd.DataFrame()

    data = data.reset_index()

    # Handle possible MultiIndex columns
    if isinstance(data.columns, pd.MultiIndex):
        data.columns = [
            col[0] if isinstance(col, tuple) else col
            for col in data.columns
        ]

    # Long histories can contain missing/non-finite prices or volumes.
    price_columns = ["Open", "High", "Low", "Close"]
    data[price_columns] = data[price_columns].apply(pd.to_numeric, errors="coerce")
    data = data.replace([np.inf, -np.inf], np.nan).dropna(subset=price_columns)
    data = data[data["Close"] > 0].copy()
    data["Volume"] = pd.to_numeric(data["Volume"], errors="coerce").fillna(0).clip(lower=0)
    date_column = "Datetime" if "Datetime" in data.columns else "Date"
    return data.dropna(subset=[date_column]).sort_values(date_column)


def stock_currency(stock, ticker):
    if ticker.endswith((".NS", ".BO")):
        return "INR"
    if has_fixed_currency(ticker):  # crypto pairs and futures: the ticker fixes the currency, no extra provider call
        return infer_currency(ticker)
    try:
        return stock.get_history_metadata().get("currency") or infer_currency(ticker)
    except Exception:
        return infer_currency(ticker)


@app.get("/stock/{ticker}")
def get_stock(
    ticker: str,
    period: Literal["1mo", "3mo", "6mo", "1y", "5y", "max"] = "1y",
):
    """
    Returns historical daily prices.
    """

    ticker = normalize_ticker(ticker)

    try:
        stock = yf.Ticker(ticker)

        data = fetch_history_cached(ticker, period, "1d", auto_adjust=True)

        data = clean_history(data)

        if data.empty:
            raise HTTPException(
                status_code=404,
                detail="Stock not found"
            )

        history = []

        for _, row in data.iterrows():
            history.append({
                "date": row["Date"].strftime("%Y-%m-%d"),
                "open": round_price(row["Open"]),
                "high": round_price(row["High"]),
                "low": round_price(row["Low"]),
                "close": round_price(row["Close"]),
                "volume": int(row["Volume"]),
            })

        latest = history[-1]

        return {
            "ticker": ticker,
            "currency": stock_currency(stock, ticker),
            "period": period,
            "available_from": history[0]["date"],
            "available_to": latest["date"],
            "latest_price": latest["close"],
            "history": history
        }

    except HTTPException:
        raise

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail="Market data provider request failed"
        )


@app.get("/intraday/{ticker}")
def get_intraday(
    ticker: str,
    range_key: Annotated[Literal["1D", "1W"], Query(alias="range")] = "1D",
    interval: Annotated[Literal["5m", "15m", "1h"] | None, Query()] = None,
):
    """
    Intraday OHLCV candles for the 1D (5-minute) and 1W (15-minute) chart ranges.
    The optional interval (5m, 15m or 1h) overrides the default bar size.

    Data comes from Yahoo Finance and may be delayed or incomplete. Earlier
    sessions are included before view_start_index purely so indicators are
    warmed up; the chart should only display candles from that index onwards.
    """

    ticker = normalize_ticker(ticker)
    spec = resolve_intraday_spec(range_key, interval)

    try:
        stock = yf.Ticker(ticker)
        raw = fetch_history_cached(ticker, spec["fetch_period"], spec["interval"], auto_adjust=True)
        payload = build_intraday_payload(clean_history(raw), range_key, interval)

    except NoChartData:
        raise HTTPException(
            status_code=404,
            detail=(
                "No intraday data is available for this symbol and range. "
                "The provider may not supply intraday bars for it."
            ),
        )

    except HTTPException:
        raise

    except Exception as error:
        status, detail = classify_provider_error(error)
        headers = {"Retry-After": "60"} if status == 429 else None
        raise HTTPException(status_code=status, detail=detail, headers=headers)

    return {
        "ticker": ticker,
        "currency": stock_currency(stock, ticker),
        "data_kind": "intraday",
        "source": DATA_SOURCE,
        "notice": INTRADAY_NOTICE,
        **payload,
    }


@app.get("/realtime/{ticker}")
def realtime_stock(ticker: str):
    """
    Fetches latest available intraday price.
    React will poll this endpoint every 30 seconds.
    """

    ticker = normalize_ticker(ticker)

    try:

        stock = yf.Ticker(ticker)

        data = fetch_history_cached(ticker, "1d", "1m", auto_adjust=True)

        data = clean_history(data)

        if data.empty:
            raise HTTPException(
                status_code=404,
                detail="No real-time data found"
            )

        latest = data.iloc[-1]

        date_column = (
            "Datetime"
            if "Datetime" in data.columns
            else "Date"
        )

        timestamp = latest[date_column]

        return {
            "ticker": ticker,
            "price": round_price(latest["Close"]),
            "open": round_price(latest["Open"]),
            "high": round_price(latest["High"]),
            "low": round_price(latest["Low"]),
            "volume": int(latest["Volume"]),
            "time": timestamp.isoformat()
        }

    except HTTPException:
        raise

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail="Market data provider request failed"
        )


@app.get("/predict/{ticker}")
def predict_stock(ticker: str, days: Annotated[int, Query(ge=1, le=30)] = 7):
    """
    Simple ML forecast.

    Features:
    - previous close
    - 5-day average
    - 10-day average
    - price momentum
    - previous volume

    Model:
    Linear Regression
    """

    ticker = normalize_ticker(ticker)

    try:

        stock = yf.Ticker(ticker)

        data = fetch_history_cached(ticker, "2y", "1d", auto_adjust=True)

        data = clean_history(data)

        if data.empty or len(data) < 50:
            raise HTTPException(
                status_code=400,
                detail="Not enough historical data"
            )

        df = data.copy()

        # Feature engineering

        df["lag_1"] = df["Close"].shift(1)

        df["ma_5"] = (
            df["Close"]
            .rolling(window=5)
            .mean()
            .shift(1)
        )

        df["ma_10"] = (
            df["Close"]
            .rolling(window=10)
            .mean()
            .shift(1)
        )

        df["momentum"] = (
            df["Close"]
            .pct_change()
            .shift(1)
        )

        df["volume_lag"] = df["Volume"].shift(1)

        df = df.dropna()

        features = [
            "lag_1",
            "ma_5",
            "ma_10",
            "momentum",
            "volume_lag"
        ]

        X = df[features]

        y = df["Close"]

        model = None

        if LinearRegression is not None:
            model = Pipeline([
                (
                    "scaler",
                    StandardScaler()
                ),
                (
                    "regression",
                    LinearRegression()
                )
            ])

            model.fit(X, y)

        # Start forecasting

        close_history = list(
            data["Close"].astype(float)
        )

        volume_history = list(
            data["Volume"].astype(float)
        )

        last_date = pd.Timestamp(
            data["Date"].iloc[-1]
        )

        future_dates = pd.bdate_range(
            start=last_date + pd.Timedelta(days=1),
            periods=days
        )

        predictions = []

        for future_date in future_dates:

            lag_1 = close_history[-1]

            ma_5 = np.mean(
                close_history[-5:]
            )

            ma_10 = np.mean(
                close_history[-10:]
            )

            previous = close_history[-2]

            momentum = (lag_1 - previous) / previous if previous else 0.0

            volume_lag = volume_history[-1]

            feature_frame = pd.DataFrame(
                [[
                    lag_1,
                    ma_5,
                    ma_10,
                    momentum,
                    volume_lag
                ]],
                columns=features
            )

            if LinearRegression is not None:
                predicted_price = float(
                    model.predict(
                        feature_frame
                    )[0]
                )
            else:
                # Safe fallback: flat forecast from the last known close
                predicted_price = float(lag_1)

            if not np.isfinite(predicted_price):
                raise HTTPException(status_code=422, detail="Unable to produce a finite forecast for this stock")

            # Prevent impossible negative values
            predicted_price = max(
                predicted_price,
                0
            )

            predictions.append({
                "date": future_date.strftime(
                    "%Y-%m-%d"
                ),
                "predicted": round_price(predicted_price)
            })

            # Add prediction so future prediction
            # can use previous predicted prices
            close_history.append(
                predicted_price
            )

            # Approximate volume using recent average
            volume_history.append(
                np.mean(volume_history[-5:])
            )

        current_price = float(
            data["Close"].iloc[-1]
        )

        final_prediction = predictions[-1][
            "predicted"
        ]

        predicted_change = (
            (
                final_prediction
                - current_price
            )
            / current_price
        ) * 100

        return {
            "ticker": ticker,
            "current_price": round_price(current_price),
            "days": days,
            "predicted_change_percent": round(
                predicted_change,
                2
            ),
            "predictions": predictions
        }

    except HTTPException:
        raise

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail="Market data provider request failed"
        )


@app.get("/options/{ticker}")
def get_option_chain(ticker: str, expiry: Annotated[str | None, Query(pattern=r"^\d{4}-\d{2}-\d{2}$")] = None):
    """
    Listed option chain (calls and puts) for one expiry, from Yahoo Finance.

    Yahoo lists options for many US symbols but generally not for Indian stocks or indices; in that case
    this returns 404 and the Option Chain screen falls back to its clearly-labelled simulated chain.
    Data is unofficial and may be delayed. Change in open interest is not provided by the source.
    """
    ticker = normalize_ticker(ticker)
    try:
        stock = yf.Ticker(ticker)
        expiries = list(_market_cache.get_or_set(f"opt-dates:{ticker}", lambda: tuple(stock.options or ())))
        if not expiries:
            raise NoOptionChain(ticker)
        chosen = expiry if expiry in expiries else expiries[0]

        def fetch_chain():
            chain = stock.option_chain(chosen)
            return frame_rows(chain.calls), frame_rows(chain.puts)

        calls, puts = _market_cache.get_or_set(f"opt-chain:{ticker}:{chosen}", fetch_chain)
        spot = None
        try:
            spot = stock.fast_info.get("last_price")
        except Exception:
            spot = None
        return build_chain_payload(ticker, spot, expiries, chosen, calls, puts)

    except NoOptionChain:
        raise HTTPException(status_code=404, detail="No listed options are available for this symbol from the data provider.")

    except HTTPException:
        raise

    except Exception as error:
        status, detail = classify_provider_error(error)
        headers = {"Retry-After": "60"} if status == 429 else None
        raise HTTPException(status_code=status, detail=detail, headers=headers)