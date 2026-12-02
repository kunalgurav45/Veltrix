"""Auth core tests (standard library only; run with: python -m unittest test_auth_service)."""
import hashlib
import os
import unittest
from urllib import parse as urlparse

from auth_service import AuthConfig, AuthError, AuthService, MemoryDelivery, hash_password, verify_password
from auth_store import MemoryAuthStore, SqliteAuthStore

# test_auth_store.py re-runs this whole module against another storage implementation by setting this variable.
STORE_ENV = "VELTRIX_TEST_AUTH_STORE"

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


def register(service, delivery, email="trader@example.com", name="Test Trader", password=PASSWORD):
    """Email-only sign-up: details, then the 6-digit e-mail OTP. There is no mobile step."""
    service.start_signup(name, email, password)
    return service.verify_signup(email, delivery.last_code(email))


def reset_token(delivery, email="trader@example.com") -> str:
    """The token inside the most recent reset link sent to ``email``."""
    fragment = urlparse.urlsplit(delivery.last_link(email)).fragment
    return urlparse.parse_qs(fragment.split("?", 1)[1])["token"][0]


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
        self.addCleanup(self.service.close)

    def test_full_signup_creates_account_and_session(self):
        user, token = register(self.service, self.delivery)
        self.assertEqual(user["email"], "trader@example.com")
        self.assertEqual(self.service.get_session(token)["name"], "Test Trader")
        row = self.service.store.get_user_by_email("trader@example.com")
        self.assertTrue(row["password_hash"].startswith("scrypt$"))
        self.assertNotIn(PASSWORD, row["password_hash"])
        self.assertFalse(row["phone"])  # no mobile number is collected any more

    def test_signup_sends_a_six_digit_code_by_email_only(self):
        result = self.service.start_signup("Test Trader", "Trader@Example.com", PASSWORD)
        self.assertEqual(result["email"], "trader@example.com")
        self.assertEqual([m["channel"] for m in self.delivery.outbox], ["email"])
        message = self.delivery.outbox[0]
        self.assertEqual(message["to"], "trader@example.com")
        self.assertEqual(message["subject"], "Your Veltrix verification code")
        self.assertRegex(self.delivery.last_code("trader@example.com"), r"^\d{6}$")
        self.assertIn("Verify your email", message["html"])
        self.assertIn(self.delivery.last_code("trader@example.com"), message["html"])

    def test_no_account_exists_until_the_code_is_verified(self):
        self.service.start_signup("Test Trader", "trader@example.com", PASSWORD)
        self.assertIsNone(self.service.store.get_user_by_email("trader@example.com"))
        with self.assertRaises(AuthError):
            self.service.login("trader@example.com", PASSWORD)

    def test_one_account_per_email_rejected_at_signup_start(self):
        register(self.service, self.delivery)
        sent_before = len(self.delivery.outbox)
        for variant in ("trader@example.com", "  TRADER@Example.COM "):
            with self.assertRaises(AuthError) as caught:
                self.service.start_signup("Someone Else", variant, "Another123")
            self.assertEqual((caught.exception.status, caught.exception.code), (409, "email_exists"))
            self.assertIn("already exists", caught.exception.message)
        self.assertEqual(len(self.delivery.outbox), sent_before)  # rejected right away: nothing is emailed

    def test_existing_account_can_still_sign_in_after_duplicate_attempt(self):
        register(self.service, self.delivery)
        with self.assertRaises(AuthError):
            self.service.start_signup("Dup", "trader@example.com", "Another123")
        user, _ = self.service.login("trader@example.com", PASSWORD)
        self.assertEqual(user["email"], "trader@example.com")

    def test_database_enforces_uniqueness_if_two_signups_race(self):
        """Both sign-ups start before either finishes; only the first to verify may create the account."""
        self.service.start_signup("First", "race@example.com", PASSWORD)
        code = self.delivery.last_code("race@example.com")
        self.service.store.create_user("race@example.com", "Winner", None, "x", 1)
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("race@example.com", code)
        self.assertEqual(caught.exception.code, "email_exists")

    def test_validation_messages(self):
        cases = [("bad-email", PASSWORD, "invalid_email"), ("ok@example.com", "short1", "weak_password"),
                 ("ok@example.com", "allletters", "weak_password"), ("ok@example.com", "12345678", "weak_password")]
        for email, password, code in cases:
            with self.subTest(email=email, password=password):
                with self.assertRaises(AuthError) as caught:
                    self.service.start_signup("Valid Name", email, password)
                self.assertEqual(caught.exception.code, code)
        with self.assertRaises(AuthError) as caught:
            self.service.start_signup("X", "ok@example.com", PASSWORD)
        self.assertEqual(caught.exception.code, "invalid_name")
        self.assertEqual(self.delivery.outbox, [])

    def test_email_otp_wrong_expired_and_single_use(self):
        self.service.start_signup("Valid Name", "otp@example.com", PASSWORD)
        code = self.delivery.last_code("otp@example.com")
        wrong = "000000" if code != "000000" else "111111"
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("otp@example.com", wrong)
        self.assertEqual(caught.exception.code, "otp_wrong")
        self.clock.advance(601)  # past the 10 minute window
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("otp@example.com", code)
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_otp_is_single_use(self):
        register(self.service, self.delivery)
        with self.assertRaises(AuthError) as caught:
            self.service.verify_signup("trader@example.com", self.delivery.last_code("trader@example.com"))
        self.assertEqual(caught.exception.code, "no_pending_signup")

    def test_otp_locks_after_too_many_wrong_attempts(self):
        self.service.start_signup("Valid Name", "lock@example.com", PASSWORD)
        right = self.delivery.last_code("lock@example.com")
        wrong = "000000" if right != "000000" else "111111"
        codes = []
        for _ in range(5):
            with self.assertRaises(AuthError) as caught:
                self.service.verify_signup("lock@example.com", wrong)
            codes.append(caught.exception.code)
        self.assertEqual(codes[-1], "otp_locked")
        with self.assertRaises(AuthError) as caught:  # even the right code is dead now
            self.service.verify_signup("lock@example.com", right)
        self.assertEqual(caught.exception.code, "otp_invalid")

    def test_resend_cooldown_and_hourly_cap(self):
        self.service.start_signup("Valid Name", "cap@example.com", PASSWORD)
        with self.assertRaises(AuthError) as caught:
            self.service.resend_signup_otp("cap@example.com")
        self.assertEqual((caught.exception.status, caught.exception.code), (429, "cooldown"))
        self.assertGreater(caught.exception.retry_after, 0)
        for _ in range(4):
            self.clock.advance(31)
            self.service.resend_signup_otp("cap@example.com")
        self.clock.advance(31)
        with self.assertRaises(AuthError) as caught:
            self.service.resend_signup_otp("cap@example.com")
        self.assertEqual(caught.exception.code, "send_limit")

    def test_resend_without_pending_signup_is_rejected(self):
        with self.assertRaises(AuthError) as caught:
            self.service.resend_signup_otp("nobody@example.com")
        self.assertEqual(caught.exception.code, "no_pending_signup")

    def test_new_code_invalidates_the_old_one(self):
        self.service.start_signup("Valid Name", "new@example.com", PASSWORD)
        old = self.delivery.last_code("new@example.com")
        self.clock.advance(31)
        self.service.resend_signup_otp("new@example.com")
        new = self.delivery.last_code("new@example.com")
        if old != new:
            with self.assertRaises(AuthError):
                self.service.verify_signup("new@example.com", old)

    def test_delivery_failure_is_reported_and_leaves_no_usable_code(self):
        self.delivery.fail = True
        with self.assertLogs("veltrix.auth", level="ERROR"), self.assertRaises(AuthError) as caught:
            self.service.start_signup("Valid Name", "fail@example.com", PASSWORD)
        self.assertEqual(caught.exception.code, "delivery_failed")
        self.assertIsNone(self.service.store.get_otp("signup_email", "fail@example.com"))

    def test_otp_is_not_stored_in_plain_text(self):
        self.service.start_signup("Valid Name", "hash@example.com", PASSWORD)
        code = self.delivery.last_code("hash@example.com")
        stored = self.service.store.get_otp("signup_email", "hash@example.com")["code_hash"]
        self.assertNotIn(code, stored)
        self.assertEqual(len(code), 6)

    def test_dev_otp_only_exposed_when_explicitly_enabled(self):
        self.assertNotIn("dev_otp", self.service.start_signup("Valid Name", "a@example.com", PASSWORD))
        dev, _, _ = make_service(expose_otp=True)
        self.addCleanup(dev.close)
        self.assertIn("dev_otp", dev.start_signup("Valid Name", "b@example.com", PASSWORD))


class LoginSessionTests(unittest.TestCase):
    def setUp(self):
        self.service, self.delivery, self.clock = make_service()
        self.addCleanup(self.service.close)
        register(self.service, self.delivery)

    def test_login_success_is_case_insensitive_on_email(self):
        user, token = self.service.login("  TRADER@Example.com ", PASSWORD)
        self.assertEqual(user["email"], "trader@example.com")
        self.assertEqual(self.service.get_session(token)["email"], "trader@example.com")

    def test_repeated_and_simultaneous_logins_need_no_otp(self):
        before = len(self.delivery.outbox)
        sessions = [self.service.login("trader@example.com", PASSWORD)[1] for _ in range(3)]
        self.assertEqual(len(set(sessions)), 3)  # three independent sessions on one account
        self.assertTrue(all(self.service.get_session(token) for token in sessions))
        self.service.logout(sessions[0])
        self.assertIsNone(self.service.get_session(sessions[0]))
        self.assertTrue(self.service.get_session(sessions[1]))
        self.assertEqual(len(self.delivery.outbox), before)  # signing in never sends a code

    def test_wrong_password_and_unknown_email_share_one_message(self):
        messages = set()
        for email, password in (("trader@example.com", "Wrong12345"), ("ghost@example.com", PASSWORD)):
            with self.assertRaises(AuthError) as caught:
                self.service.login(email, password)
            self.assertEqual(caught.exception.status, 401)
            messages.add(caught.exception.message)
        self.assertEqual(messages, {"Incorrect email or password."})

    def test_lockout_after_repeated_failures_then_expires(self):
        for _ in range(5):
            with self.assertRaises(AuthError):
                self.service.login("trader@example.com", "Wrong12345")
        with self.assertRaises(AuthError) as caught:
            self.service.login("trader@example.com", PASSWORD)  # even the right password is refused while locked
        self.assertEqual((caught.exception.status, caught.exception.code), (429, "locked"))
        self.clock.advance(901)
        self.assertTrue(self.service.login("trader@example.com", PASSWORD)[1])

    def test_logout_invalidates_session(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        self.service.logout(token)
        self.assertIsNone(self.service.get_session(token))

    def test_session_survives_inactivity_within_window(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        self.clock.advance(60 * 24 * 3600)  # two months idle: still signed in
        self.assertTrue(self.service.get_session(token))

    def test_session_window_slides_on_valid_checks(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        for _ in range(4):  # 4 x 60 days = 240 days in total, never idle for 90
            self.clock.advance(60 * 24 * 3600)
            self.assertTrue(self.service.get_session(token))

    def test_session_expires_after_90_idle_days(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        self.clock.advance(91 * 24 * 3600)
        self.assertIsNone(self.service.get_session(token))
        self.clock.advance(1)
        self.assertIsNone(self.service.get_session(token))  # an expired session is never revived

    def test_session_token_is_stored_hashed(self):
        _, token = self.service.login("trader@example.com", PASSWORD)
        digest = hashlib.sha256(token.encode()).hexdigest()
        self.assertIsNotNone(self.service.store.get_session_user(digest, self.clock()))
        self.assertIsNone(self.service.store.get_session_user(token, self.clock()))


class PasswordResetLinkTests(unittest.TestCase):
    def setUp(self):
        self.service, self.delivery, self.clock = make_service(app_url="https://app.veltrix.test")
        self.addCleanup(self.service.close)
        register(self.service, self.delivery)
        self.delivery.outbox.clear()
        self.clock.advance(60)

    def test_forgot_sends_a_link_and_reset_overwrites_the_password_hash(self):
        _, old_session = self.service.login("trader@example.com", PASSWORD)
        old_hash = self.service.store.get_user_by_email("trader@example.com")["password_hash"]
        result = self.service.request_password_reset("Trader@example.com")
        self.assertTrue(result["sent"])
        message = self.delivery.outbox[-1]
        self.assertEqual((message["channel"], message["to"], message["subject"]),
                         ("email", "trader@example.com", "Reset your Veltrix password"))
        link = self.delivery.last_link("trader@example.com")
        self.assertTrue(link.startswith("https://app.veltrix.test/#reset-password?"))
        self.assertIn(link, message["html"].replace("&amp;", "&"))  # the HTML button carries the same link
        self.assertEqual(self.service.check_reset_link("trader@example.com", reset_token(self.delivery)), {"valid": True})
        self.service.reset_password("trader@example.com", reset_token(self.delivery), "BrandNew2027")
        self.assertNotEqual(self.service.store.get_user_by_email("trader@example.com")["password_hash"], old_hash)
        with self.assertRaises(AuthError):
            self.service.login("trader@example.com", PASSWORD)  # old password is dead
        user, _ = self.service.login("trader@example.com", "BrandNew2027")
        self.assertEqual(user["email"], "trader@example.com")
        self.assertIsNone(self.service.get_session(old_session))  # signed out everywhere

    def test_the_token_lives_in_the_url_fragment_and_is_never_stored_in_plain_text(self):
        self.service.request_password_reset("trader@example.com")
        link = self.delivery.last_link("trader@example.com")
        parts = urlparse.urlsplit(link)
        self.assertEqual(parts.query, "")  # a fragment is never sent to any server
        token = reset_token(self.delivery)
        self.assertGreaterEqual(len(token), 40)
        stored = self.service.store.get_otp("password_reset_link", "trader@example.com")["code_hash"]
        self.assertNotIn(token, stored)

    def test_link_is_single_use(self):
        self.service.request_password_reset("trader@example.com")
        token = reset_token(self.delivery)
        self.service.reset_password("trader@example.com", token, "BrandNew2027")
        for call in (lambda: self.service.reset_password("trader@example.com", token, "Another2028"),
                     lambda: self.service.check_reset_link("trader@example.com", token)):
            with self.assertRaises(AuthError) as caught:
                call()
            self.assertEqual(caught.exception.code, "reset_link_invalid")

    def test_link_expires(self):
        self.service.request_password_reset("trader@example.com")
        token = reset_token(self.delivery)
        self.clock.advance(1801)
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("trader@example.com", token, "Another2028")
        self.assertEqual(caught.exception.code, "reset_link_invalid")
        self.assertTrue(self.service.login("trader@example.com", PASSWORD)[1])  # nothing changed

    def test_wrong_token_does_not_change_the_password_or_burn_the_real_link(self):
        self.service.request_password_reset("trader@example.com")
        good = reset_token(self.delivery)
        for bad in ("x" * 43, "", "123456", good[:-1] + ("A" if good[-1] != "A" else "B")):
            with self.assertRaises(AuthError) as caught:
                self.service.reset_password("trader@example.com", bad, "BrandNew2027")
            self.assertEqual(caught.exception.code, "reset_link_invalid")
        self.assertTrue(self.service.login("trader@example.com", PASSWORD)[1])
        self.service.reset_password("trader@example.com", good, "BrandNew2027")  # the genuine link still works

    def test_a_token_for_one_email_does_not_work_for_another(self):
        register(self.service, self.delivery, email="other@example.com", name="Other Trader")
        self.clock.advance(60)
        self.service.request_password_reset("trader@example.com")
        token = reset_token(self.delivery)
        with self.assertRaises(AuthError):
            self.service.reset_password("other@example.com", token, "BrandNew2027")

    def test_newer_link_replaces_the_older_one(self):
        self.service.request_password_reset("trader@example.com")
        first = reset_token(self.delivery)
        self.clock.advance(31)
        self.service.request_password_reset("trader@example.com")
        second = reset_token(self.delivery)
        self.assertNotEqual(first, second)
        with self.assertRaises(AuthError):
            self.service.reset_password("trader@example.com", first, "BrandNew2027")
        self.service.reset_password("trader@example.com", second, "BrandNew2027")

    def test_reset_rejects_weak_password_and_keeps_link_valid(self):
        self.service.request_password_reset("trader@example.com")
        token = reset_token(self.delivery)
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("trader@example.com", token, "weak")
        self.assertEqual(caught.exception.code, "weak_password")
        self.service.reset_password("trader@example.com", token, "BrandNew2027")

    def test_unknown_email_gets_same_answer_and_no_message(self):
        known = self.service.request_password_reset("trader@example.com")
        self.clock.advance(60)
        before = len(self.delivery.outbox)
        unknown = self.service.request_password_reset("ghost@example.com")
        self.assertEqual(set(known), set(unknown))
        self.assertEqual(len(self.delivery.outbox), before)
        with self.assertRaises(AuthError) as caught:
            self.service.reset_password("ghost@example.com", "x" * 43, "BrandNew2027")
        self.assertEqual(caught.exception.code, "reset_link_invalid")

    def test_repeat_requests_inside_the_cooldown_send_nothing_and_leak_nothing(self):
        first = self.service.request_password_reset("trader@example.com")
        again = self.service.request_password_reset("trader@example.com")
        self.assertEqual(set(first), set(again))
        self.assertEqual(len(self.delivery.outbox), 1)

    def test_delivery_failure_is_reported_and_leaves_no_usable_link(self):
        self.delivery.fail = True
        with self.assertLogs("veltrix.auth", level="ERROR"), self.assertRaises(AuthError) as caught:
            self.service.request_password_reset("trader@example.com")
        self.assertEqual(caught.exception.code, "delivery_failed")
        self.assertIsNone(self.service.store.get_otp("password_reset_link", "trader@example.com"))

    def test_reset_clears_login_lockout(self):
        for _ in range(5):
            with self.assertRaises(AuthError):
                self.service.login("trader@example.com", "Wrong12345")
        self.service.request_password_reset("trader@example.com")
        self.service.reset_password("trader@example.com", reset_token(self.delivery), "BrandNew2027")
        self.assertTrue(self.service.login("trader@example.com", "BrandNew2027")[1])

    def test_dev_link_only_exposed_when_explicitly_enabled(self):
        self.assertNotIn("dev_reset_link", self.service.request_password_reset("trader@example.com"))
        dev, delivery, clock = make_service(expose_otp=True, app_url="http://localhost:5173")
        self.addCleanup(dev.close)
        register(dev, delivery)
        clock.advance(60)
        result = dev.request_password_reset("trader@example.com")
        self.assertTrue(result["dev_reset_link"].startswith("http://localhost:5173/#reset-password?"))
        self.assertNotIn("dev_otp", result)


if __name__ == "__main__":
    unittest.main()
