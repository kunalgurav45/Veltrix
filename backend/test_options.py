import math
import unittest

from options_data import NoOptionChain, build_chain_payload, clean_expiry, frame_rows, normalize_rows


def row(strike, **extra):
    base = {"strike": strike, "lastPrice": 10.5, "bid": 10.4, "ask": 10.6, "volume": 120.0, "openInterest": 3400.0,
            "impliedVolatility": 0.2534, "change": -0.5}
    base.update(extra)
    return base


class NormalizeRowsTests(unittest.TestCase):
    def test_sorted_and_deduplicated_by_strike(self):
        rows = normalize_rows([row(110), row(100), row(100, lastPrice=99)])
        self.assertEqual([r["strike"] for r in rows], [100.0, 110.0])
        self.assertEqual(rows[0]["last"], 10.5)  # first duplicate wins

    def test_iv_is_converted_to_percent_and_zero_iv_is_missing(self):
        rows = normalize_rows([row(100), row(105, impliedVolatility=0), row(110, impliedVolatility=0.00001)])
        self.assertEqual(rows[0]["iv"], 25.34)
        self.assertIsNone(rows[1]["iv"])
        self.assertIsNone(rows[2]["iv"])

    def test_nan_inf_and_bad_values_become_none_not_garbage(self):
        rows = normalize_rows([row(100, lastPrice=float("nan"), volume=float("nan"), openInterest="n/a", bid=-1, ask=math.inf)])
        r = rows[0]
        for key in ("last", "volume", "oi", "bid", "ask"):
            self.assertIsNone(r[key], key)

    def test_rows_without_a_usable_strike_are_dropped(self):
        self.assertEqual(normalize_rows([{"lastPrice": 1}, row(None), row(0), row(-5), row(float("nan"))]), [])

    def test_oi_change_is_never_invented(self):
        self.assertIsNone(normalize_rows([row(100)])[0]["oi_change"])

    def test_empty_inputs(self):
        self.assertEqual(normalize_rows(None), [])
        self.assertEqual(normalize_rows([]), [])


class BuildPayloadTests(unittest.TestCase):
    def test_payload_shape_and_expiry_choice(self):
        p = build_chain_payload("AAPL", 190.5, ["2026-11-06", "2026-11-13"], "2026-11-13", [row(190)], [row(185)])
        self.assertEqual(p["expiry"], "2026-11-13")
        self.assertEqual(p["expiries"], ["2026-11-06", "2026-11-13"])
        self.assertEqual(p["spot"], 190.5)
        self.assertEqual(len(p["calls"]), 1)
        self.assertEqual(len(p["puts"]), 1)

    def test_unknown_expiry_falls_back_to_first_listed(self):
        p = build_chain_payload("AAPL", 1, ["2026-11-06"], "2030-01-01", [row(1)], [])
        self.assertEqual(p["expiry"], "2026-11-06")

    def test_no_listed_options_raises(self):
        with self.assertRaises(NoOptionChain):
            build_chain_payload("RELIANCE.NS", 1400, [], None, [], [])
        with self.assertRaises(NoOptionChain):
            build_chain_payload("X", 1, ["2026-11-06"], "2026-11-06", [], [])

    def test_bad_spot_is_none(self):
        p = build_chain_payload("X", float("nan"), ["2026-11-06"], None, [row(1)], [])
        self.assertIsNone(p["spot"])


class HelperTests(unittest.TestCase):
    def test_clean_expiry(self):
        self.assertEqual(clean_expiry("2026-11-06"), "2026-11-06")
        self.assertIsNone(clean_expiry("06/11/2026"))
        self.assertIsNone(clean_expiry(None))

    def test_frame_rows_accepts_lists_and_none(self):
        self.assertEqual(frame_rows(None), [])
        self.assertEqual(frame_rows([{"strike": 1}]), [{"strike": 1}])


if __name__ == "__main__":
    unittest.main()
