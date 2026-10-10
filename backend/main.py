from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

import yfinance as yf
import pandas as pd
import numpy as np

from sklearn.linear_model import LinearRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline


app = FastAPI(title="Stock Prediction API")


# Allow React to communicate with Python
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=(
        r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def home():
    return {
        "message": "Stock Prediction API is running"
    }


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
    try:
        return stock.get_history_metadata().get("currency") or None
    except Exception:
        return None


@app.get("/stock/{ticker}")
def get_stock(
    ticker: str,
    period: Literal["1mo", "3mo", "6mo", "1y", "5y", "max"] = "1y",
):
    """
    Returns historical daily prices.
    """

    ticker = ticker.upper().strip()

    try:
        stock = yf.Ticker(ticker)

        data = stock.history(
            period=period,
            interval="1d",
            auto_adjust=True
        )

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
                "open": round(float(row["Open"]), 2),
                "high": round(float(row["High"]), 2),
                "low": round(float(row["Low"]), 2),
                "close": round(float(row["Close"]), 2),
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
            detail=str(error)
        )


@app.get("/realtime/{ticker}")
def realtime_stock(ticker: str):
    """
    Fetches latest available intraday price.
    React will poll this endpoint every 30 seconds.
    """

    ticker = ticker.upper().strip()

    try:

        stock = yf.Ticker(ticker)

        data = stock.history(
            period="1d",
            interval="1m",
            auto_adjust=True
        )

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
            "price": round(float(latest["Close"]), 2),
            "open": round(float(latest["Open"]), 2),
            "high": round(float(latest["High"]), 2),
            "low": round(float(latest["Low"]), 2),
            "volume": int(latest["Volume"]),
            "time": timestamp.isoformat()
        }

    except HTTPException:
        raise

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=str(error)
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

    ticker = ticker.upper().strip()

    try:

        stock = yf.Ticker(ticker)

        data = stock.history(
            period="2y",
            interval="1d",
            auto_adjust=True
        )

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

            predicted_price = float(
                model.predict(
                    feature_frame
                )[0]
            )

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
                "predicted": round(
                    predicted_price,
                    2
                )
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
            "current_price": round(
                current_price,
                2
            ),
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
            detail=str(error)
        )
