"""HTTP tests for the Phase 2 /intraday endpoint (yfinance mocked, no network)."""
import unittest
from unittest.mock import MagicMock, patch

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

import main


def intraday_frame(sessions=("2026-10-07", "2026-10-08"), bars=8):
    stamps = []
    for day in sessions:
        stamps += list(pd.date_range(f"{day} 09:15", periods=bars, freq="5min", tz="Asia/Kolkata"))
    prices = np.linspace(100, 120, len(stamps))
    return pd.DataFrame({
        "Open": prices, "High": prices + 1, "Low": prices - 1, "Close": prices,
        "Volume": np.full(len(stamps), 500),
    }, index=pd.DatetimeIndex(stamps, name="Datetime"))


class IntradayApiTests(unittest.TestCase):
    def setUp(self):
        main._market_cache.clear()
        self.client = TestClient(main.app)
        self.stock = MagicMock()
        self.stock.history.return_value = intraday_frame()
        self.stock.get_history_metadata.return_value = {"currency": "USD"}
        patcher = patch("main.yf.Ticker", return_value=self.stock)
        self.ticker = patcher.start()
        self.addCleanup(patcher.stop)

    def test_one_day_response_shape_and_labels(self):
        response = self.client.get("/intraday/RELIANCE.NS?range=1D")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["currency"], "INR")
        self.assertEqual(data["data_kind"], "intraday")
        self.assertEqual(data["interval"], "5m")
        self.assertEqual(len(data["candles"]), 16)
        self.assertEqual(data["view_start_index"], 8)
        self.assertIn("delayed", data["notice"].lower())
        self.assertNotIn("real-time", data["notice"].lower().replace("not an exchange-grade real-time feed", ""))
        self.stock.history.assert_called_with(period="5d", interval="5m", auto_adjust=True)

    def test_week_range_uses_15_minute_bars(self):
        response = self.client.get("/intraday/AAPL?range=1W")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["interval"], "15m")
        self.stock.history.assert_called_with(period="1mo", interval="15m", auto_adjust=True)

    def test_interval_param_selects_bar_size(self):
        response = self.client.get("/intraday/AAPL?range=1D&interval=1h")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["interval"], "1h")
        self.stock.history.assert_called_with(period="1mo", interval="1h", auto_adjust=True)

    def test_unknown_interval_is_rejected_before_the_provider(self):
        self.assertEqual(self.client.get("/intraday/AAPL?interval=3m").status_code, 422)
        self.ticker.assert_not_called()

    def test_default_range_is_one_day(self):
        self.assertEqual(self.client.get("/intraday/AAPL").json()["range"], "1D")

    def test_invalid_input_never_reaches_provider(self):
        self.assertEqual(self.client.get("/intraday/AAPL?range=1M").status_code, 422)
        self.assertEqual(self.client.get("/intraday/BAD$SYMBOL").status_code, 400)
        self.ticker.assert_not_called()

    def test_empty_provider_data_is_404_not_fabricated(self):
        self.stock.history.return_value = pd.DataFrame()
        response = self.client.get("/intraday/ZZZZ")
        self.assertEqual(response.status_code, 404)
        self.assertIn("No intraday data", response.json()["detail"])

    def test_rate_limit_maps_to_429_with_retry_after(self):
        self.stock.history.side_effect = RuntimeError("Too Many Requests. Rate limited.")
        response = self.client.get("/intraday/AAPL")
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.headers.get("retry-after"), "60")

    def test_provider_failure_is_502_without_leaking_details(self):
        self.stock.history.side_effect = ValueError("secret stack detail")
        response = self.client.get("/intraday/AAPL")
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("secret", response.text)

    def test_existing_stock_endpoint_contract_is_unchanged(self):
        daily = pd.DataFrame({
            "Open": [1.0, 2.0], "High": [2.0, 3.0], "Low": [0.5, 1.5], "Close": [1.5, 2.5], "Volume": [10, 20],
        }, index=pd.bdate_range("2026-10-01", periods=2, name="Date"))
        self.stock.history.return_value = daily
        data = self.client.get("/stock/AAPL?period=1mo").json()
        self.assertEqual(set(data), {"ticker", "currency", "period", "available_from",
                                     "available_to", "latest_price", "history"})
        self.assertEqual(set(data["history"][0]), {"date", "open", "high", "low", "close", "volume"})


class HealthTests(unittest.TestCase):
    def test_health_is_ok_and_never_calls_the_provider(self):
        with patch("main.yf.Ticker") as ticker:
            response = TestClient(main.app).get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})
        ticker.assert_not_called()


if __name__ == "__main__":
    unittest.main()
