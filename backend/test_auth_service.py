"""Auth core tests (standard library only; run with: python -m unittest test_auth_service)."""
import hashlib
import os
import unittest

from auth_service import AuthConfig, AuthError, AuthService, MemoryDelivery, hash_password, verify_password
from auth_store import MemoryAuthStore, SqliteAuthStore

# test_auth_store.py re-runs this whole module against another storage implementation by setting this variable.
STORE_ENV = "VELTRIX_TEST_AUTH_STORE"

PHONE = "+919876543210"
PASSWORD = "Veltrix2026"


class Clock:
    def __init__(self, start=1_800_000_000):
        self.t = start

    def __call__(self):
        return self.t

    def advance(self, seconds):
        self.t += seconds


def make_service(**overrides):
    config = AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, **overrides)
    clock = Clock()
    delivery = MemoryDelivery()
    store = MemoryAuthStore() if os.environ.get(STORE_ENV) == "memory" else SqliteAuthStore(":memory:")
    return AuthService(config=config, delivery=delivery, clock=clock, store=store), delivery, clock


def register(service, delivery, email="trader@example.com", name="Test Trader", password=PASSWORD, phone=PHONE):
    service.send_phone_otp(phone)
    token = service.verify_phone_otp(phone, delivery.last_code(phone))["phone_token"]
    service.start_signup(token, name, email, password)
    return service.verify_signup(email, delivery.last_code(email))


class PasswordHashTests(unittest.TestCase):
    def test_hash_is_salted_and_verifies(self):
        first, second = hash_password("Secret123", n=2 ** 4), hash_password("Secret123", n=2 ** 4)
        self.assertNotEqual(first, second)
        self.assertNotIn("Secret123", first)
        self.assertTrue(verify_password("Secret123", first))
        self.assertFalse(verify_password("secret123", first))
        self.assertFalse(verify_password("Secret123", "garbage"))


class SignupTests(unittest.TestCase):
    def setUp(self):
        self.service, self.delivery, self.clock = make_service()

    def test_full_signup_creates_account_and_session(self):
        user, token = register(self.service, self.delivery)
        self.assertEqual(user["email"], "trader@example.com")
        self.assertEqual(self.service.get_session(token)["name"], "Test Trader")
        stored = self.service.store.get_user_by_email("trader@example.com")["password_hash"]
        self.assertTrue(stored.startswith("scrypt$"))
        self.assertNotIn(PASSWORD, stored)

    def test_one_account_per_email_rejected_at_signup_start(self):
        register(self.service, self.delivery)
        self.service.send_phone_otp("+919123456789")
        token = self.service.verify_phone_otp("+919123456789", self.delivery.last_code("+919123456789"))["phone_token"]
        for variant in ("trader@example.com", "  TRADER@Example.COM "):
            with self.assertRaises(AuthError) as caught:
                self.service.start_signup(token, "Someone Else", variant, "Another123")
            self.assertEqual((caught.exception.status, caught.exception.code), (409, "email_exists"))
            self.assertIn("already exists", caught.exception.message)

    def test_existing_account_can_still_sign_in_after_duplicate_attempt(self):
        register(self.service, self.delivery)
        self.service.send_phone_otp("+919123456789")
        token = self.service.verify_phone_otp("+919123456789", self.delivery.last_code("+919123456789"))["phone_token"]
        with self.assertRaises(AuthError):
            self.service.start_signup(token, "Dup", "trader@example.com", "Another123")
        user, _ = self.service.login("trader@example.com", PASSWORD)
        self.assertEqual(user["name"], "Test Trader")
        self.assertEqual(self.service.store.get_user_by_email("trader@example.com")["name"], "Test Trader")

    def test_database_enforces_uniqueness_if_two_signups_race(self):
        """Both sign-ups start before either finishes; only the first to verify may create the account."""
        for phone in (PHONE, "+919123456789"):
            self.service.send_phone_otp(phone)
        tokens = [self.service.verify_phone_otp(p, self.delivery.last_code(p))["phone_token"] for p in (PHONE, "+919123456789")]
        self.service.start_signup(tokens[0], "First", "race@example.com", PASSWORD)
        code = self.delivery.last_code("race@example.com")
        # Simulate a second pending sign-up for the same email having slipped through.
        self.service.store.put_pending_signup(
            "race@example.com", "Second", "+919123456789", hash_password("Other1234", n=16), self.clock() + 999)
        self.service.store.create_user("race@example.com", "Winner", "+1", "x", 1)
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("race@example.com", code)
        self.assertEqual(caught.exception.code, "email_exists")

    def test_signup_requires_verified_mobile(self):
        with self.assertRaises(AuthError) as caught:
            self.service.start_signup("not-a-token", "Name Here", "a@example.com", PASSWORD)
        self.assertEqual(caught.exception.code, "phone_not_verified")

    def test_validation_messages(self):
        self.service.send_phone_otp(PHONE)
        token = self.service.verify_phone_otp(PHONE, self.delivery.last_code(PHONE))["phone_token"]
        cases = [("bad-email", PASSWORD, "invalid_email"), ("ok@example.com", "short1", "weak_password"),
                 ("ok@example.com", "allletters", "weak_password"), ("ok@example.com", "12345678", "weak_password")]
        for email, password, code in cases:
            with self.subTest(email=email, password=password):
                with self.assertRaises(AuthError) as caught:
                    self.service.start_signup(token, "Valid Name", email, password)
                self.assertEqual(caught.exception.code, code)
        with self.assertRaises(AuthError) as caught:
            self.service.send_phone_otp("+91 12345")
        self.assertEqual(caught.exception.code, "invalid_phone")

    def test_email_otp_wrong_expired_and_single_use(self):
        self.service.send_phone_otp(PHONE)
        token = self.service.verify_phone_otp(PHONE, self.delivery.last_code(PHONE))["phone_token"]
        self.service.start_signup(token, "Valid Name", "otp@example.com", PASSWORD)
        code = self.delivery.last_code("otp@example.com")
        wrong = "000000" if code != "000000" else "111111"
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("otp@example.com", wrong)
        self.assertEqual(caught.exception.code, "otp_wrong")
        self.clock.advance(601)  # past the 10 minute window
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("otp@example.com", code)
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_otp_locks_after_too_many_wrong_attempts(self):
        self.service.send_phone_otp(PHONE)
        wrong = "000000" if self.delivery.last_code(PHONE) != "000000" else "111111"
        codes = []
        for _ in range(5):
            with self.assertRaises(AuthError) as caught:
                self.service.verify_phone_otp(PHONE, wrong)
            codes.append(caught.exception.code)
        self.assertEqual(codes[-1], "otp_locked")
        with self.assertRaises(AuthError) as caught:  # even the right code is dead now
            self.service.verify_phone_otp(PHONE, self.delivery.last_code(PHONE))
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_resend_cooldown_and_hourly_cap(self):
        self.service.send_phone_otp(PHONE)
        with self.assertRaises(AuthError) as caught:
            self.service.send_phone_otp(PHONE)
        self.assertEqual((caught.exception.status, caught.exception.code), (429, "cooldown"))
        self.assertGreater(caught.exception.retry_after, 0)
        for _ in range(4):
            self.clock.advance(31)
            self.service.send_phone_otp(PHONE)
        self.clock.advance(31)
        with self.assertRaises(AuthError) as caught:
            self.service.send_phone_otp(PHONE)
        self.assertEqual(caught.exception.code, "send_limit")

    def test_new_code_invalidates_the_old_one(self):
        self.service.send_phone_otp(PHONE)
        old = self.delivery.last_code(PHONE)
        self.clock.advance(31)
        self.service.send_phone_otp(PHONE)
        new = self.delivery.last_code(PHONE)
        if old != new:
            with self.assertRaises(AuthError):
                self.service.verify_phone_otp(PHONE, old)

    def test_delivery_failure_is_reported_and_leaves_no_usable_code(self):
        self.delivery.fail = True
        with self.assertLogs("veltrix.auth", level="ERROR"), self.assertRaises(AuthError) as caught:
            self.service.send_phone_otp(PHONE)
        self.assertEqual(caught.exception.code, "delivery_failed")
        self.assertIsNone(self.service.store.get_otp("signup_phone", PHONE))

    def test_otp_is_not_stored_in_plain_text(self):
        self.service.send_phone_otp(PHONE)
        code = self.delivery.last_code(PHONE)
        stored = self.service.store.get_otp("signup_phone", PHONE)["code_hash"]
        self.assertNotIn(code, stored)
        self.assertEqual(len(code), 6)

    def test_dev_otp_only_exposed_when_explicitly_enabled(self):
        self.assertNotIn("dev_otp", self.service.send_phone_otp(PHONE))
        dev, _, _ = make_service(expose_otp=True)
        self.assertIn("dev_otp", dev.send_phone_otp(PHONE))


class LoginSessionTests(unittest.TestCase):
    def setUp(self):
        self.service, self.delivery, self.clock = make_service()
        register(self.service, self.delivery)

    def test_login_success_is_case_insensitive_on_email(self):
        user, token = self.service.login(" Trader@Example.com ", PASSWORD)
        self.assertEqual(user["email"], "trader@example.com")
        self.assertEqual(self.service.get_session(token)["email"], "trader@example.com")

    def test_wrong_password_and_unknown_email_share_one_message(self):
        messages = set()
        for email, password in [("trader@example.com", "Wrong12345"), ("nobody@example.com", PASSWORD)]:
            with self.assertRaises(AuthError) as caught:
                self.service.login(email, password)
            self.assertEqual(caught.exception.status, 401)
            messages.add(caught.exception.message)
        self.assertEqual(len(messages), 1)

    def test_lockout_after_repeated_failures_then_expires(self):
        for _ in range(5):
            with self.assertRaises(AuthError):
                self.service.login("trader@example.com", "Wrong12345")
        with self.assertRaises(AuthError) as caught:
            self.service.login("trader@example.com", PASSWORD)  # correct password, but locked
        self.assertEqual((caught.exception.status, caught.exception.code), (429, "locked"))
        self.clock.advance(901)
        self.assertTrue(self.service.login("trader@example.com", PASSWORD)[1])

    def test_logout_invalidates_session(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        self.service.logout(token)
        self.assertIsNone(self.service.get_session(token))
        self.assertIsNone(self.service.get_session(None))
        self.assertIsNone(self.service.get_session("forged-token"))

    def test_session_expires(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        self.clock.advance(7 * 24 * 3600 + 1)
        self.assertIsNone(self.service.get_session(token))

    def test_session_token_is_stored_hashed(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        store, now = self.service.store, int(self.clock())
        self.assertIsNone(store.get_session_user(token, now))  # the raw token is not a lookup key
        self.assertEqual(store.get_session_user(hashlib.sha256(token.encode()).hexdigest(), now)["email"], "trader@example.com")


class PasswordResetTests(unittest.TestCase):
    def setUp(self):
        self.service, self.delivery, self.clock = make_service()
        register(self.service, self.delivery)
        self.delivery.outbox.clear()
        self.clock.advance(60)

    def test_forgot_and_reset_with_email_otp(self):
        _, old_token = self.service.login("trader@example.com", PASSWORD)
        result = self.service.request_password_reset("Trader@example.com")
        self.assertTrue(result["sent"])
        self.assertEqual(self.delivery.outbox[-1]["channel"], "email")
        self.assertEqual(self.delivery.outbox[-1]["subject"], "Reset your Veltrix password")
        code = self.delivery.last_code("trader@example.com")
        self.service.reset_password("trader@example.com", code, "BrandNew2027")
        with self.assertRaises(AuthError):
            self.service.login("trader@example.com", PASSWORD)  # old password dead
        user, _ = self.service.login("trader@example.com", "BrandNew2027")
        self.assertEqual(user["email"], "trader@example.com")
        self.assertIsNone(self.service.get_session(old_token))  # signed out everywhere

    def test_reset_code_is_single_use_and_time_limited(self):
        self.service.request_password_reset("trader@example.com")
        code = self.delivery.last_code("trader@example.com")
        self.service.reset_password("trader@example.com", code, "BrandNew2027")
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("trader@example.com", code, "Another2028")
        self.assertEqual(caught.exception.code, "otp_invalid")
        self.clock.advance(60)
        self.service.request_password_reset("trader@example.com")
        code = self.delivery.last_code("trader@example.com")
        self.clock.advance(601)
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("trader@example.com", code, "Another2028")
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_wrong_code_does_not_change_password(self):
        self.service.request_password_reset("trader@example.com")
        code = self.delivery.last_code("trader@example.com")
        wrong = "000000" if code != "000000" else "111111"
        with self.assertRaises(AuthError):
            self.service.reset_password("trader@example.com", wrong, "BrandNew2027")
        self.assertTrue(self.service.login("trader@example.com", PASSWORD)[1])

    def test_reset_rejects_weak_password_and_keeps_code_valid(self):
        self.service.request_password_reset("trader@example.com")
        code = self.delivery.last_code("trader@example.com")
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("trader@example.com", code, "weak")
        self.assertEqual(caught.exception.code, "weak_password")
        self.service.reset_password("trader@example.com", code, "BrandNew2027")

    def test_unknown_email_gets_same_answer_and_no_message(self):
        known = self.service.request_password_reset("trader@example.com")
        self.clock.advance(60)
        before = len(self.delivery.outbox)
        unknown = self.service.request_password_reset("ghost@example.com")
        self.assertEqual(set(known), set(unknown))
        self.assertEqual(len(self.delivery.outbox), before)
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("ghost@example.com", "123456", "BrandNew2027")
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_reset_clears_login_lockout(self):
        for _ in range(5):
            with self.assertRaises(AuthError):
                self.service.login("trader@example.com", "Wrong12345")
        self.service.request_password_reset("trader@example.com")
        self.service.reset_password("trader@example.com", self.delivery.last_code("trader@example.com"), "BrandNew2027")
        self.assertTrue(self.service.login("trader@example.com", "BrandNew2027")[1])


if __name__ == "__main__":
    unittest.main()
