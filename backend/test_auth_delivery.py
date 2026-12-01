"""E-mail delivery + .env tests: SMTP settings from the environment, safe console fallback, templates.

Standard library only (smtplib is replaced by a recorder; nothing leaves the machine):
python -m unittest test_auth_delivery
"""
import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import auth_service
from auth_emails import render_reset_email, render_signup_email
from auth_env import load_env_file, parse_env_text
from auth_service import AuthConfig, AuthService, ConsoleDelivery, RoutedDelivery, SmtpDelivery, channel_mode
from auth_store import MemoryAuthStore

GMAIL = {"VELTRIX_SMTP_HOST": "smtp.gmail.com", "VELTRIX_SMTP_USER": "me@gmail.com",
         "VELTRIX_SMTP_PASSWORD": "abcd efgh ijkl mnop"}


class FakeSmtp:
    """Stands in for smtplib.SMTP / SMTP_SSL and records what the code asked it to do."""

    instances: list = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.context = host, port, context
        self.calls, self.sent = [], []
        FakeSmtp.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, message):
        self.sent.append(message)


class SmtpSettingsTests(unittest.TestCase):
    def test_nothing_configured_means_not_live(self):
        smtp = SmtpDelivery({})
        self.assertFalse(smtp.email_configured)
        self.assertEqual(RoutedDelivery({}).mode, "console")
        self.assertEqual(channel_mode(RoutedDelivery({})), "console")

    def test_host_and_a_sender_make_it_live(self):
        routed = RoutedDelivery({"VELTRIX_SMTP_HOST": "smtp.example.com", "VELTRIX_SMTP_FROM": "no-reply@example.com"})
        self.assertEqual((routed.mode, channel_mode(routed)), ("live", "live"))
        self.assertFalse(SmtpDelivery({"VELTRIX_SMTP_HOST": "smtp.example.com"}).email_configured)  # no sender, no send

    def test_gmail_app_password_spaces_are_ignored_and_defaults_are_starttls_587(self):
        smtp = SmtpDelivery(GMAIL)
        self.assertEqual((smtp.port, smtp.security, smtp.sender), (587, "starttls", "me@gmail.com"))
        self.assertEqual(smtp.password, "abcdefghijklmnop")

    def test_other_hosts_keep_the_password_exactly_as_given(self):
        smtp = SmtpDelivery({"VELTRIX_SMTP_HOST": "smtp.example.com", "VELTRIX_SMTP_USER": "u", "VELTRIX_SMTP_PASSWORD": "a b"})
        self.assertEqual(smtp.password, "a b")

    def test_port_465_means_implicit_tls_and_bad_ports_fall_back(self):
        self.assertEqual(SmtpDelivery({**GMAIL, "VELTRIX_SMTP_PORT": "465"}).security, "ssl")
        self.assertEqual(SmtpDelivery({**GMAIL, "VELTRIX_SMTP_SECURITY": "ssl"}).port, 465)
        self.assertEqual(SmtpDelivery({**GMAIL, "VELTRIX_SMTP_PORT": "abc"}).port, 587)
        self.assertEqual(SmtpDelivery({**GMAIL, "VELTRIX_SMTP_SECURITY": "bogus"}).security, "starttls")


class SmtpSendTests(unittest.TestCase):
    def setUp(self):
        FakeSmtp.instances = []

    def test_starttls_login_and_multipart_message(self):
        with mock.patch.object(auth_service.smtplib, "SMTP", FakeSmtp):
            SmtpDelivery({**GMAIL, "VELTRIX_SMTP_FROM": "Veltrix <no-reply@example.com>"}).send_email(
                "user@example.com", "Hello", "plain body", "<p>html body</p>")
        server = FakeSmtp.instances[0]
        self.assertEqual((server.host, server.port), ("smtp.gmail.com", 587))
        self.assertEqual(server.calls, ["starttls", ("login", "me@gmail.com", "abcdefghijklmnop")])
        message = server.sent[0]
        self.assertEqual((message["To"], message["Subject"], message["From"]), ("user@example.com", "Hello", "Veltrix <no-reply@example.com>"))
        self.assertTrue(message.is_multipart())
        self.assertEqual({part.get_content_type() for part in message.iter_parts()}, {"text/plain", "text/html"})

    def test_implicit_tls_uses_smtp_ssl(self):
        with mock.patch.object(auth_service.smtplib, "SMTP_SSL", FakeSmtp):
            SmtpDelivery({**GMAIL, "VELTRIX_SMTP_PORT": "465"}).send_email("u@example.com", "S", "t")
        self.assertEqual(FakeSmtp.instances[0].calls, [("login", "me@gmail.com", "abcdefghijklmnop")])  # no STARTTLS on top of TLS

    def test_unconfigured_smtp_refuses_to_send(self):
        with self.assertRaises(RuntimeError):
            SmtpDelivery({}).send_email("u@example.com", "S", "t")

    def test_routed_delivery_uses_smtp_when_configured_and_never_prints_the_message(self):
        out = io.StringIO()
        with mock.patch.object(auth_service.smtplib, "SMTP", FakeSmtp), redirect_stdout(out):
            RoutedDelivery(GMAIL).send_email("u@example.com", "Subject", "secret code 123456")
        self.assertEqual(len(FakeSmtp.instances[0].sent), 1)
        self.assertEqual(out.getvalue(), "")

    def test_service_sends_real_mail_end_to_end_through_smtp(self):
        service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, app_url="https://app.example.com"),
                              delivery=RoutedDelivery(GMAIL), store=MemoryAuthStore())
        self.addCleanup(service.close)
        with mock.patch.object(auth_service.smtplib, "SMTP", FakeSmtp):
            started = service.start_signup("Real User", "real@example.com", "Veltrix2026")
        self.assertEqual(started["delivery"], "live")
        self.assertNotIn("dev_otp", started)
        message = FakeSmtp.instances[0].sent[0]
        self.assertEqual(message["To"], "real@example.com")
        self.assertRegex(message.get_body(("plain",)).get_content(), r"\b\d{6}\b")

    def test_a_smtp_failure_becomes_delivery_failed_not_a_crash(self):
        class Boom(FakeSmtp):
            def send_message(self, message):
                raise OSError("connection refused")

        service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4), delivery=RoutedDelivery(GMAIL), store=MemoryAuthStore())
        self.addCleanup(service.close)
        with mock.patch.object(auth_service.smtplib, "SMTP", Boom), self.assertLogs("veltrix.auth", level="ERROR"):
            with self.assertRaises(auth_service.AuthError) as caught:
                service.start_signup("Real User", "real@example.com", "Veltrix2026")
        self.assertEqual((caught.exception.status, caught.exception.code), (503, "delivery_failed"))
        self.assertIsNone(service.store.get_otp("signup_email", "real@example.com"))  # no usable code is left behind


class ConsoleFallbackTests(unittest.TestCase):
    def test_console_delivery_prints_code_and_link_for_local_dev(self):
        service = AuthService(config=AuthConfig(db_path=":memory:", scrypt_n=2 ** 4, expose_otp=True, app_url="http://localhost:5173"),
                              delivery=RoutedDelivery({}), store=MemoryAuthStore())
        self.addCleanup(service.close)
        out = io.StringIO()
        with redirect_stdout(out):
            started = service.start_signup("Dev User", "dev@example.com", "Veltrix2026")
            service.verify_signup("dev@example.com", started["dev_otp"])  # the echoed code really works
            service.clock = lambda: __import__("time").time() + 120
            reset = service.request_password_reset("dev@example.com")
        printed = out.getvalue()
        self.assertIn("DEV e-mail to dev@example.com", printed)
        self.assertIn(started["dev_otp"], printed)
        self.assertIn(reset["dev_reset_link"], printed)
        self.assertEqual(reset["delivery"], "console")


class EnvFileTests(unittest.TestCase):
    def test_parse_handles_comments_quotes_and_export(self):
        values = parse_env_text('# comment\n\nexport A=1\nB = "two words # kept"\nC=\'x\'\nD=plain # trailing\nnot a line\n1BAD=x\n')
        self.assertEqual(values, {"A": "1", "B": "two words # kept", "C": "x", "D": "plain"})

    def test_load_sets_missing_keys_but_never_overrides_the_real_environment(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / ".env"
            path.write_text("VELTRIX_SMTP_HOST=from-file\nVELTRIX_SMTP_USER=file-user\n", encoding="utf-8")
            environ = {"VELTRIX_SMTP_HOST": "from-real-env"}
            loaded = load_env_file(str(path), environ)
        self.assertEqual(loaded, ["VELTRIX_SMTP_USER"])
        self.assertEqual(environ, {"VELTRIX_SMTP_HOST": "from-real-env", "VELTRIX_SMTP_USER": "file-user"})

    def test_missing_file_is_fine(self):
        self.assertEqual(load_env_file("/definitely/not/here/.env", {}), [])

    def test_app_url_comes_from_env_and_has_a_local_default(self):
        self.assertEqual(AuthConfig.from_env({}).app_url, "http://localhost:5173")
        self.assertEqual(AuthConfig.from_env({"VELTRIX_APP_URL": "https://veltrix.example.com/ "}).app_url, "https://veltrix.example.com")


class TemplateTests(unittest.TestCase):
    def test_signup_email_has_code_in_text_and_html(self):
        subject, text, html = render_signup_email("Kunal", "482910", 10)
        self.assertEqual(subject, "Your Veltrix verification code")
        self.assertIn("482910", text)
        self.assertIn("482910", html)

    def test_reset_email_has_the_link_in_both_parts_and_escapes_html(self):
        link = "https://app.example.com/#reset-password?token=abc&email=a%40b.co"
        subject, text, html = render_reset_email("<b>Kunal</b>", link, 30)
        self.assertEqual(subject, "Reset your Veltrix password")
        self.assertIn(link, text)
        self.assertIn("token=abc&amp;email=a%40b.co", html)
        self.assertNotIn("<b>Kunal</b>", html)
        self.assertIn("&lt;b&gt;Kunal&lt;/b&gt;", html)


if __name__ == "__main__":
    unittest.main()
