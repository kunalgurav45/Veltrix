import unittest

import pandas as pd

from chart_data import build_intraday_payload
from instruments import load_instruments, search_instruments
from market_assets import (
    CATEGORIES, CURATED, FEATURED, asset_pool, category_of, has_fixed_currency, infer_currency, round_price, search_assets,
)


def symbols(items):
    return [item["symbol"] for item in items]


class CuratedAssetTests(unittest.TestCase):
    def test_bundled_catalogue_is_untouched_and_curated_symbols_are_unique(self):
        self.assertEqual(len(load_instruments()), 122)
        curated = symbols(CURATED)
        self.assertEqual(len(curated), len(set(curated)))
        self.assertFalse({s.upper() for s in curated} & {i["symbol"].upper() for i in load_instruments()})

    def test_every_featured_asset_exists_in_the_pool(self):
        self.assertTrue(set(FEATURED) <= set(symbols(asset_pool())))

    def test_empty_query_lists_featured_assets_in_order(self):
        self.assertEqual(symbols(search_assets("", limit=8, category="all")), list(FEATURED))

    def test_category_filters(self):
        self.assertTrue(all(i["category"] == "crypto" for i in search_assets("", limit=50, category="crypto")))
        commodities = symbols(search_assets("", limit=50, category="commodities"))
        for expected in ("GC=F", "SI=F", "CL=F", "GOLDBEES.NS"):
            self.assertIn(expected, commodities)
        india = search_assets("", limit=50, category="india")
        self.assertTrue(all(i["exchange"] in {"NSE", "BSE"} for i in india))
        self.assertNotIn("GOLDBEES.NS", symbols(india))
        global_ = symbols(search_assets("", limit=50, category="global"))
        for expected in ("AAPL", "NVDA", "7203.T", "SAP.DE", "VOD.L"):
            self.assertIn(expected, global_)

    def test_typed_queries_resolve_crypto_commodities_and_global(self):
        self.assertEqual(symbols(search_assets("bitcoin", category="all"))[0], "BTC-USD")
        self.assertEqual(symbols(search_assets("btc", category="all"))[0], "BTC-USD")
        self.assertIn("GC=F", symbols(search_assets("gold", category="all")))
        self.assertEqual(symbols(search_assets("xag", category="all"))[0], "SI=F")
        self.assertEqual(symbols(search_assets("gc=f", category="all"))[0], "GC=F")
        self.assertEqual(symbols(search_assets("toyota", category="global"))[0], "7203.T")
        self.assertEqual(symbols(search_assets("reliance", category="india"))[0], "RELIANCE.NS")

    def test_exchange_filter_combines_with_category_and_bad_input_is_rejected(self):
        self.assertTrue(all(i["exchange"] == "NSE" for i in search_assets("", limit=50, exchange="NSE", category="all")))
        with self.assertRaises(ValueError):
            search_assets("x", category="stocks")
        with self.assertRaises(ValueError):
            search_assets("x", limit=0)

    def test_legacy_search_is_unchanged_by_the_pool_parameter(self):
        self.assertEqual(search_instruments("bitcoin"), [])
        self.assertEqual(search_instruments("reliance")[0]["symbol"], "RELIANCE.NS")
        self.assertEqual(category_of({"exchange": "NSE"}), "india")
        self.assertEqual(category_of({"exchange": "US"}), "global")
        self.assertEqual(CATEGORIES, ("all", "india", "global", "crypto", "commodities"))


class CurrencyTests(unittest.TestCase):
    def test_infer_currency(self):
        cases = {
            "RELIANCE.NS": "INR", "TCS.BO": "INR", "BTC-USD": "USD", "ETH-USD": "USD", "SOL-USD": "USD",
            "BTC-USDT": "USD", "BTC-INR": "INR", "GC=F": "USD", "SI=F": "USD", "CL=F": "USD", "GOLDBEES.NS": "INR",
            "AAPL": "USD", "NVDA": "USD", "BRK-B": "USD", "VOD.L": "GBp", "7203.T": "JPY", "SAP.DE": "EUR",
            "0700.HK": "HKD", "^NSEI": "INR", "^CNXIT": "INR", "^GSPC": None, "XYZ.UNKNOWN": None, "": None,
        }
        for ticker, expected in cases.items():
            with self.subTest(ticker=ticker):
                self.assertEqual(infer_currency(ticker), expected)

    def test_has_fixed_currency(self):
        for ticker in ("RELIANCE.NS", "TCS.BO", "BTC-USD", "GC=F"):
            self.assertTrue(has_fixed_currency(ticker), ticker)
        for ticker in ("AAPL", "BRK-B", "VOD.L", "^NSEI"):
            self.assertFalse(has_fixed_currency(ticker), ticker)

    def test_round_price_keeps_two_decimals_at_or_above_one(self):
        self.assertEqual(round_price(1234.5678), 1234.57)
        self.assertEqual(round_price(1.005 + 0.0), round(1.005, 2))
        self.assertEqual(round_price(0.5234567), 0.5235)
        self.assertEqual(round_price(0.00001234567), 0.00001235)
        self.assertEqual(round_price(0), 0)
        self.assertEqual(round_price(-2500.126), -2500.13)

    def test_intraday_payload_keeps_sub_dollar_precision(self):
        index = pd.date_range("2026-11-27 09:00", periods=3, freq="5min", tz="UTC", name="Datetime")
        frame = pd.DataFrame({"Open": [0.123456, 0.12, 0.13], "High": [0.14, 0.14, 0.15], "Low": [0.11, 0.11, 0.12],
                              "Close": [0.1234, 0.13, 0.14], "Volume": [10, 20, 30]}, index=index).reset_index()
        payload = build_intraday_payload(frame, "1D")
        self.assertEqual(payload["candles"][0]["open"], 0.1235)
        big = frame.assign(Open=[2650.126, 2651.0, 2652.0], High=2660.0, Low=2640.0, Close=[2650.0, 2651.5, 2652.5])
        self.assertEqual(build_intraday_payload(big, "1D")["candles"][0]["open"], 2650.13)


if __name__ == "__main__":
    unittest.main()
