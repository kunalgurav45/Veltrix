"""Persistence layer for Veltrix authentication (repository / storage interface).

``auth_service.AuthService`` holds the business rules (validation, hashing, OTP
policy, cooldowns, lockouts). It never touches a database directly: every read
and write goes through the small ``AuthStore`` interface below. That keeps the
auth routes and the frontend independent of the database, so PostgreSQL,
MongoDB, etc. can be plugged in later by adding ONE class and registering it,
with no change to ``auth_routes.py`` or the UI.

Choosing a database (environment only, no code change)
    VELTRIX_AUTH_DATABASE_URL   auth-specific URL (highest priority)
    DATABASE_URL                shared application URL
    VELTRIX_AUTH_DB             legacy: path of a SQLite file
    (none of the above)         SQLite file ``backend/data/auth.db``

Supported URLs out of the box
    sqlite:///relative/or/absolute/path.db     (also ``sqlite:///:memory:``)
    memory://                                  (volatile; tests and demos)
Anything else (``postgresql://``, ``mongodb://`` ...) needs a registered store;
until then ``build_store`` raises ``AuthStoreConfigError`` with a clear message
instead of silently falling back to a different database.

Adding a database
    class PostgresAuthStore(AuthStore): ...      # implement every abstract method
    register_store("postgresql", lambda url: PostgresAuthStore(url))
    register_store("postgres", ...)               # aliases are fine

Contract notes for implementers
- Rows are plain ``dict`` objects. User rows: id, email, name, phone,
  password_hash, created_at.
- ``create_user`` MUST enforce UNIQUE(email) atomically and raise
  ``DuplicateEmailError``; that constraint is what guarantees one account per
  e-mail even when two sign-ups race.
- Every method is individually atomic. ``transaction()`` groups several calls
  (it may be a no-op for stores without transactions).
- Secrets are never stored in clear text: password hashes, OTP digests and
  session-token hashes arrive already hashed from the service.
- Timestamps are integer Unix seconds supplied by the service.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import threading
from abc import ABC, abstractmethod
from typing import Callable, Dict, Iterator, Optional, Tuple
from urllib import parse as urlparse

DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "auth.db")

# Sessions last until explicit logout (or password reset). To keep dead sessions from piling up forever,
# each one carries a 90-day SLIDING expiry: every valid session check pushes it 90 days forward, so only a
# session unused for 90 straight days is purged. ``touch_session`` writes at most once per refresh interval.
SESSION_TTL_SECONDS = 90 * 24 * 3600
SESSION_REFRESH_SECONDS = 3600


class AuthStoreError(Exception):
    """Base class for storage failures."""


class AuthStoreConfigError(AuthStoreError):
    """The configured database cannot be used (unknown scheme, missing driver, bad URL)."""


class DuplicateEmailError(AuthStoreError):
    """``create_user`` found an existing account with the same (lower-cased) e-mail."""


Row = Dict[str, object]


class AuthStore(ABC):
    """Everything the auth service needs from a database."""

    name = "abstract"

    # ---- lifecycle
    @abstractmethod
    def close(self) -> None: ...

    @contextlib.contextmanager
    def transaction(self) -> Iterator[None]:
        """Group several calls so they commit or roll back together (default: no grouping)."""
        yield

    # ---- key/value metadata (OTP signing secret)
    @abstractmethod
    def get_meta(self, key: str) -> Optional[str]: ...

    @abstractmethod
    def set_meta(self, key: str, value: str) -> None: ...

    # ---- housekeeping
    @abstractmethod
    def purge(self, now: int, login_lock_seconds: int) -> None:
        """Delete expired OTPs, sessions, phone tokens, pending sign-ups, old send records and stale lockouts."""

    # ---- users
    @abstractmethod
    def get_user_by_email(self, email: str) -> Optional[Row]: ...

    @abstractmethod
    def create_user(self, email: str, name: str, phone: Optional[str], password_hash: str, created_at: int) -> Row:
        """Insert a user. Raises DuplicateEmailError if the e-mail is taken."""

    @abstractmethod
    def update_password_hash(self, user_id: int, password_hash: str) -> None: ...

    # ---- sessions (token hashes only)
    @abstractmethod
    def create_session(self, token_hash: str, user_id: int, created_at: int, expires_at: int) -> None: ...

    @abstractmethod
    def get_session_user(self, token_hash: str, now: int) -> Optional[Row]:
        """The user owning an unexpired session, or None."""

    def touch_session(self, token_hash: str, now: int, new_expires_at: int) -> None:
        """Slide an UNEXPIRED session's expiry forward to ``new_expires_at`` (never backwards, never revive an
        expired one). Implementations should skip the write when the gain is under ``SESSION_REFRESH_SECONDS``.
        Default: no-op, so a store that does not override it simply keeps the fixed expiry it was created with."""
        return None

    @abstractmethod
    def delete_session(self, token_hash: str) -> None: ...

    @abstractmethod
    def delete_user_sessions(self, user_id: int) -> None: ...

    # ---- one-time passwords (digests only)
    @abstractmethod
    def get_otp(self, purpose: str, subject: str) -> Optional[Row]:
        """Row with code_hash, expires_at, attempts, created_at."""

    @abstractmethod
    def put_otp(self, purpose: str, subject: str, code_hash: str, expires_at: int, created_at: int) -> None:
        """Create or replace the active OTP for (purpose, subject), resetting attempts to 0."""

    @abstractmethod
    def increment_otp_attempts(self, purpose: str, subject: str) -> None: ...

    @abstractmethod
    def delete_otp(self, purpose: str, subject: str) -> None: ...

    @abstractmethod
    def record_otp_send(self, purpose: str, subject: str, sent_at: int) -> None: ...

    @abstractmethod
    def otp_send_stats(self, purpose: str, subject: str, since: int) -> Tuple[int, Optional[int]]:
        """(number of sends at or after ``since``, timestamp of the earliest of them or None)."""

    # ---- verified mobile numbers
    @abstractmethod
    def put_phone_verification(self, token_hash: str, phone: str, expires_at: int) -> None: ...

    @abstractmethod
    def get_phone_verification(self, token_hash: str, now: int) -> Optional[Row]: ...

    @abstractmethod
    def delete_phone_verifications(self, phone: str) -> None: ...

    # ---- half-finished sign-ups
    @abstractmethod
    def put_pending_signup(self, email: str, name: str, phone: str, password_hash: str, expires_at: int) -> None: ...

    @abstractmethod
    def get_pending_signup(self, email: str) -> Optional[Row]: ...

    @abstractmethod
    def delete_pending_signup(self, email: str) -> None: ...

    # ---- sign-in throttling
    @abstractmethod
    def get_login_failure(self, email: str) -> Optional[Row]:
        """Row with count, locked_until, updated_at."""

    @abstractmethod
    def put_login_failure(self, email: str, count: int, locked_until: int, updated_at: int) -> None: ...

    @abstractmethod
    def delete_login_failure(self, email: str) -> None: ...


# --------------------------------------------------------------------------- SQLite

SQLITE_SCHEMA = """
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


def _row(cursor_row) -> Optional[Row]:
    return dict(cursor_row) if cursor_row is not None else None


class SqliteAuthStore(AuthStore):
    """Default store: one SQLite file (or ``:memory:``)."""

    name = "sqlite"

    def __init__(self, path: str = DEFAULT_DB_PATH):
        self.path = path
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._lock = threading.RLock()
        self._depth = 0
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SQLITE_SCHEMA)
        self._db.commit()

    # -- helpers
    def _exec(self, sql: str, params: tuple = ()):
        with self._lock:
            cursor = self._db.execute(sql, params)
            if self._depth == 0:
                self._db.commit()
            return cursor

    def _one(self, sql: str, params: tuple = ()) -> Optional[Row]:
        with self._lock:
            return _row(self._db.execute(sql, params).fetchone())

    @contextlib.contextmanager
    def transaction(self) -> Iterator[None]:
        with self._lock:
            self._depth += 1
            try:
                yield
            except BaseException:
                self._depth -= 1
                if self._depth == 0:
                    self._db.rollback()
                raise
            else:
                self._depth -= 1
                if self._depth == 0:
                    self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()

    # -- meta
    def get_meta(self, key):
        row = self._one("SELECT value FROM meta WHERE key=?", (key,))
        return row["value"] if row else None

    def set_meta(self, key, value):
        self._exec("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)", (key, value))

    # -- housekeeping
    def purge(self, now, login_lock_seconds):
        with self.transaction():
            self._exec("DELETE FROM otps WHERE expires_at < ?", (now,))
            self._exec("DELETE FROM sessions WHERE expires_at < ?", (now,))
            self._exec("DELETE FROM phone_verifications WHERE expires_at < ?", (now,))
            self._exec("DELETE FROM pending_signups WHERE expires_at < ?", (now,))
            self._exec("DELETE FROM otp_sends WHERE sent_at < ?", (now - 3600,))
            self._exec("DELETE FROM login_failures WHERE locked_until < ? AND updated_at < ?",
                       (now, now - login_lock_seconds))

    # -- users
    def get_user_by_email(self, email):
        return self._one("SELECT * FROM users WHERE email=?", (email,))

    def create_user(self, email, name, phone, password_hash, created_at):
        try:
            cursor = self._exec(
                "INSERT INTO users(email, name, phone, password_hash, created_at) VALUES(?,?,?,?,?)",
                (email, name, phone, password_hash, created_at))
        except sqlite3.IntegrityError as exc:
            with self._lock:
                if self._depth == 0:
                    self._db.rollback()
            raise DuplicateEmailError(email) from exc
        return self._one("SELECT * FROM users WHERE id=?", (cursor.lastrowid,))

    def update_password_hash(self, user_id, password_hash):
        self._exec("UPDATE users SET password_hash=? WHERE id=?", (password_hash, user_id))

    # -- sessions
    def create_session(self, token_hash, user_id, created_at, expires_at):
        self._exec("INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)",
                   (token_hash, user_id, created_at, expires_at))

    def get_session_user(self, token_hash, now):
        return self._one(
            "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash=? AND s.expires_at >= ?",
            (token_hash, now))

    def touch_session(self, token_hash, now, new_expires_at):
        self._exec(
            "UPDATE sessions SET expires_at=? WHERE token_hash=? AND expires_at >= ? AND expires_at < ?",
            (new_expires_at, token_hash, now, new_expires_at - SESSION_REFRESH_SECONDS))

    def delete_session(self, token_hash):
        self._exec("DELETE FROM sessions WHERE token_hash=?", (token_hash,))

    def delete_user_sessions(self, user_id):
        self._exec("DELETE FROM sessions WHERE user_id=?", (user_id,))

    # -- otps
    def get_otp(self, purpose, subject):
        return self._one("SELECT * FROM otps WHERE purpose=? AND subject=?", (purpose, subject))

    def put_otp(self, purpose, subject, code_hash, expires_at, created_at):
        self._exec(
            "INSERT OR REPLACE INTO otps(purpose, subject, code_hash, expires_at, attempts, created_at) VALUES(?,?,?,?,0,?)",
            (purpose, subject, code_hash, expires_at, created_at))

    def increment_otp_attempts(self, purpose, subject):
        self._exec("UPDATE otps SET attempts = attempts + 1 WHERE purpose=? AND subject=?", (purpose, subject))

    def delete_otp(self, purpose, subject):
        self._exec("DELETE FROM otps WHERE purpose=? AND subject=?", (purpose, subject))

    def record_otp_send(self, purpose, subject, sent_at):
        self._exec("INSERT INTO otp_sends(purpose, subject, sent_at) VALUES(?,?,?)", (purpose, subject, sent_at))

    def otp_send_stats(self, purpose, subject, since):
        row = self._one(
            "SELECT COUNT(*) AS n, MIN(sent_at) AS first FROM otp_sends WHERE purpose=? AND subject=? AND sent_at >= ?",
            (purpose, subject, since))
        return int(row["n"]), row["first"]

    # -- phone verifications
    def put_phone_verification(self, token_hash, phone, expires_at):
        self._exec("INSERT INTO phone_verifications(token_hash, phone, expires_at) VALUES(?,?,?)",
                   (token_hash, phone, expires_at))

    def get_phone_verification(self, token_hash, now):
        return self._one("SELECT phone, expires_at FROM phone_verifications WHERE token_hash=? AND expires_at >= ?",
                         (token_hash, now))

    def delete_phone_verifications(self, phone):
        self._exec("DELETE FROM phone_verifications WHERE phone=?", (phone,))

    # -- pending sign-ups
    def put_pending_signup(self, email, name, phone, password_hash, expires_at):
        self._exec(
            "INSERT OR REPLACE INTO pending_signups(email, name, phone, password_hash, expires_at) VALUES(?,?,?,?,?)",
            (email, name, phone, password_hash, expires_at))

    def get_pending_signup(self, email):
        return self._one("SELECT * FROM pending_signups WHERE email=?", (email,))

    def delete_pending_signup(self, email):
        self._exec("DELETE FROM pending_signups WHERE email=?", (email,))

    # -- login failures
    def get_login_failure(self, email):
        return self._one("SELECT * FROM login_failures WHERE email=?", (email,))

    def put_login_failure(self, email, count, locked_until, updated_at):
        self._exec("INSERT OR REPLACE INTO login_failures(email, count, locked_until, updated_at) VALUES(?,?,?,?)",
                   (email, count, locked_until, updated_at))

    def delete_login_failure(self, email):
        self._exec("DELETE FROM login_failures WHERE email=?", (email,))


# --------------------------------------------------------------------------- in-memory

class MemoryAuthStore(AuthStore):
    """Dictionary-backed store with no SQL at all.

    Volatile (data disappears with the process), so it is for tests and demos. It also proves the
    interface is database-agnostic: the whole auth suite runs against it unchanged.
    """

    name = "memory"

    def __init__(self):
        self._lock = threading.RLock()
        self._meta: Dict[str, str] = {}
        self._users: Dict[int, Row] = {}
        self._next_id = 1
        self._sessions: Dict[str, Row] = {}
        self._otps: Dict[Tuple[str, str], Row] = {}
        self._sends: list = []
        self._phones: Dict[str, Row] = {}
        self._pending: Dict[str, Row] = {}
        self._failures: Dict[str, Row] = {}

    @contextlib.contextmanager
    def transaction(self) -> Iterator[None]:
        with self._lock:
            yield

    def close(self) -> None:
        return None

    def get_meta(self, key):
        return self._meta.get(key)

    def set_meta(self, key, value):
        with self._lock:
            self._meta[key] = value

    def purge(self, now, login_lock_seconds):
        with self._lock:
            self._otps = {k: v for k, v in self._otps.items() if v["expires_at"] >= now}
            self._sessions = {k: v for k, v in self._sessions.items() if v["expires_at"] >= now}
            self._phones = {k: v for k, v in self._phones.items() if v["expires_at"] >= now}
            self._pending = {k: v for k, v in self._pending.items() if v["expires_at"] >= now}
            self._sends = [s for s in self._sends if s["sent_at"] >= now - 3600]
            self._failures = {k: v for k, v in self._failures.items()
                              if not (v["locked_until"] < now and v["updated_at"] < now - login_lock_seconds)}

    def get_user_by_email(self, email):
        with self._lock:
            for row in self._users.values():
                if row["email"] == email:
                    return dict(row)
        return None

    def create_user(self, email, name, phone, password_hash, created_at):
        with self._lock:
            if any(row["email"] == email for row in self._users.values()):
                raise DuplicateEmailError(email)
            row = {"id": self._next_id, "email": email, "name": name, "phone": phone,
                   "password_hash": password_hash, "created_at": created_at}
            self._users[self._next_id] = row
            self._next_id += 1
            return dict(row)

    def update_password_hash(self, user_id, password_hash):
        with self._lock:
            if user_id in self._users:
                self._users[user_id]["password_hash"] = password_hash

    def create_session(self, token_hash, user_id, created_at, expires_at):
        with self._lock:
            self._sessions[token_hash] = {"user_id": user_id, "created_at": created_at, "expires_at": expires_at}

    def get_session_user(self, token_hash, now):
        with self._lock:
            session = self._sessions.get(token_hash)
            if not session or session["expires_at"] < now:
                return None
            user = self._users.get(session["user_id"])
            return dict(user) if user else None

    def touch_session(self, token_hash, now, new_expires_at):
        with self._lock:
            session = self._sessions.get(token_hash)
            if session and session["expires_at"] >= now and session["expires_at"] < new_expires_at - SESSION_REFRESH_SECONDS:
                session["expires_at"] = new_expires_at

    def delete_session(self, token_hash):
        with self._lock:
            self._sessions.pop(token_hash, None)

    def delete_user_sessions(self, user_id):
        with self._lock:
            self._sessions = {k: v for k, v in self._sessions.items() if v["user_id"] != user_id}

    def get_otp(self, purpose, subject):
        with self._lock:
            row = self._otps.get((purpose, subject))
            return dict(row) if row else None

    def put_otp(self, purpose, subject, code_hash, expires_at, created_at):
        with self._lock:
            self._otps[(purpose, subject)] = {"purpose": purpose, "subject": subject, "code_hash": code_hash,
                                              "expires_at": expires_at, "attempts": 0, "created_at": created_at}

    def increment_otp_attempts(self, purpose, subject):
        with self._lock:
            if (purpose, subject) in self._otps:
                self._otps[(purpose, subject)]["attempts"] += 1

    def delete_otp(self, purpose, subject):
        with self._lock:
            self._otps.pop((purpose, subject), None)

    def record_otp_send(self, purpose, subject, sent_at):
        with self._lock:
            self._sends.append({"purpose": purpose, "subject": subject, "sent_at": sent_at})

    def otp_send_stats(self, purpose, subject, since):
        with self._lock:
            times = [s["sent_at"] for s in self._sends
                     if s["purpose"] == purpose and s["subject"] == subject and s["sent_at"] >= since]
        return len(times), (min(times) if times else None)

    def put_phone_verification(self, token_hash, phone, expires_at):
        with self._lock:
            self._phones[token_hash] = {"phone": phone, "expires_at": expires_at}

    def get_phone_verification(self, token_hash, now):
        with self._lock:
            row = self._phones.get(token_hash)
            return dict(row) if row and row["expires_at"] >= now else None

    def delete_phone_verifications(self, phone):
        with self._lock:
            self._phones = {k: v for k, v in self._phones.items() if v["phone"] != phone}

    def put_pending_signup(self, email, name, phone, password_hash, expires_at):
        with self._lock:
            self._pending[email] = {"email": email, "name": name, "phone": phone,
                                    "password_hash": password_hash, "expires_at": expires_at}

    def get_pending_signup(self, email):
        with self._lock:
            row = self._pending.get(email)
            return dict(row) if row else None

    def delete_pending_signup(self, email):
        with self._lock:
            self._pending.pop(email, None)

    def get_login_failure(self, email):
        with self._lock:
            row = self._failures.get(email)
            return dict(row) if row else None

    def put_login_failure(self, email, count, locked_until, updated_at):
        with self._lock:
            self._failures[email] = {"email": email, "count": count, "locked_until": locked_until, "updated_at": updated_at}

    def delete_login_failure(self, email):
        with self._lock:
            self._failures.pop(email, None)


# --------------------------------------------------------------------------- factory / registry

StoreFactory = Callable[[str], AuthStore]
_REGISTRY: Dict[str, StoreFactory] = {}


def register_store(scheme: str, factory: StoreFactory) -> None:
    """Make ``scheme://...`` URLs resolve to ``factory(url)``. Later registrations replace earlier ones."""
    _REGISTRY[scheme.lower()] = factory


def _sqlite_from_url(url: str) -> AuthStore:
    parsed = urlparse.urlparse(url)
    if parsed.netloc not in ("", "localhost"):
        raise AuthStoreConfigError("sqlite URLs look like sqlite:///path/to/auth.db (three slashes) or sqlite:///:memory:")
    path = urlparse.unquote(parsed.path)
    if path in ("", "/"):
        return SqliteAuthStore(DEFAULT_DB_PATH)
    if path == "/:memory:":
        return SqliteAuthStore(":memory:")
    # sqlite:///data/auth.db -> relative "data/auth.db"; sqlite:////var/db/auth.db -> absolute "/var/db/auth.db"
    return SqliteAuthStore(path[1:])


register_store("sqlite", _sqlite_from_url)
register_store("memory", lambda _url: MemoryAuthStore())


def resolve_database_url(env=None, db_path: Optional[str] = None) -> str:
    """Pick the auth database URL from the environment (see the module docstring for priority)."""
    env = os.environ if env is None else env
    for key in ("VELTRIX_AUTH_DATABASE_URL", "DATABASE_URL"):
        value = (env.get(key) or "").strip()
        if value:
            return value
    legacy = (env.get("VELTRIX_AUTH_DB") or "").strip()
    path = legacy or db_path or DEFAULT_DB_PATH
    return "sqlite:///:memory:" if path == ":memory:" else f"sqlite:///{urlparse.quote(path)}"


def describe_database_url(url: str) -> str:
    """Log-safe description of a URL (scheme + host only; credentials and paths never printed)."""
    parsed = urlparse.urlparse(url)
    scheme = parsed.scheme or "unknown"
    return f"{scheme}://{parsed.hostname}" if parsed.hostname else f"{scheme}"


def build_store(url: str) -> AuthStore:
    """Create the store for a database URL, or explain exactly what is missing."""
    url = (url or "").strip()
    scheme = urlparse.urlparse(url).scheme.lower()
    # A bare filesystem path (including Windows "C:\\...") is treated as a SQLite file.
    if not scheme or len(scheme) == 1:
        return SqliteAuthStore(url or DEFAULT_DB_PATH)
    factory = _REGISTRY.get(scheme)
    if factory is None:
        known = ", ".join(sorted(f"{name}://" for name in _REGISTRY))
        raise AuthStoreConfigError(
            f"No auth store is registered for '{scheme}://' URLs (known: {known}). Implement AuthStore for that "
            "database and call auth_store.register_store(...), or unset DATABASE_URL / VELTRIX_AUTH_DATABASE_URL "
            "to use the built-in SQLite file.")
    return factory(url)
