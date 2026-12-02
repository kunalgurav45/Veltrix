"""Storage-layer tests (standard library only; run with: python -m unittest test_auth_store).

1. Contract tests run against every built-in store, so a future PostgreSQL / MongoDB store can be
   added to ``STORES`` and must pass the same checks.
2. The whole auth-service suite is re-run on the in-memory store, proving the service has no
   hidden dependency on SQLite.
3. Environment-variable configuration (DATABASE_URL) and the dev-only OTP echo rules.
"""
import os
import tempfile
import unittest

import test_auth_service as service_suite
from auth_service import AuthConfig, AuthService, MemoryDelivery, RoutedDelivery
from auth_store import (
    AuthStoreConfigError, DuplicateEmailError, MemoryAuthStore, SqliteAuthStore, build_store, describe_database_url,
    register_store, resolve_database_url,
)

STORES = {"sqlite": lambda: SqliteAuthStore(":memory:"), "memory": MemoryAuthStore}


class StoreContractMixin:
    make_store = None

    def setUp(self):
        self.store = type(self).make_store()
        self.addCleanup(self.store.close)

    def test_email_is_unique(self):
        first = self.store.create_user("a@example.com", "A", "+911", "hash", 1)
        self.assertEqual(first["email"], "a@example.com")
        with self.assertRaises(DuplicateEmailError):
            self.store.create_user("a@example.com", "Other", "+912", "hash2", 2)
        self.store.create_user("b@example.com", "B", None, "hash", 3)  # a different email is fine
        self.assertEqual(self.store.get_user_by_email("a@example.com")["name"], "A")

    def test_unique_violation_does_not_poison_later_writes_or_transactions(self):
        self.store.create_user("a@example.com", "A", None, "h", 1)
        with self.assertRaises(DuplicateEmailError):
            with self.store.transaction():
                self.store.create_user("a@example.com", "A2", None, "h", 2)
        self.assertIsNotNone(self.store.create_user("c@example.com", "C", None, "h", 3))

    def test_transaction_rolls_back_on_error_when_supported(self):
        if type(self.store).__name__ == "MemoryAuthStore":
            self.skipTest("the in-memory store has no rollback (documented)")
        with self.assertRaises(RuntimeError):
            with self.store.transaction():
                self.store.put_pending_signup("t@example.com", "T", "+911", "h", 99)
                raise RuntimeError("boom")
        self.assertIsNone(self.store.get_pending_signup("t@example.com"))

    def test_sessions_expire_and_can_be_revoked(self):
        user = self.store.create_user("s@example.com", "S", None, "h", 1)
        self.store.create_session("tok1", user["id"], 10, 100)
        self.store.create_session("tok2", user["id"], 10, 100)
        self.assertEqual(self.store.get_session_user("tok1", 50)["email"], "s@example.com")
        self.assertIsNone(self.store.get_session_user("tok1", 101))
        self.store.delete_session("tok1")
        self.assertIsNone(self.store.get_session_user("tok1", 50))
        self.store.delete_user_sessions(user["id"])
        self.assertIsNone(self.store.get_session_user("tok2", 50))

    def test_touch_session_slides_expiry_but_never_revives(self):
        user = self.store.create_user("s@example.com", "S", None, "h", 1)
        self.store.create_session("tok", user["id"], 10, 10_000)
        self.store.touch_session("tok", 50, 50_000)                       # unexpired: slides forward
        self.assertIsNotNone(self.store.get_session_user("tok", 49_999))
        self.store.touch_session("tok", 60, 20_000)                       # never backwards
        self.assertIsNotNone(self.store.get_session_user("tok", 49_999))
        self.store.create_session("old", user["id"], 10, 100)
        self.store.touch_session("old", 500, 90_000)                      # already expired: stays expired
        self.assertIsNone(self.store.get_session_user("old", 501))

    def test_otp_lifecycle(self):
        self.assertIsNone(self.store.get_otp("p", "s"))
        self.store.put_otp("p", "s", "digest", 200, 100)
        self.store.increment_otp_attempts("p", "s")
        self.store.increment_otp_attempts("p", "s")
        row = self.store.get_otp("p", "s")
        self.assertEqual((row["code_hash"], row["expires_at"], row["attempts"], row["created_at"]), ("digest", 200, 2, 100))
        self.store.put_otp("p", "s", "digest2", 300, 150)  # replace resets attempts
        self.assertEqual(self.store.get_otp("p", "s")["attempts"], 0)
        self.store.delete_otp("p", "s")
        self.assertIsNone(self.store.get_otp("p", "s"))

    def test_send_stats_window(self):
        self.assertEqual(self.store.otp_send_stats("p", "s", 0), (0, None))
        for moment in (10, 20, 30):
            self.store.record_otp_send("p", "s", moment)
        self.store.record_otp_send("p", "other", 25)
        self.assertEqual(self.store.otp_send_stats("p", "s", 15), (2, 20))

    def test_phone_pending_and_failure_records(self):
        self.store.put_phone_verification("th", "+911", 100)
        self.assertEqual(self.store.get_phone_verification("th", 50)["phone"], "+911")
        self.assertIsNone(self.store.get_phone_verification("th", 101))
        self.store.delete_phone_verifications("+911")
        self.assertIsNone(self.store.get_phone_verification("th", 50))
        self.store.put_pending_signup("p@example.com", "P", "+911", "h", 100)
        self.assertEqual(self.store.get_pending_signup("p@example.com")["name"], "P")
        self.store.delete_pending_signup("p@example.com")
        self.assertIsNone(self.store.get_pending_signup("p@example.com"))
        self.store.put_login_failure("f@example.com", 3, 0, 10)
        self.assertEqual(self.store.get_login_failure("f@example.com")["count"], 3)
        self.store.delete_login_failure("f@example.com")
        self.assertIsNone(self.store.get_login_failure("f@example.com"))

    def test_purge_removes_only_expired_rows(self):
        self.store.put_otp("p", "old", "d", 50, 1)
        self.store.put_otp("p", "new", "d", 500, 1)
        self.store.put_pending_signup("old@example.com", "O", "+1", "h", 50)
        self.store.put_pending_signup("new@example.com", "N", "+1", "h", 500)
        self.store.purge(100, 900)
        self.assertIsNone(self.store.get_otp("p", "old"))
        self.assertIsNotNone(self.store.get_otp("p", "new"))
        self.assertIsNone(self.store.get_pending_signup("old@example.com"))
        self.assertIsNotNone(self.store.get_pending_signup("new@example.com"))

    def test_meta_round_trip(self):
        self.assertIsNone(self.store.get_meta("k"))
        self.store.set_meta("k", "v1")
        self.store.set_meta("k", "v2")
        self.assertEqual(self.store.get_meta("k"), "v2")


for _name, _factory in STORES.items():
    globals()[f"{_name.title()}StoreContract"] = type(
        f"{_name.title()}StoreContract", (StoreContractMixin, unittest.TestCase), {"make_store": staticmethod(_factory)})


class SqliteFileTests(unittest.TestCase):
    def test_data_survives_reopening_the_file(self):
        with tempfile.TemporaryDirectory() as folder:
            url = f"sqlite:///{os.path.join(folder, 'nested', 'auth.db')}"
            first = build_store(url)
            first.create_user("keep@example.com", "Keep", None, "scrypt$x", 1)
            first.set_meta("otp_secret", "abcd")
            first.close()
            second = build_store(url)
            self.addCleanup(second.close)
            self.assertEqual(second.get_user_by_email("keep@example.com")["name"], "Keep")
            self.assertEqual(second.get_meta("otp_secret"), "abcd")
            with self.assertRaises(DuplicateEmailError):
                second.create_user("keep@example.com", "Again", None, "x", 2)

    def test_service_keeps_accounts_and_sessions_across_restarts(self):
        with tempfile.TemporaryDirectory() as folder:
            url = f"sqlite:///{os.path.join(folder, 'auth.db')}"
            delivery = MemoryDelivery()
            config = AuthConfig(database_url=url, scrypt_n=2 ** 4)
            service = AuthService(config=config, delivery=delivery)
            service_suite.register(service, delivery)
            _, token = service.login("trader@example.com", service_suite.PASSWORD)
            service.close()
            restarted = AuthService(config=config, delivery=MemoryDelivery())
            self.addCleanup(restarted.close)
            self.assertEqual(restarted.get_session(token)["email"], "trader@example.com")
            restarted.login("trader@example.com", service_suite.PASSWORD)


class DatabaseUrlTests(unittest.TestCase):
    def test_priority_auth_url_then_database_url_then_legacy_path(self):
        self.assertEqual(resolve_database_url({"VELTRIX_AUTH_DATABASE_URL": "memory://", "DATABASE_URL": "sqlite:///x.db"}), "memory://")
        self.assertEqual(resolve_database_url({"DATABASE_URL": "postgresql://u:p@h/db", "VELTRIX_AUTH_DB": "/tmp/a.db"}), "postgresql://u:p@h/db")
        self.assertEqual(resolve_database_url({"VELTRIX_AUTH_DB": "/tmp/a.db"}), "sqlite:////tmp/a.db")
        self.assertTrue(resolve_database_url({}).startswith("sqlite:///"))

    def test_unknown_scheme_fails_with_a_clear_message_instead_of_falling_back(self):
        with self.assertRaises(AuthStoreConfigError) as caught:
            build_store("postgresql://user:secret@db.internal:5432/veltrix")
        self.assertIn("register_store", str(caught.exception))
        self.assertNotIn("secret", str(caught.exception))

    def test_log_description_never_contains_credentials(self):
        described = describe_database_url("postgresql://user:secret@db.internal:5432/veltrix")
        self.assertEqual(described, "postgresql://db.internal")
        self.assertNotIn("secret", described)

    def test_registered_store_is_used_by_the_service_without_other_changes(self):
        built = []

        def factory(url):
            built.append(url)
            return MemoryAuthStore()

        register_store("fakedb", factory)
        delivery = MemoryDelivery()
        service = AuthService(config=AuthConfig(database_url="fakedb://host/auth", scrypt_n=2 ** 4), delivery=delivery)
        service_suite.register(service, delivery)
        self.assertEqual(built, ["fakedb://host/auth"])
        self.assertEqual(service.login("trader@example.com", service_suite.PASSWORD)[0]["name"], "Test Trader")


class DevOtpRulesTests(unittest.TestCase):
    def test_from_env_defaults_to_no_echo(self):
        self.assertFalse(AuthConfig.from_env({}).expose_otp)

    def test_development_env_or_explicit_flag_enables_echo(self):
        self.assertTrue(AuthConfig.from_env({"VELTRIX_ENV": "development"}).expose_otp)
        self.assertTrue(AuthConfig.from_env({"VELTRIX_AUTH_EXPOSE_OTP": "1"}).expose_otp)

    def test_production_env_always_disables_echo(self):
        with self.assertLogs("veltrix.auth", level="WARNING"):
            config = AuthConfig.from_env({"VELTRIX_ENV": "production", "VELTRIX_AUTH_EXPOSE_OTP": "1"})
        self.assertFalse(config.expose_otp)

    def test_echo_requires_console_delivery(self):
        class LiveEmail(RoutedDelivery):
            def __init__(self):
                self.mode = "live"

            def channel_mode(self, channel="email"):
                return "live"

            def send_email(self, *args):
                pass

        service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, expose_otp=True),
                              delivery=LiveEmail(), store=MemoryAuthStore())
        self.addCleanup(service.close)
        started = service.start_signup("Live User", "live@example.com", service_suite.PASSWORD)
        self.assertEqual(started["delivery"], "live")
        self.assertNotIn("dev_otp", started)  # a real e-mail provider is configured: never echo the code
        service.store.create_user("live2@example.com", "Live", None, "x", 1)
        reset = service.request_password_reset("live2@example.com")
        self.assertEqual(reset["delivery"], "live")
        self.assertNotIn("dev_reset_link", reset)  # ...nor the reset link

    def test_reset_for_unknown_email_never_echoes_a_code(self):
        service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, expose_otp=True),
                              delivery=MemoryDelivery(), store=MemoryAuthStore())
        self.addCleanup(service.close)
        self.assertNotIn("dev_reset_link", service.request_password_reset("ghost@example.com"))


# Re-run the entire auth-service suite on the in-memory store.
for _name, _case in list(vars(service_suite).items()):
    if isinstance(_case, type) and issubclass(_case, unittest.TestCase) and _case.__module__ == service_suite.__name__:
        def _set_up(self, _super=_case.setUp):
            os.environ[service_suite.STORE_ENV] = "memory"
            self.addCleanup(os.environ.pop, service_suite.STORE_ENV, None)
            _super(self)
        globals()[f"MemoryStore{_name}"] = type(f"MemoryStore{_name}", (_case,), {"setUp": _set_up})
del _name, _case

if __name__ == "__main__":
    unittest.main()
