import unittest
from unittest.mock import patch

from cache import TTLCache
from instruments import load_instruments, search_instruments

class TTLCacheTests(unittest.TestCase):
    def test_cache_hit_avoids_second_factory_call(self):
        cache = TTLCache(ttl_seconds=30)
        factory = unittest.mock.Mock(return_value={"price": 12})
        self.assertEqual(cache.get_or_set("x", factory), {"price": 12})
        self.assertEqual(cache.get_or_set("x", factory), {"price": 12})
        factory.assert_called_once()

    def test_expired_entry_is_removed(self):
        cache = TTLCache(ttl_seconds=10)
        with patch("cache.time.monotonic", side_effect=[100, 100, 111, 111]):
            cache.set("x", 1)
            self.assertEqual(cache.get("x"), 1)
            self.assertIsNone(cache.get("x"))

    def test_capacity_is_bounded(self):
        cache = TTLCache(ttl_seconds=30, max_entries=2)
        cache.set("a", 1); cache.set("b", 2); cache.set("c", 3)
        self.assertLessEqual(len(cache), 2)
        self.assertIsNone(cache.get("a"))

class InstrumentCatalogueTests(unittest.TestCase):
    def test_catalogue_has_122_unique_symbols(self):
        items = load_instruments()
        self.assertEqual(len(items), 122)
        self.assertEqual(len({x["symbol"] for x in items}), 122)

    def test_nifty50_has_exactly_50_members(self):
        items = load_instruments()
        constituents = [x for x in items if "NIFTY50" in x["indices"]]
        self.assertEqual(len(constituents), 50)

    def test_search_exact_symbol_ranks_first(self):
        results = search_instruments("RELIANCE", limit=5)
        self.assertEqual(results[0]["symbol"], "RELIANCE.NS")

    def test_search_company_name(self):
        results = search_instruments("infosys")
        self.assertTrue(any(x["symbol"] == "INFY.NS" for x in results))

    def test_short_substring_does_not_match_arbitrary_names(self):
        results = search_instruments("nse")
        self.assertFalse(any("nse" in x["name"].lower() and not x["symbol"].endswith(".NS") for x in results))

    def test_exchange_filter(self):
        results = search_instruments("bank", exchange="NSE")
        self.assertTrue(all(x["exchange"] == "NSE" for x in results))

    def test_limit_validation(self):
        with self.assertRaises(ValueError):
            search_instruments("apple", limit=0)

if __name__ == "__main__":
    unittest.main()
