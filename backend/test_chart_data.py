import unittest

import numpy as np
import pandas as pd

from chart_data import (
    INTRADAY_RANGES,
    NoChartData,
    build_intraday_payload,
    classify_provider_error,
    resolve_intraday_spec,
)


def make_frame(sessions=("2026-10-06", "2026-10-07", "2026-10-08"), bars=6, tz="Asia/Kolkata"):
    """Deterministic fake bars: `bars` 5-minute candles per session from 09:15."""
    stamps = []
    for day in sessions:
        stamps += list(pd.date_range(f"{day} 09:15", periods=bars, freq="5min", tz=tz))
    n = len(stamps)
    close = np.linspace(100, 100 + n - 1, n)
    return pd.DataFrame({
        "Datetime": stamps,
        "Open": close - 0.5, "High": close + 1, "Low": close - 1, "Close": close,
        "Volume": np.arange(n) * 10 + 100,
    })


class IntradayPayloadTests(unittest.TestCase):
    def test_one_day_shows_only_last_session_but_keeps_warmup_bars(self):
        payload = build_intraday_payload(make_frame(), "1D")
        self.assertEqual(len(payload["candles"]), 18)
        self.assertEqual(payload["view_start_index"], 12)
        self.assertEqual(payload["session_dates"], ["2026-10-08"])
        self.assertEqual(payload["interval"], "5m")

    def test_one_week_keeps_up_to_five_sessions(self):
        sessions = [f"2026-10-{d:02d}" for d in (1, 2, 5, 6, 7, 8, 9)]
        payload = build_intraday_payload(make_frame(sessions), "1W")
        self.assertEqual(len(payload["session_dates"]), 5)
        self.assertEqual(payload["session_dates"][0], "2026-10-05")
        self.assertEqual(payload["view_start_index"], 12)  # two warm-up sessions x 6 bars

    def test_time_is_exchange_wall_clock_as_utc_seconds(self):
        payload = build_intraday_payload(make_frame(("2026-10-08",)), "1D")
        first = payload["candles"][0]["time"]
        self.assertEqual(pd.Timestamp(first, unit="s").isoformat(), "2026-10-08T09:15:00")
        self.assertTrue(payload["last_bar_time"].endswith("+05:30"))
        self.assertEqual(payload["time_basis"], "exchange_wall_clock_as_utc_seconds")

    def test_candles_are_strictly_ascending_and_deduplicated(self):
        frame = make_frame(("2026-10-08",))
        frame = pd.concat([frame, frame.iloc[[2]]]).sample(frac=1, random_state=1)
        payload = build_intraday_payload(frame, "1D")
        times = [c["time"] for c in payload["candles"]]
        self.assertEqual(times, sorted(set(times)))
        self.assertEqual(len(times), 6)

    def test_values_are_the_provider_values_rounded_not_invented(self):
        frame = make_frame(("2026-10-08",))
        payload = build_intraday_payload(frame, "1D")
        for candle, (_, row) in zip(payload["candles"], frame.iterrows()):
            self.assertEqual(candle["close"], round(float(row["Close"]), 2))
            self.assertEqual(candle["volume"], int(row["Volume"]))
        self.assertEqual(len(payload["candles"]), len(frame))

    def test_timezone_naive_frame_is_supported(self):
        frame = make_frame(("2026-10-08",), tz=None)
        payload = build_intraday_payload(frame, "1D")
        self.assertEqual(len(payload["candles"]), 6)
        self.assertEqual(payload["last_bar_time"], "2026-10-08T09:40:00")

    def test_empty_frame_raises_no_chart_data(self):
        for frame in (pd.DataFrame(), None):
            with self.assertRaises(NoChartData):
                build_intraday_payload(frame, "1D")

    def test_unknown_range_is_rejected(self):
        with self.assertRaises(ValueError):
            build_intraday_payload(make_frame(), "1M")

    def test_range_specs_cover_documented_ranges(self):
        self.assertEqual(set(INTRADAY_RANGES), {"1D", "1W"})


class ProviderErrorTests(unittest.TestCase):
    def test_rate_limit_variants(self):
        class YFRateLimitError(Exception):
            pass
        for error in (YFRateLimitError("x"), RuntimeError("Too Many Requests. Rate limited."),
                      RuntimeError("HTTP Error 429")):
            self.assertEqual(classify_provider_error(error)[0], 429)

    def test_timeout_and_connection(self):
        self.assertEqual(classify_provider_error(TimeoutError("read timed out"))[0], 504)
        self.assertEqual(classify_provider_error(ConnectionError("Connection reset"))[0], 503)

    def test_unknown_error_is_generic_and_does_not_leak_details(self):
        status, detail = classify_provider_error(ValueError("secret internal path /tmp/x"))
        self.assertEqual(status, 502)
        self.assertNotIn("secret", detail)



class IntradayIntervalTests(unittest.TestCase):
    def test_default_spec_is_unchanged(self):
        self.assertEqual(resolve_intraday_spec("1D"), INTRADAY_RANGES["1D"])
        self.assertEqual(resolve_intraday_spec("1W", "15m"), INTRADAY_RANGES["1W"])

    def test_chosen_interval_overrides_bar_size_and_fetch_window(self):
        spec = resolve_intraday_spec("1D", "1h")
        self.assertEqual((spec["interval"], spec["interval_label"], spec["fetch_period"], spec["sessions"]), ("1h", "1 hour", "1mo", 1))
        self.assertEqual(resolve_intraday_spec("1W", "5m")["fetch_period"], "1mo")
        self.assertEqual(resolve_intraday_spec("1D", "15m")["fetch_period"], "5d")

    def test_unknown_interval_or_range_is_rejected(self):
        with self.assertRaises(ValueError):
            resolve_intraday_spec("1D", "3m")
        with self.assertRaises(ValueError):
            resolve_intraday_spec("1M", "5m")

    def test_payload_reports_the_requested_interval(self):
        payload = build_intraday_payload(make_frame(), "1D", "1h")
        self.assertEqual(payload["interval"], "1h")
        self.assertEqual(payload["interval_label"], "1 hour")
        self.assertEqual(build_intraday_payload(make_frame(), "1D")["interval"], "5m")


if __name__ == "__main__":
    unittest.main()
