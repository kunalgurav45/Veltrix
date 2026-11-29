"""Veltrix authentication core: accounts, password hashing, OTPs and sessions.

Deliberately framework-free (standard library only) so it can be unit-tested
without FastAPI and wired into any web layer. ``auth_routes.py`` is the thin
FastAPI adapter.

Security model
- One account per e-mail: ``users.email`` is stored lower-cased with a UNIQUE
  constraint, checked when sign-up starts and enforced again by the database
  when the account is created (so two concurrent sign-ups cannot both win).
- Passwords: scrypt with a per-password random salt (parameters are stored with
  the hash, so they can be raised later without breaking old hashes).
- OTPs: 6 random digits from ``secrets``; only an HMAC of the code is stored;
  time-limited, single use, limited wrong attempts, resend cooldown and an
  hourly send cap per destination.
- Sessions: 256-bit random token in an HttpOnly cookie; only its SHA-256 is
  stored, so a leaked database cannot be replayed. Logout and password reset
  revoke sessions server-side.
- Responses never reveal whether an e-mail has an account, except on sign-up,
  where the spec requires a clear "already exists" error.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import threading
import time
from dataclasses import dataclass, field
from email.message import EmailMessage
from typing import Callable, Optional
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

log = logging.getLogger("veltrix.auth")

DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "auth.db")

EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,}$")
INDIA_MOBILE = re.compile(r"^\+91[6-9]\d{9}$")
E164 = re.compile(r"^\+[1-9]\d{7,14}$")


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
    db_path: str = DEFAULT_DB_PATH
    email_otp_ttl: int = 600          # seconds an e-mail code stays valid
    phone_otp_ttl: int = 300          # seconds a mobile code stays valid
    otp_length: int = 6
    max_otp_attempts: int = 5
    resend_cooldown: int = 30         # minimum seconds between sends to one destination
    max_sends_per_hour: int = 5
    session_ttl: int = 7 * 24 * 3600
    phone_token_ttl: int = 900        # verified-mobile token must be used within 15 min
    pending_ttl: int = 1800           # half-finished sign-up is discarded after 30 min
    login_max_failures: int = 5
    login_lock_seconds: int = 900
    scrypt_n: int = 2 ** 14
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    expose_otp: bool = False          # DEV ONLY: echo the OTP in API responses

    @classmethod
    def from_env(cls) -> "AuthConfig":
        env = os.environ
        return cls(
            db_path=env.get("VELTRIX_AUTH_DB", DEFAULT_DB_PATH),
            cookie_secure=env.get("VELTRIX_AUTH_COOKIE_SECURE", "0") == "1",
            cookie_samesite=env.get("VELTRIX_AUTH_COOKIE_SAMESITE", "lax").lower(),
            expose_otp=env.get("VELTRIX_AUTH_EXPOSE_OTP", "0") == "1",
        )


# --------------------------------------------------------------------------- validation

def normalize_email(value: str) -> str:
    return (value or "").strip().lower()


def validate_email(value: str) -> str:
    email = normalize_email(value)
    if not email or len(email) > 254 or not EMAIL_PATTERN.fullmatch(email) or ".." in email:
        raise AuthError(400, "invalid_email", "Enter a valid email address.")
    return email


def normalize_phone(value: str) -> str:
    compact = re.sub(r"[\s\-().]", "", value or "")
    if compact.startswith("00"):
        compact = "+" + compact[2:]
    if compact.startswith("+91"):
        if not INDIA_MOBILE.fullmatch(compact):
            raise AuthError(400, "invalid_phone", "Enter a valid 10-digit Indian mobile number.")
        return compact
    if not E164.fullmatch(compact):
        raise AuthError(400, "invalid_phone", "Enter a valid mobile number with country code, e.g. +91 98765 43210.")
    return compact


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
    """Sends OTP messages. Subclass or swap for a real provider in production."""

    mode = "console"

    def send_email(self, to: str, subject: str, text: str) -> None:  # pragma: no cover - interface
        raise NotImplementedError

    def send_sms(self, to: str, text: str) -> None:  # pragma: no cover - interface
        raise NotImplementedError


class MemoryDelivery(Delivery):
    """Collects messages in memory; used by tests."""

    mode = "memory"

    def __init__(self):
        self.outbox: list[dict] = []
        self.fail = False

    def send_email(self, to, subject, text):
        if self.fail:
            raise RuntimeError("simulated delivery failure")
        self.outbox.append({"channel": "email", "to": to, "subject": subject, "text": text})

    def send_sms(self, to, text):
        if self.fail:
            raise RuntimeError("simulated delivery failure")
        self.outbox.append({"channel": "sms", "to": to, "text": text})

    def last_code(self, to: str) -> str:
        for message in reversed(self.outbox):
            if message["to"] == to:
                match = re.search(r"\b(\d{6})\b", message["text"])
                if match:
                    return match.group(1)
        raise LookupError(f"no message to {to}")


class ConsoleDelivery(Delivery):
    """Local development fallback: prints the message to the API server console.

    This is NOT delivery. Configure SMTP / Twilio (see README) for real sends.
    """

    mode = "console"

    def send_email(self, to, subject, text):
        print(f"\n[Veltrix auth · DEV e-mail to {to}] {subject}\n{text}\n", flush=True)

    def send_sms(self, to, text):
        print(f"\n[Veltrix auth · DEV SMS to {to}]\n{text}\n", flush=True)


class SmtpTwilioDelivery(Delivery):
    """E-mail through any SMTP server; SMS through Twilio's REST API (stdlib only)."""

    mode = "live"

    def __init__(self, env=None):
        env = env if env is not None else os.environ
        self.host = env.get("VELTRIX_SMTP_HOST", "")
        self.port = int(env.get("VELTRIX_SMTP_PORT", "587"))
        self.user = env.get("VELTRIX_SMTP_USER", "")
        self.password = env.get("VELTRIX_SMTP_PASSWORD", "")
        self.sender = env.get("VELTRIX_SMTP_FROM", self.user)
        self.security = env.get("VELTRIX_SMTP_SECURITY", "starttls").lower()  # starttls | ssl | none
        self.twilio_sid = env.get("VELTRIX_TWILIO_SID", "")
        self.twilio_token = env.get("VELTRIX_TWILIO_TOKEN", "")
        self.twilio_from = env.get("VELTRIX_TWILIO_FROM", "")

    @property
    def email_configured(self) -> bool:
        return bool(self.host and self.sender)

    @property
    def sms_configured(self) -> bool:
        return bool(self.twilio_sid and self.twilio_token and self.twilio_from)

    def send_email(self, to, subject, text):
        if not self.email_configured:
            raise RuntimeError("SMTP is not configured")
        message = EmailMessage()
        message["From"] = self.sender
        message["To"] = to
        message["Subject"] = subject
        message.set_content(text)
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

    def send_sms(self, to, text):
        if not self.sms_configured:
            raise RuntimeError("Twilio is not configured")
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self.twilio_sid}/Messages.json"
        data = urlparse.urlencode({"To": to, "From": self.twilio_from, "Body": text}).encode()
        manager = urlrequest.HTTPPasswordMgrWithDefaultRealm()
        manager.add_password(None, url, self.twilio_sid, self.twilio_token)
        opener = urlrequest.build_opener(urlrequest.HTTPBasicAuthHandler(manager))
        try:
            opener.open(urlrequest.Request(url, data=data), timeout=15).read()
        except urlerror.URLError as exc:
            raise RuntimeError(f"Twilio request failed: {exc}") from exc


class RoutedDelivery(Delivery):
    """Uses live providers where configured and the console fallback otherwise."""

    def __init__(self, env=None):
        self.live = SmtpTwilioDelivery(env)
        self.console = ConsoleDelivery()
        self.mode = "live" if (self.live.email_configured and self.live.sms_configured) else (
            "partial" if (self.live.email_configured or self.live.sms_configured) else "console")

    def send_email(self, to, subject, text):
        (self.live if self.live.email_configured else self.console).send_email(to, subject, text)

    def send_sms(self, to, text):
        (self.live if self.live.sms_configured else self.console).send_sms(to, text)

    def channel_mode(self, channel: str) -> str:
        configured = self.live.email_configured if channel == "email" else self.live.sms_configured
        return "live" if configured else "console"


def channel_mode(delivery: Delivery, channel: str) -> str:
    return delivery.channel_mode(channel) if isinstance(delivery, RoutedDelivery) else delivery.mode


# --------------------------------------------------------------------------- service

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS otps (
    purpose TEXT NOT NULL, subject TEXT NOT NULL, code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
    PRIMARY KEY (purpose, subject)
);
CREATE TABLE IF NOT EXISTS otp_sends (purpose TEXT NOT NULL, subject TEXT NOT NULL, sent_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS otp_sends_lookup ON otp_sends(purpose, subject, sent_at);
CREATE TABLE IF NOT EXISTS phone_verifications (token_hash TEXT PRIMARY KEY, phone TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pending_signups (
    email TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, password_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_failures (
    email TEXT PRIMARY KEY, count INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
"""

PURPOSE_PHONE = "signup_phone"
PURPOSE_SIGNUP = "signup_email"
PURPOSE_RESET = "password_reset"


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


@dataclass
class AuthService:
    config: AuthConfig = field(default_factory=AuthConfig)
    delivery: Delivery = field(default_factory=ConsoleDelivery)
    clock: Callable[[], float] = time.time

    def __post_init__(self):
        if self.config.db_path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(self.config.db_path)), exist_ok=True)
        self._lock = threading.RLock()
        self._db = sqlite3.connect(self.config.db_path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        self._db.commit()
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
            row = self._db.execute("SELECT value FROM meta WHERE key='otp_secret'").fetchone()
            if row:
                return bytes.fromhex(row["value"])
            value = secrets.token_bytes(32)
            self._db.execute("INSERT INTO meta(key, value) VALUES('otp_secret', ?)", (value.hex(),))
            self._db.commit()
            return value

    def _digest(self, purpose: str, subject: str, code: str) -> str:
        return hmac.new(self._secret, f"{purpose}|{subject}|{code}".encode("utf-8"), hashlib.sha256).hexdigest()

    def _purge(self) -> None:
        now = self._now()
        self._db.execute("DELETE FROM otps WHERE expires_at < ?", (now,))
        self._db.execute("DELETE FROM sessions WHERE expires_at < ?", (now,))
        self._db.execute("DELETE FROM phone_verifications WHERE expires_at < ?", (now,))
        self._db.execute("DELETE FROM pending_signups WHERE expires_at < ?", (now,))
        self._db.execute("DELETE FROM otp_sends WHERE sent_at < ?", (now - 3600,))
        self._db.execute("DELETE FROM login_failures WHERE locked_until < ? AND updated_at < ?",
                         (now, now - self.config.login_lock_seconds))

    @staticmethod
    def public_user(row) -> dict:
        return {"id": row["id"], "name": row["name"], "email": row["email"]}

    # ---- OTP engine
    def _issue_otp(self, purpose: str, subject: str, ttl: int) -> str:
        """Create (or replace) the active OTP for a destination, enforcing cooldown and hourly cap."""
        now = self._now()
        existing = self._db.execute(
            "SELECT created_at FROM otps WHERE purpose=? AND subject=?", (purpose, subject)).fetchone()
        if existing and now - existing["created_at"] < self.config.resend_cooldown:
            wait = self.config.resend_cooldown - (now - existing["created_at"])
            raise AuthError(429, "cooldown", f"Please wait {wait}s before requesting another code.", retry_after=wait)
        sent = self._db.execute(
            "SELECT COUNT(*) AS n, MIN(sent_at) AS first FROM otp_sends WHERE purpose=? AND subject=? AND sent_at >= ?",
            (purpose, subject, now - 3600)).fetchone()
        if sent["n"] >= self.config.max_sends_per_hour:
            wait = max(1, 3600 - (now - sent["first"]))
            raise AuthError(429, "send_limit", "Too many codes requested. Please try again later.", retry_after=wait)
        code = "".join(secrets.choice("0123456789") for _ in range(self.config.otp_length))
        self._db.execute(
            "INSERT OR REPLACE INTO otps(purpose, subject, code_hash, expires_at, attempts, created_at) VALUES(?,?,?,?,0,?)",
            (purpose, subject, self._digest(purpose, subject, code), now + ttl, now))
        self._db.execute("INSERT INTO otp_sends(purpose, subject, sent_at) VALUES(?,?,?)", (purpose, subject, now))
        self._db.commit()
        return code

    def _revoke_otp(self, purpose: str, subject: str) -> None:
        self._db.execute("DELETE FROM otps WHERE purpose=? AND subject=?", (purpose, subject))
        self._db.commit()

    def _check_otp(self, purpose: str, subject: str, code: str) -> None:
        """Verify and consume an OTP. Raises AuthError on any failure."""
        code = re.sub(r"\D", "", code or "")
        now = self._now()
        row = self._db.execute("SELECT * FROM otps WHERE purpose=? AND subject=?", (purpose, subject)).fetchone()
        if not row or row["expires_at"] < now:
            if row:
                self._revoke_otp(purpose, subject)
            raise AuthError(400, "otp_invalid", "That code is invalid or has expired. Request a new one.")
        if row["attempts"] >= self.config.max_otp_attempts:
            self._revoke_otp(purpose, subject)
            raise AuthError(400, "otp_locked", "Too many incorrect attempts. Request a new code.")
        if len(code) != self.config.otp_length or not hmac.compare_digest(
                self._digest(purpose, subject, code), row["code_hash"]):
            self._db.execute("UPDATE otps SET attempts = attempts + 1 WHERE purpose=? AND subject=?", (purpose, subject))
            self._db.commit()
            left = self.config.max_otp_attempts - row["attempts"] - 1
            if left <= 0:
                self._revoke_otp(purpose, subject)
                raise AuthError(400, "otp_locked", "Too many incorrect attempts. Request a new code.")
            raise AuthError(400, "otp_wrong", f"Incorrect code. {left} attempt{'s' if left != 1 else ''} left.")
        self._revoke_otp(purpose, subject)

    def _dispatch(self, purpose: str, subject: str, send: Callable[[], None]) -> None:
        try:
            send()
        except Exception:  # noqa: BLE001 - provider errors vary widely
            log.exception("OTP delivery failed for %s", purpose)
            self._revoke_otp(purpose, subject)
            raise AuthError(503, "delivery_failed", "We couldn't send the code right now. Please try again shortly.")

    def _send_result(self, code: str, ttl: int, channel: str) -> dict:
        result = {"sent": True, "expires_in": ttl, "resend_in": self.config.resend_cooldown,
                  "delivery": channel_mode(self.delivery, channel)}
        if self.config.expose_otp:
            result["dev_otp"] = code
        return result

    # ---- sign-up step 2: mobile OTP
    def send_phone_otp(self, phone: str) -> dict:
        phone = normalize_phone(phone)
        with self._lock:
            self._purge()
            code = self._issue_otp(PURPOSE_PHONE, phone, self.config.phone_otp_ttl)
            minutes = self.config.phone_otp_ttl // 60
            self._dispatch(PURPOSE_PHONE, phone, lambda: self.delivery.send_sms(
                phone, f"Your Veltrix verification code is {code}. It expires in {minutes} minutes. Do not share it."))
            return self._send_result(code, self.config.phone_otp_ttl, "sms")

    def verify_phone_otp(self, phone: str, code: str) -> dict:
        phone = normalize_phone(phone)
        with self._lock:
            self._purge()
            self._check_otp(PURPOSE_PHONE, phone, code)
            token = secrets.token_urlsafe(32)
            self._db.execute("INSERT INTO phone_verifications(token_hash, phone, expires_at) VALUES(?,?,?)",
                             (_sha256(token), phone, self._now() + self.config.phone_token_ttl))
            self._db.commit()
            return {"verified": True, "phone_token": token, "phone": phone}

    # ---- sign-up step 3: details + e-mail OTP
    def start_signup(self, phone_token: str, name: str, email: str, password: str) -> dict:
        name = validate_name(name)
        email = validate_email(email)
        validate_password(password, email)
        password_hash = hash_password(password, n=self.config.scrypt_n)  # slow; keep outside the lock
        with self._lock:
            self._purge()
            verified = self._db.execute(
                "SELECT phone FROM phone_verifications WHERE token_hash=? AND expires_at >= ?",
                (_sha256(phone_token or ""), self._now())).fetchone()
            if not verified:
                raise AuthError(400, "phone_not_verified", "Your mobile verification expired. Please verify your number again.")
            if self._db.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                raise AuthError(409, "email_exists",
                                "An account with this email already exists. Sign in instead, or use Forgot password.")
            code = self._issue_otp(PURPOSE_SIGNUP, email, self.config.email_otp_ttl)
            self._db.execute(
                "INSERT OR REPLACE INTO pending_signups(email, name, phone, password_hash, expires_at) VALUES(?,?,?,?,?)",
                (email, name, verified["phone"], password_hash, self._now() + self.config.pending_ttl))
            self._db.commit()
            minutes = self.config.email_otp_ttl // 60
            self._dispatch(PURPOSE_SIGNUP, email, lambda: self.delivery.send_email(
                email, "Your Veltrix verification code",
                f"Hi {name},\n\nYour Veltrix verification code is {code}.\nIt expires in {minutes} minutes.\n\n"
                "If you didn't try to create a Veltrix account, you can ignore this email."))
            return {**self._send_result(code, self.config.email_otp_ttl, "email"), "email": email}

    def resend_signup_otp(self, email: str) -> dict:
        email = validate_email(email)
        with self._lock:
            self._purge()
            pending = self._db.execute("SELECT name FROM pending_signups WHERE email=?", (email,)).fetchone()
            if not pending:
                raise AuthError(400, "no_pending_signup", "Your sign-up session expired. Please start again.")
            code = self._issue_otp(PURPOSE_SIGNUP, email, self.config.email_otp_ttl)
            minutes = self.config.email_otp_ttl // 60
            self._dispatch(PURPOSE_SIGNUP, email, lambda: self.delivery.send_email(
                email, "Your Veltrix verification code",
                f"Hi {pending['name']},\n\nYour Veltrix verification code is {code}.\nIt expires in {minutes} minutes."))
            return {**self._send_result(code, self.config.email_otp_ttl, "email"), "email": email}

    def verify_signup(self, email: str, code: str) -> tuple[dict, str]:
        email = validate_email(email)
        with self._lock:
            self._purge()
            pending = self._db.execute("SELECT * FROM pending_signups WHERE email=?", (email,)).fetchone()
            if not pending:
                raise AuthError(400, "no_pending_signup", "Your sign-up session expired. Please start again.")
            self._check_otp(PURPOSE_SIGNUP, email, code)
            try:
                cursor = self._db.execute(
                    "INSERT INTO users(email, name, phone, password_hash, created_at) VALUES(?,?,?,?,?)",
                    (email, pending["name"], pending["phone"], pending["password_hash"], self._now()))
            except sqlite3.IntegrityError:
                self._db.rollback()
                raise AuthError(409, "email_exists",
                                "An account with this email already exists. Sign in instead, or use Forgot password.")
            self._db.execute("DELETE FROM pending_signups WHERE email=?", (email,))
            self._db.execute("DELETE FROM phone_verifications WHERE phone=?", (pending["phone"],))
            user = self._db.execute("SELECT * FROM users WHERE id=?", (cursor.lastrowid,)).fetchone()
            token = self._create_session(user["id"])
            return self.public_user(user), token

    # ---- sessions
    def _create_session(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = self._now()
        self._db.execute("INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)",
                         (_sha256(token), user_id, now, now + self.config.session_ttl))
        self._db.commit()
        return token

    def get_session(self, token: Optional[str]) -> Optional[dict]:
        if not token:
            return None
        with self._lock:
            row = self._db.execute(
                "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=? AND s.expires_at >= ?",
                (_sha256(token), self._now())).fetchone()
            return self.public_user(row) if row else None

    def logout(self, token: Optional[str]) -> None:
        if not token:
            return
        with self._lock:
            self._db.execute("DELETE FROM sessions WHERE token_hash=?", (_sha256(token),))
            self._db.commit()

    # ---- login
    def login(self, email: str, password: str) -> tuple[dict, str]:
        email = normalize_email(email)
        if not EMAIL_PATTERN.fullmatch(email) or not isinstance(password, str) or not password or len(password) > 128:
            raise AuthError(401, "bad_credentials", "Incorrect email or password.")
        with self._lock:
            self._purge()
            now = self._now()
            failure = self._db.execute("SELECT * FROM login_failures WHERE email=?", (email,)).fetchone()
            if failure and failure["locked_until"] > now:
                wait = failure["locked_until"] - now
                raise AuthError(429, "locked", f"Too many failed attempts. Try again in {max(1, (wait + 59) // 60)} minute(s) "
                                "or reset your password.", retry_after=wait)
            user = self._db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        # Always run one scrypt, whether or not the account exists, so timing does not reveal it.
        ok = verify_password(password, user["password_hash"] if user else self._dummy_hash)
        with self._lock:
            if not user or not ok:
                count = (failure["count"] if failure else 0) + 1
                locked_until = 0
                if count >= self.config.login_max_failures:
                    locked_until, count = now + self.config.login_lock_seconds, 0
                self._db.execute(
                    "INSERT OR REPLACE INTO login_failures(email, count, locked_until, updated_at) VALUES(?,?,?,?)",
                    (email, count, locked_until, now))
                self._db.commit()
                raise AuthError(401, "bad_credentials", "Incorrect email or password.")
            self._db.execute("DELETE FROM login_failures WHERE email=?", (email,))
            self._db.commit()
            return self.public_user(user), self._create_session(user["id"])

    # ---- forgot password
    def request_password_reset(self, email: str) -> dict:
        """Always answers the same way so the endpoint cannot be used to discover registered emails."""
        email = validate_email(email)
        generic = {"sent": True, "expires_in": self.config.email_otp_ttl, "resend_in": self.config.resend_cooldown,
                   "delivery": channel_mode(self.delivery, "email")}
        with self._lock:
            self._purge()
            user = self._db.execute("SELECT id, name FROM users WHERE email=?", (email,)).fetchone()
            if not user:
                return generic
            try:
                code = self._issue_otp(PURPOSE_RESET, email, self.config.email_otp_ttl)
            except AuthError as err:
                if err.code in ("cooldown", "send_limit"):
                    return generic
                raise
            minutes = self.config.email_otp_ttl // 60
            try:
                self.delivery.send_email(
                    email, "Reset your Veltrix password",
                    f"Hi {user['name']},\n\nUse this code to reset your Veltrix password: {code}\n"
                    f"It expires in {minutes} minutes and works once.\n\n"
                    "If you didn't ask for this, ignore this email; your password has not changed.")
            except Exception:  # noqa: BLE001
                log.exception("Password reset delivery failed")
                self._revoke_otp(PURPOSE_RESET, email)
                raise AuthError(503, "delivery_failed", "We couldn't send the code right now. Please try again shortly.")
            if self.config.expose_otp:
                return {**generic, "dev_otp": code}
            return generic

    def reset_password(self, email: str, code: str, new_password: str) -> dict:
        email = validate_email(email)
        validate_password(new_password, email)
        new_hash = hash_password(new_password, n=self.config.scrypt_n)
        with self._lock:
            self._purge()
            user = self._db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
            if not user:
                # Same message as a wrong code: no account discovery.
                raise AuthError(400, "otp_invalid", "That code is invalid or has expired. Request a new one.")
            self._check_otp(PURPOSE_RESET, email, code)
            self._db.execute("UPDATE users SET password_hash=? WHERE id=?", (new_hash, user["id"]))
            self._db.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))  # sign out everywhere
            self._db.execute("DELETE FROM login_failures WHERE email=?", (email,))
            self._db.commit()
            return {"reset": True}

    def close(self) -> None:
        with self._lock:
            self._db.close()


def build_default_service() -> AuthService:
    config = AuthConfig.from_env()
    return AuthService(config=config, delivery=RoutedDelivery())
