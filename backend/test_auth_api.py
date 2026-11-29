"""HTTP-level auth tests (need fastapi installed: python -m unittest test_auth_api)."""
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

import auth_routes
from auth_service import AuthConfig, AuthService, MemoryDelivery

PHONE = "+919876543210"
PASSWORD = "Veltrix2026"


class AuthApiTests(unittest.TestCase):
    def setUp(self):
        self.delivery = MemoryDelivery()
        self.service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4), delivery=self.delivery)
        auth_routes.set_service(self.service)
        self.addCleanup(auth_routes.set_service, None)
        app = FastAPI()
        app.include_router(auth_routes.router)
        self.client = TestClient(app)

    def signup(self, client, email="trader@example.com", phone=PHONE):
        self.assertEqual(client.post("/auth/signup/phone/send", json={"phone": phone}).status_code, 200)
        verified = client.post("/auth/signup/phone/verify", json={"phone": phone, "otp": self.delivery.last_code(phone)})
        self.assertEqual(verified.status_code, 200)
        started = client.post("/auth/signup/start", json={
            "phone_token": verified.json()["phone_token"], "name": "Test Trader", "email": email, "password": PASSWORD})
        return started

    def test_signup_login_logout_cycle_with_http_only_cookie(self):
        self.assertFalse(self.client.get("/auth/session").json()["authenticated"])
        self.assertEqual(self.signup(self.client).status_code, 200)
        done = self.client.post("/auth/signup/verify", json={
            "email": "trader@example.com", "otp": self.delivery.last_code("trader@example.com")})
        self.assertEqual(done.status_code, 200)
        cookie = done.headers["set-cookie"].lower()
        self.assertIn("veltrix_session=", cookie)
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=lax", cookie)
        self.assertNotIn("password", done.text.lower())
        self.assertTrue(self.client.get("/auth/session").json()["authenticated"])
        self.assertEqual(self.client.post("/auth/logout").status_code, 200)
        self.assertFalse(self.client.get("/auth/session").json()["authenticated"])

    def test_duplicate_email_returns_409_but_sign_in_still_works(self):
        self.signup(self.client)
        self.client.post("/auth/signup/verify", json={
            "email": "trader@example.com", "otp": self.delivery.last_code("trader@example.com")})
        other = TestClient(self.client.app)
        duplicate = self.signup(other, email="TRADER@example.com", phone="+919123456789")
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.json()["code"], "email_exists")
        self.assertIn("already exists", duplicate.json()["detail"])
        login = other.post("/auth/login", json={"email": "trader@example.com", "password": PASSWORD})
        self.assertEqual(login.status_code, 200)
        self.assertEqual(login.json()["user"]["email"], "trader@example.com")

    def test_login_errors_are_401_and_generic(self):
        response = self.client.post("/auth/login", json={"email": "nobody@example.com", "password": PASSWORD})
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["detail"], "Incorrect email or password.")

    def test_password_reset_with_email_otp_over_http(self):
        self.signup(self.client)
        self.client.post("/auth/signup/verify", json={
            "email": "trader@example.com", "otp": self.delivery.last_code("trader@example.com")})
        self.service.clock = lambda: __import__("time").time() + 120  # step past the resend cooldown
        forgot = self.client.post("/auth/password/forgot", json={"email": "trader@example.com"})
        self.assertEqual(forgot.status_code, 200)
        code = self.delivery.last_code("trader@example.com")
        bad = self.client.post("/auth/password/reset", json={"email": "trader@example.com", "otp": "000000", "new_password": "BrandNew2027"})
        self.assertEqual(bad.status_code, 400)
        good = self.client.post("/auth/password/reset", json={"email": "trader@example.com", "otp": code, "new_password": "BrandNew2027"})
        self.assertEqual(good.status_code, 200)
        self.assertEqual(self.client.post("/auth/login", json={"email": "trader@example.com", "password": PASSWORD}).status_code, 401)
        self.assertEqual(self.client.post("/auth/login", json={"email": "trader@example.com", "password": "BrandNew2027"}).status_code, 200)

    def test_cooldown_maps_to_429_with_retry_after(self):
        self.client.post("/auth/signup/phone/send", json={"phone": PHONE})
        again = self.client.post("/auth/signup/phone/send", json={"phone": PHONE})
        self.assertEqual(again.status_code, 429)
        self.assertIn("retry-after", again.headers)

    def test_main_app_mounts_auth_routes(self):
        from main import app
        paths = {route.path for route in app.routes}
        self.assertTrue({"/auth/session", "/auth/login", "/auth/password/reset", "/stock/{ticker}"} <= paths)


if __name__ == "__main__":
    unittest.main()
