"""HTTP-level auth tests (need fastapi installed: python -m unittest test_auth_api)."""
import time
import unittest
from urllib import parse as urlparse

from fastapi import FastAPI
from fastapi.testclient import TestClient

import auth_routes
from auth_service import AuthConfig, AuthService, MemoryDelivery

PASSWORD = "Veltrix2026"
EMAIL = "trader@example.com"


class AuthApiTests(unittest.TestCase):
    def setUp(self):
        self.delivery = MemoryDelivery()
        self.service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, app_url="http://localhost:5173"),
                                   delivery=self.delivery)
        auth_routes.set_service(self.service)
        self.addCleanup(auth_routes.set_service, None)
        app = FastAPI()
        app.include_router(auth_routes.router)
        self.client = TestClient(app)

    def start(self, client, email=EMAIL):
        return client.post("/auth/signup/start", json={"name": "Test Trader", "email": email, "password": PASSWORD})

    def register(self, client, email=EMAIL):
        self.assertEqual(self.start(client, email).status_code, 200)
        done = client.post("/auth/signup/verify", json={"email": email.lower(), "otp": self.delivery.last_code(email.lower())})
        self.assertEqual(done.status_code, 200)
        return done

    def reset_token(self):
        fragment = urlparse.urlsplit(self.delivery.last_link(EMAIL)).fragment
        return urlparse.parse_qs(fragment.split("?", 1)[1])["token"][0]

    def test_signup_with_email_otp_then_login_logout_cycle_with_http_only_cookie(self):
        self.assertFalse(self.client.get("/auth/session").json()["authenticated"])
        done = self.register(self.client)
        cookie = done.headers["set-cookie"].lower()
        self.assertIn("veltrix_session=", cookie)
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=lax", cookie)
        self.assertNotIn("password", done.text.lower())
        self.assertTrue(self.client.get("/auth/session").json()["authenticated"])
        self.assertEqual(self.client.post("/auth/logout").status_code, 200)
        self.assertFalse(self.client.get("/auth/session").json()["authenticated"])

    def test_the_mobile_otp_endpoints_are_gone(self):
        for path in ("/auth/signup/phone/send", "/auth/signup/phone/verify"):
            self.assertEqual(self.client.post(path, json={"phone": "+919876543210"}).status_code, 404)

    def test_duplicate_email_returns_409_but_sign_in_still_works(self):
        self.register(self.client)
        other = TestClient(self.client.app)
        duplicate = self.start(other, "TRADER@example.com")
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.json()["code"], "email_exists")
        self.assertIn("already exists", duplicate.json()["detail"])
        login = other.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
        self.assertEqual(login.status_code, 200)
        self.assertEqual(login.json()["user"]["email"], EMAIL)

    def test_two_devices_can_be_signed_in_at_once_without_a_code(self):
        self.register(self.client)
        second = TestClient(self.client.app)
        sent = len(self.delivery.outbox)
        self.assertEqual(second.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code, 200)
        self.assertTrue(second.get("/auth/session").json()["authenticated"])
        self.assertTrue(self.client.get("/auth/session").json()["authenticated"])
        self.assertEqual(len(self.delivery.outbox), sent)

    def test_login_errors_are_401_and_generic(self):
        response = self.client.post("/auth/login", json={"email": "nobody@example.com", "password": PASSWORD})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["detail"], "Incorrect email or password.")

    def test_password_reset_with_emailed_link_over_http(self):
        self.register(self.client)
        self.service.clock = lambda: time.time() + 120  # step past the resend cooldown
        forgot = self.client.post("/auth/password/forgot", json={"email": EMAIL})
        self.assertEqual(forgot.status_code, 200)
        self.assertNotIn("dev_reset_link", forgot.json())  # echo is off by default
        token = self.reset_token()
        check = self.client.post("/auth/password/reset/check", json={"email": EMAIL, "token": token})
        self.assertEqual((check.status_code, check.json()), (200, {"valid": True}))
        bad = self.client.post("/auth/password/reset", json={"email": EMAIL, "token": "x" * 43, "new_password": "BrandNew2027"})
        self.assertEqual((bad.status_code, bad.json()["code"]), (400, "reset_link_invalid"))
        good = self.client.post("/auth/password/reset", json={"email": EMAIL, "token": token, "new_password": "BrandNew2027"})
        self.assertEqual(good.status_code, 200)
        self.assertEqual(self.client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code, 401)
        self.assertEqual(self.client.post("/auth/login", json={"email": EMAIL, "password": "BrandNew2027"}).status_code, 200)
        again = self.client.post("/auth/password/reset/check", json={"email": EMAIL, "token": token})
        self.assertEqual((again.status_code, again.json()["code"]), (400, "reset_link_invalid"))

    def test_forgot_answers_identically_for_unknown_emails(self):
        self.register(self.client)
        known = self.client.post("/auth/password/forgot", json={"email": EMAIL})
        unknown = self.client.post("/auth/password/forgot", json={"email": "ghost@example.com"})
        self.assertEqual((known.status_code, set(known.json())), (unknown.status_code, set(unknown.json())))

    def test_cooldown_maps_to_429_with_retry_after(self):
        self.start(self.client)
        again = self.client.post("/auth/signup/resend", json={"email": EMAIL})
        self.assertEqual(again.status_code, 429)
        self.assertIn("retry-after", again.headers)

    def test_main_app_mounts_auth_routes(self):
        from main import app
        paths = {route.path for route in app.routes}
        self.assertTrue({"/auth/session", "/auth/login", "/auth/signup/start", "/auth/password/forgot",
                         "/auth/password/reset/check", "/auth/password/reset", "/stock/{ticker}"} <= paths)


if __name__ == "__main__":
    unittest.main()
