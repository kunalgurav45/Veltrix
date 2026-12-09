import unittest
from unittest.mock import MagicMock, patch

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from main import app


class StockApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        prices = np.linspace(100, 140, 80)
        self.history = pd.DataFrame({
            "Open": prices, "High": prices + 1, "Low": prices - 1,
            "Close": prices, "Volume": np.full(80, 1000),
        }, index=pd.bdate_range("2025-01-01", periods=80, name="Date"))
        self.stock = MagicMock()
        self.stock.history.return_value = self.history
        self.stock.get_history_metadata.return_value = {"currency": "USD"}
        self.patcher = patch("main.yf.Ticker", return_value=self.stock)
        self.ticker = self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def test_max_history_and_currency(self):
        for ticker, currency in [("AAPL", "USD"), ("RELIANCE.NS", "INR"), ("TCS.BO", "INR")]:
            with self.subTest(ticker=ticker):
                response = self.client.get(f"/stock/{ticker}?period=max")
                self.assertEqual(response.status_code, 200)
                data = response.json()
                self.assertEqual(data["currency"], currency)
                self.assertEqual(len(data["history"]), 80)
                self.assertEqual(data["available_from"], "2025-01-01")
                self.stock.history.assert_called_with(period="max", interval="1d", auto_adjust=True)

    def test_forecast_horizons_and_dates(self):
        for days in [1, 14, 30]:
            with self.subTest(days=days):
                response = self.client.get(f"/predict/RELIANCE.NS?days={days}")
                self.assertEqual(response.status_code, 200)
                data = response.json()
                self.assertEqual(data["days"], days)
                self.assertEqual(len(data["predictions"]), days)
                dates = [pd.Timestamp(row["date"]) for row in data["predictions"]]
                self.assertTrue(all(date.weekday() < 5 for date in dates))
                self.assertGreater(dates[0], self.history.index[-1])
                self.assertTrue(all(np.isfinite(row["predicted"]) for row in data["predictions"]))

    def test_invalid_settings_do_not_fetch(self):
        for query in ["days=0", "days=31", "days=2.5", "days=abc"]:
            self.assertEqual(self.client.get(f"/predict/AAPL?{query}").status_code, 422)
        self.assertEqual(self.client.get("/stock/AAPL?period=invalid").status_code, 422)
        self.ticker.assert_not_called()

    def test_sparse_history_remains_available_without_forecast(self):
        self.stock.history.return_value = self.history.iloc[:2]
        self.assertEqual(self.client.get("/stock/TCS.BO?period=max").status_code, 200)
        self.assertEqual(self.client.get("/predict/TCS.BO?days=7").status_code, 400)

    def test_missing_values_do_not_break_history_json(self):
        self.history.loc[self.history.index[0], "Close"] = np.nan
        self.history.loc[self.history.index[-1], "Volume"] = np.nan
        response = self.client.get("/stock/AAPL?period=max")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["history"]), 79)
        self.assertEqual(response.json()["history"][-1]["volume"], 0)

    def test_cors_allows_both_dev_hosts_with_credentials(self):
        # localhost and 127.0.0.1 are different origins; both must be able to send the session cookie.
        for origin in ("http://localhost:5173", "http://127.0.0.1:5173"):
            with self.subTest(origin=origin):
                response = self.client.options("/auth/session", headers={
                    "Origin": origin, "Access-Control-Request-Method": "GET"})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["access-control-allow-origin"], origin)
                self.assertEqual(response.headers["access-control-allow-credentials"], "true")


if __name__ == "__main__":
    unittest.main()
