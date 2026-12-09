"""Veltrix authentication core: accounts, password hashing, OTPs and sessions.

Deliberately framework-free (standard library only) so it can be unit-tested
without FastAPI and wired into any web layer. ``auth_routes.py`` is the thin
FastAPI adapter, and every database access goes through ``auth_store.AuthStore``
(select the database with DATABASE_URL / VELTRIX_AUTH_DATABASE_URL), so this
file contains business rules only and no SQL.

Security model
- One account per e-mail: the e-mail is stored lower-cased under a UNIQUE
  constraint, checked when sign-up starts and enforced again by the store
  (``DuplicateEmailError``) when the account is created, so two concurrent
  sign-ups cannot both win. Signing in again with the same account is always allowed.
- Passwords: scrypt with a per-password random salt (parameters are stored with
  the hash, so they can be raised later without breaking old hashes).
- Sign-up is e-mail only: name + e-mail + password, then a 6-digit e-mail OTP creates the account.
  OTPs are 6 random digits from ``secrets``; only an HMAC of the code is stored; time-limited,
  single use, limited wrong attempts, resend cooldown and an hourly send cap per destination.
- Forgot password: an e-mailed link carrying a 256-bit random token (only its HMAC is stored,
  single use, time-limited, same cooldown / hourly cap). The token travels in the URL *fragment*, so it
  is never sent to a server or leaked through Referer headers.
- Sessions: 256-bit random token in an HttpOnly cookie; only its SHA-256 is
  stored, so a leaked database cannot be replayed. Logout and password reset
  revoke sessions server-side.
- Responses never reveal whether an e-mail has an account, except on sign-up,
  where the spec requires a clear "already exists" error.
"""

from __future__ import annotations

import requests
import hashlib
import hmac
import logging
import os
import re
import secrets
import smtplib
import ssl
import threading
import time
from dataclasses import dataclass, field
from email.message import EmailMessage
from typing import Callable, Optional
from urllib import parse as urlparse

from auth_emails import render_reset_email, render_signup_email
from auth_env import env_int, load_env_file
from auth_store import (  # noqa: E402  (kept after the stdlib block on purpose)
    DEFAULT_DB_PATH, SESSION_TTL_SECONDS, AuthStore, AuthStoreConfigError, DuplicateEmailError, build_store, describe_database_url,
    resolve_database_url,
)

log = logging.getLogger("veltrix.auth")

EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,}$")


class AuthError(Exception):
    """A user-facing failure with an HTTP-ish status and a stable machine code."""

    def __init__(self, status: int, code: str, message: str, retry_after: Optional[int] = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.retry_after = retry_after


@dataclass
class AuthConfig:
    db_path: str = DEFAULT_DB_PATH    # legacy SQLite file path (used when database_url is empty)
    database_url: str = ""            # e.g. sqlite:///data/auth.db, postgresql://... (see auth_store.py)
    email_otp_ttl: int = 600          # seconds a sign-up e-mail code stays valid
    reset_link_ttl: int = 1800        # seconds a password-reset link stays valid
    otp_length: int = 6
    max_otp_attempts: int = 5
    resend_cooldown: int = 30         # minimum seconds between sends to one destination
    max_sends_per_hour: int = 5
    session_ttl: int = SESSION_TTL_SECONDS  # sliding: every valid session check pushes expiry this far ahead (90 days)
    pending_ttl: int = 1800           # half-finished sign-up is discarded after 30 min
    login_max_failures: int = 5
    login_lock_seconds: int = 900
    scrypt_n: int = 2 ** 14
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    expose_otp: bool = False          # DEV ONLY: echo the OTP / reset link in API responses (console delivery only)
    app_url: str = "http://localhost:5173"  # public URL of the web app; reset links point here

    @property
    def store_url(self) -> str:
        return self.database_url or resolve_database_url({}, self.db_path)

    @classmethod
    def from_env(cls, env=None) -> "AuthConfig":
        env = os.environ if env is None else env
        environment = (env.get("VELTRIX_ENV") or "").strip().lower()
        production = environment in ("production", "prod")
        wants_echo = env.get("VELTRIX_AUTH_EXPOSE_OTP", "0") == "1" or environment in ("development", "dev", "local")
        if production and wants_echo:
            log.warning("OTP echo requested but VELTRIX_ENV=production: it stays disabled.")
        return cls(
            db_path=env.get("VELTRIX_AUTH_DB") or DEFAULT_DB_PATH,
            database_url=resolve_database_url(env),
            session_ttl=env_int("VELTRIX_AUTH_SESSION_DAYS", SESSION_TTL_SECONDS // 86400, env) * 86400,
            cookie_secure=env.get("VELTRIX_AUTH_COOKIE_SECURE", "0") == "1",
            cookie_samesite=env.get("VELTRIX_AUTH_COOKIE_SAMESITE", "lax").lower(),
            expose_otp=wants_echo and not production,
            app_url=(env.get("VELTRIX_APP_URL") or "http://localhost:5173").strip().rstrip("/"),
        )


# --------------------------------------------------------------------------- validation

def normalize_email(value: str) -> str:
    return (value or "").strip().lower()


def validate_email(value: str) -> str:
    email = normalize_email(value)
    if not email or len(email) > 254 or not EMAIL_PATTERN.fullmatch(email) or ".." in email:
        raise AuthError(400, "invalid_email", "Enter a valid email address.")
    return email


def validate_name(value: str) -> str:
    name = re.sub(r"\s+", " ", (value or "").strip())
    if len(name) < 2 or len(name) > 60:
        raise AuthError(400, "invalid_name", "Enter your full name (2 to 60 characters).")
    return name


def validate_password(password: str, email: str = "") -> str:
    if not isinstance(password, str) or len(password) < 8:
        raise AuthError(400, "weak_password", "Password must be at least 8 characters.")
    if len(password) > 128:
        raise AuthError(400, "weak_password", "Password must be 128 characters or fewer.")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise AuthError(400, "weak_password", "Password must include at least one letter and one number.")
    if email and password.strip().lower() == email.lower():
        raise AuthError(400, "weak_password", "Password cannot be the same as your email.")
    return password


# --------------------------------------------------------------------------- password hashing

def hash_password(password: str, n: int = 2 ** 14, r: int = 8, p: int = 1) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32, maxmem=128 * 1024 * 1024)
    return f"scrypt${n}${r}${p}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_hex, digest_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"), salt=bytes.fromhex(salt_hex), n=int(n), r=int(r), p=int(p),
            dklen=len(digest_hex) // 2, maxmem=128 * 1024 * 1024,
        )
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


# --------------------------------------------------------------------------- delivery

class Delivery:
    """Sends e-mail. Subclass or swap for another provider if SMTP is not an option."""

    mode = "console"

    def send_email(self, to: str, subject: str, text: str, html: Optional[str] = None) -> None:  # pragma: no cover - interface
        raise NotImplementedError


class MemoryDelivery(Delivery):
    """Collects messages in memory; used by tests."""

    mode = "memory"

    def __init__(self):
        self.outbox: list[dict] = []
        self.fail = False

    def send_email(self, to, subject, text, html=None):
        if self.fail:
            raise RuntimeError("simulated delivery failure")
        self.outbox.append({"channel": "email", "to": to, "subject": subject, "text": text, "html": html})

    def last_code(self, to: str) -> str:
        for message in reversed(self.outbox):
            if message["to"] == to:
                match = re.search(r"\b(\d{6})\b", message["text"])
                if match:
                    return match.group(1)
        raise LookupError(f"no message to {to}")

    def last_link(self, to: str) -> str:
        for message in reversed(self.outbox):
            if message["to"] == to:
                match = re.search(r"https?://\S+", message["text"])
                if match:
                    return match.group(0)
        raise LookupError(f"no link sent to {to}")


class ConsoleDelivery(Delivery):
    """Local development fallback: prints the message to the API server console.

    This is NOT delivery. Set the VELTRIX_SMTP_* variables (see backend/.env.example) for real sends.
    """

    mode = "console"

    def send_email(self, to, subject, text, html=None):
        print(f"\n[Veltrix auth · DEV e-mail to {to}] {subject}\n{text}\n", flush=True)


class SmtpDelivery(Delivery):
    """E-mail through any SMTP server (Gmail with an App Password, Brevo, Resend, SendGrid, Mailgun, SES...).

    Configure with VELTRIX_SMTP_HOST / _PORT / _USER / _PASSWORD / _FROM / _SECURITY. Standard library only.
    """

    mode = "live"

    def __init__(self, env=None):
        env = env if env is not None else os.environ
        self.brevo_api_key = (env.get("BREVO_API_KEY") or "").strip()
        self.mail_from = (env.get("MAIL_FROM") or "").strip()
        self.host = (env.get("VELTRIX_SMTP_HOST") or "").strip()
        self.user = (env.get("VELTRIX_SMTP_USER") or "").strip()
        password = env.get("VELTRIX_SMTP_PASSWORD") or ""
        if self.host.lower() == "smtp.gmail.com":
            password = re.sub(r"\s+", "", password)
        self.password = password
        self.sender = (env.get("VELTRIX_SMTP_FROM") or self.user or self.mail_from).strip()
        security = (env.get("VELTRIX_SMTP_SECURITY") or "").strip().lower()
        try:
            self.port = int(env.get("VELTRIX_SMTP_PORT") or (465 if security == "ssl" else 587))
        except ValueError:
            self.port = 587
        self.security = security if security in ("starttls", "ssl", "none") else ("ssl" if self.port == 465 else "starttls")

    @property
    def email_configured(self) -> bool:
        return bool(self.brevo_api_key and (self.mail_from or self.sender)) or bool(self.host and self.sender)

    def send_email(self, to, subject, text, html=None):
        if not self.email_configured:
            raise RuntimeError("Email delivery is not configured")

        if self.brevo_api_key:
            raw_sender = self.mail_from or self.sender
            sender_name = "Veltrix"
            sender_email = raw_sender
            if "<" in raw_sender and ">" in raw_sender:
                sender_name = raw_sender.split("<", 1)[0].strip().strip('"') or "Veltrix"
                sender_email = raw_sender.split("<", 1)[1].split(">", 1)[0].strip()

            payload = {
                "sender": {"email": sender_email, "name": sender_name},
                "to": [{"email": to}],
                "subject": subject,
                "textContent": text,
            }
            if html:
                payload["htmlContent"] = html

            resp = requests.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={
                    "api-key": self.brevo_api_key,
                    "content-type": "application/json",
                    "accept": "application/json",
                },
                json=payload,
                timeout=15,
            )
            resp.raise_for_status()
            return

        message = EmailMessage()
        message["From"] = self.sender
        message["To"] = to
        message["Subject"] = subject
        message.set_content(text)
        if html:
            message.add_alternative(html, subtype="html")
        context = ssl.create_default_context()
        if self.security == "ssl":
            server = smtplib.SMTP_SSL(self.host, self.port, timeout=15, context=context)
        else:
            server = smtplib.SMTP(self.host, self.port, timeout=15)
        with server:
            if self.security == "starttls":
                server.starttls(context=context)
            if self.user:
                server.login(self.user, self.password)
            server.send_message(message)


class RoutedDelivery(Delivery):
    """Sends through SMTP when it is configured and falls back to the console otherwise (local dev)."""

    def __init__(self, env=None):
        self.live = SmtpDelivery(env)
        self.console = ConsoleDelivery()
        self.mode = "live" if self.live.email_configured else "console"

    def send_email(self, to, subject, text, html=None):
        (self.live if self.live.email_configured else self.console).send_email(to, subject, text, html)

    def channel_mode(self, channel: str = "email") -> str:
        return "live" if self.live.email_configured else "console"


def channel_mode(delivery: Delivery, channel: str = "email") -> str:
    return delivery.channel_mode(channel) if isinstance(delivery, RoutedDelivery) else delivery.mode


# --------------------------------------------------------------------------- service

PURPOSE_SIGNUP = "signup_email"
PURPOSE_RESET = "password_reset_link"


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


@dataclass
class AuthService:
    config: AuthConfig = field(default_factory=AuthConfig)
    delivery: Delivery = field(default_factory=ConsoleDelivery)
    clock: Callable[[], float] = time.time
    store: Optional[AuthStore] = None  # None -> built from config.store_url

    def __post_init__(self):
        self._lock = threading.RLock()
        if self.store is None:
            self.store = build_store(self.config.store_url)
        self._secret = self._load_secret()
        self._dummy_hash = hash_password("veltrix-dummy-password", n=self.config.scrypt_n)

    # ---- helpers
    def _now(self) -> int:
        return int(self.clock())

    def _load_secret(self) -> bytes:
        configured = os.environ.get("VELTRIX_AUTH_SECRET")
        if configured:
            return configured.encode("utf-8")
        with self._lock:
            stored = self.store.get_meta("otp_secret")
            if stored:
                return bytes.fromhex(stored)
            value = secrets.token_bytes(32)
            self.store.set_meta("otp_secret", value.hex())
            return value

    def _digest(self, purpose: str, subject: str, code: str) -> str:
        return hmac.new(self._secret, f"{purpose}|{subject}|{code}".encode("utf-8"), hashlib.sha256).hexdigest()

    def _purge(self) -> None:
        self.store.purge(self._now(), self.config.login_lock_seconds)

    @staticmethod
    def public_user(row) -> dict:
        return {"id": row["id"], "name": row["name"], "email": row["email"]}

    # ---- OTP engine
    def _issue_otp(self, purpose: str, subject: str, ttl: int, secret: Optional[str] = None) -> str:
        """Create (or replace) the active OTP (or, with ``secret``, link token) for a destination,
        enforcing the resend cooldown and the hourly cap. Returns the plaintext value to e-mail."""
        now = self._now()
        existing = self.store.get_otp(purpose, subject)
        if existing and now - existing["created_at"] < self.config.resend_cooldown:
            wait = self.config.resend_cooldown - (now - existing["created_at"])
            raise AuthError(429, "cooldown", f"Please wait {wait}s before requesting another code.", retry_after=wait)
        sent, first = self.store.otp_send_stats(purpose, subject, now - 3600)
        if sent >= self.config.max_sends_per_hour:
            wait = max(1, 3600 - (now - first))
            raise AuthError(429, "send_limit", "Too many codes requested. Please try again later.", retry_after=wait)
        code = secret or "".join(secrets.choice("0123456789") for _ in range(self.config.otp_length))
        with self.store.transaction():
            self.store.put_otp(purpose, subject, self._digest(purpose, subject, code), now + ttl, now)
            self.store.record_otp_send(purpose, subject, now)
        return code

    def _revoke_otp(self, purpose: str, subject: str) -> None:
        self.store.delete_otp(purpose, subject)

    def _check_otp(self, purpose: str, subject: str, code: str) -> None:
        """Verify and consume an OTP. Raises AuthError on any failure."""
        code = re.sub(r"\D", "", code or "")
        now = self._now()
        row = self.store.get_otp(purpose, subject)
        if not row or row["expires_at"] < now:
            if row:
                self._revoke_otp(purpose, subject)
            raise AuthError(400, "otp_invalid", "That code is invalid or has expired. Request a new one.")
        if row["attempts"] >= self.config.max_otp_attempts:
            self._revoke_otp(purpose, subject)
            raise AuthError(400, "otp_locked", "Too many incorrect attempts. Request a new code.")
        if len(code) != self.config.otp_length or not hmac.compare_digest(
                self._digest(purpose, subject, code), row["code_hash"]):
            self.store.increment_otp_attempts(purpose, subject)
            left = self.config.max_otp_attempts - row["attempts"] - 1
            if left <= 0:
                self._revoke_otp(purpose, subject)
                raise AuthError(400, "otp_locked", "Too many incorrect attempts. Request a new code.")
            raise AuthError(400, "otp_wrong", f"Incorrect code. {left} attempt{'s' if left != 1 else ''} left.")
        self._revoke_otp(purpose, subject)

    def _check_reset_token(self, email: str, token: str, consume: bool) -> None:
        """Verify an e-mailed reset token. Tokens are 256-bit random, so wrong guesses are not counted
        (counting would let a stranger burn a victim's link); comparison is constant time."""
        token = (token or "").strip()
        row = self.store.get_otp(PURPOSE_RESET, email)
        valid = bool(row) and row["expires_at"] >= self._now() and 20 <= len(token) <= 200 and hmac.compare_digest(
            self._digest(PURPOSE_RESET, email, token), row["code_hash"])
        if not valid:
            if row and row["expires_at"] < self._now():
                self._revoke_otp(PURPOSE_RESET, email)
            raise AuthError(400, "reset_link_invalid", "This reset link is invalid or has expired. Request a new one.")
        if consume:
            self._revoke_otp(PURPOSE_RESET, email)

    def _dispatch(self, purpose: str, subject: str, send: Callable[[], None]) -> None:
        try:
            send()
        except Exception:  # noqa: BLE001 - provider errors vary widely
            log.exception("OTP delivery failed for %s", purpose)
            self._revoke_otp(purpose, subject)
            raise AuthError(503, "delivery_failed", "We couldn't send the code right now. Please try again shortly.")

    def _dev_echo(self) -> bool:
        """Codes / links may only be echoed in API responses in dev mode AND when e-mail is console-only
        (nothing real is being sent). A configured live provider never echoes."""
        return bool(self.config.expose_otp and channel_mode(self.delivery, "email") != "live")

    def _send_result(self, code: str, ttl: int) -> dict:
        result = {"sent": True, "expires_in": ttl, "resend_in": self.config.resend_cooldown,
                  "delivery": channel_mode(self.delivery, "email")}
        if self._dev_echo():
            result["dev_otp"] = code
        return result

    def _signup_mail(self, email: str, name: str, code: str) -> Callable[[], None]:
        subject, text, html = render_signup_email(name, code, self.config.email_otp_ttl // 60)
        return lambda: self.delivery.send_email(email, subject, text, html)

    # ---- sign-up: name + e-mail + password, then a 6-digit e-mail OTP creates the account
    def start_signup(self, name: str, email: str, password: str) -> dict:
        name = validate_name(name)
        email = validate_email(email)
        validate_password(password, email)
        password_hash = hash_password(password, n=self.config.scrypt_n)  # slow; keep outside the lock
        with self._lock:
            self._purge()
            if self.store.get_user_by_email(email):
                raise AuthError(409, "email_exists",
                                "An account with this email already exists. Sign in instead, or use Forgot password.")
            code = self._issue_otp(PURPOSE_SIGNUP, email, self.config.email_otp_ttl)
            self.store.put_pending_signup(email, name, "", password_hash, self._now() + self.config.pending_ttl)
            self._dispatch(PURPOSE_SIGNUP, email, self._signup_mail(email, name, code))
            return {**self._send_result(code, self.config.email_otp_ttl), "email": email}

    def resend_signup_otp(self, email: str) -> dict:
        email = validate_email(email)
        with self._lock:
            self._purge()
            pending = self.store.get_pending_signup(email)
            if not pending:
                raise AuthError(400, "no_pending_signup", "Your sign-up session expired. Please start again.")
            code = self._issue_otp(PURPOSE_SIGNUP, email, self.config.email_otp_ttl)
            self._dispatch(PURPOSE_SIGNUP, email, self._signup_mail(email, pending["name"], code))
            return {**self._send_result(code, self.config.email_otp_ttl), "email": email}

    def verify_signup(self, email: str, code: str) -> tuple[dict, str]:
        email = validate_email(email)
        with self._lock:
            self._purge()
            pending = self.store.get_pending_signup(email)
            if not pending:
                raise AuthError(400, "no_pending_signup", "Your sign-up session expired. Please start again.")
            self._check_otp(PURPOSE_SIGNUP, email, code)
            try:
                with self.store.transaction():
                    user = self.store.create_user(email, pending["name"], None, pending["password_hash"], self._now())
                    self.store.delete_pending_signup(email)
                    token = self._create_session(user["id"])
            except DuplicateEmailError:
                raise AuthError(409, "email_exists",
                                "An account with this email already exists. Sign in instead, or use Forgot password.")
            return self.public_user(user), token

    # ---- sessions
    def _create_session(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = self._now()
        self.store.create_session(_sha256(token), user_id, now, now + self.config.session_ttl)
        return token

    def get_session(self, token: Optional[str]) -> Optional[dict]:
        if not token:
            return None
        with self._lock:
            now = self._now()
            digest = _sha256(token)
            row = self.store.get_session_user(digest, now)
            if not row:
                return None
            # Sliding window: a valid check keeps the session alive; it ends only on logout / password reset.
            self.store.touch_session(digest, now, now + self.config.session_ttl)
            return self.public_user(row)

    def logout(self, token: Optional[str]) -> None:
        if not token:
            return
        with self._lock:
            self.store.delete_session(_sha256(token))

    # ---- login
    def login(self, email: str, password: str) -> tuple[dict, str]:
        email = normalize_email(email)
        if not EMAIL_PATTERN.fullmatch(email) or not isinstance(password, str) or not password or len(password) > 128:
            raise AuthError(401, "bad_credentials", "Incorrect email or password.")
        with self._lock:
            self._purge()
            now = self._now()
            failure = self.store.get_login_failure(email)
            if failure and failure["locked_until"] > now:
                wait = failure["locked_until"] - now
                raise AuthError(429, "locked", f"Too many failed attempts. Try again in {max(1, (wait + 59) // 60)} minute(s) "
                                "or reset your password.", retry_after=wait)
            user = self.store.get_user_by_email(email)
        # Always run one scrypt, whether or not the account exists, so timing does not reveal it.
        ok = verify_password(password, user["password_hash"] if user else self._dummy_hash)
        with self._lock:
            if not user or not ok:
                count = (failure["count"] if failure else 0) + 1
                locked_until = 0
                if count >= self.config.login_max_failures:
                    locked_until, count = now + self.config.login_lock_seconds, 0
                self.store.put_login_failure(email, count, locked_until, now)
                raise AuthError(401, "bad_credentials", "Incorrect email or password.")
            with self.store.transaction():
                self.store.delete_login_failure(email)
                token = self._create_session(user["id"])
            return self.public_user(user), token

    # ---- forgot password: e-mailed link -> New Password screen
    def reset_link(self, email: str, token: str) -> str:
        """The URL e-mailed to the user. The token sits in the fragment, so it is never sent to any server."""
        query = urlparse.urlencode({"token": token, "email": email})
        return f"{self.config.app_url}/#reset-password?{query}"

    def request_password_reset(self, email: str) -> dict:
        """Always answers the same way so the endpoint cannot be used to discover registered emails."""
        email = validate_email(email)
        ttl = self.config.reset_link_ttl
        generic = {"sent": True, "expires_in": ttl, "resend_in": self.config.resend_cooldown,
                   "delivery": channel_mode(self.delivery, "email")}
        with self._lock:
            self._purge()
            user = self.store.get_user_by_email(email)
            if not user:
                return generic
            try:
                token = self._issue_otp(PURPOSE_RESET, email, ttl, secret=secrets.token_urlsafe(32))
            except AuthError as err:
                if err.code in ("cooldown", "send_limit"):
                    return generic
                raise
            link = self.reset_link(email, token)
            subject, text, html = render_reset_email(user["name"], link, ttl // 60)
            self._dispatch(PURPOSE_RESET, email, lambda: self.delivery.send_email(email, subject, text, html))
            if self._dev_echo():
                return {**generic, "dev_reset_link": link}
            return generic

    def check_reset_link(self, email: str, token: str) -> dict:
        """Lets the New Password screen say 'expired' up front. Does not consume the token."""
        email = validate_email(email)
        with self._lock:
            self._purge()
            self._check_reset_token(email, token, consume=False)
            return {"valid": True}

    def reset_password(self, email: str, token: str, new_password: str) -> dict:
        email = validate_email(email)
        validate_password(new_password, email)
        new_hash = hash_password(new_password, n=self.config.scrypt_n)
        with self._lock:
            self._purge()
            user = self.store.get_user_by_email(email)
            if not user:
                # Same message as a bad token: no account discovery.
                raise AuthError(400, "reset_link_invalid", "This reset link is invalid or has expired. Request a new one.")
            self._check_reset_token(email, token, consume=True)
            with self.store.transaction():
                self.store.update_password_hash(user["id"], new_hash)  # overwrites the stored hash
                self.store.delete_user_sessions(user["id"])  # sign out everywhere
                self.store.delete_login_failure(email)
            return {"reset": True}

    def close(self) -> None:
        with self._lock:
            self.store.close()


def build_default_service() -> AuthService:
    load_env_file()  # optional backend/.env; real environment variables always win
    config = AuthConfig.from_env()
    store = build_store(config.store_url)  # raises AuthStoreConfigError with a clear message when unusable
    log.info("Auth storage: %s (%s)", store.name, describe_database_url(config.store_url))
    delivery = RoutedDelivery()
    if delivery.mode == "console":
        log.warning("No SMTP configured (VELTRIX_SMTP_HOST / VELTRIX_SMTP_FROM): sign-up codes and reset links are "
                    "printed to this console. Fine for local development, not for production.")
    return AuthService(config=config, delivery=delivery, store=store)
