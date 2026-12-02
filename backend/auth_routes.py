"""FastAPI routes for Veltrix authentication (mounted under ``/auth``).

Thin adapter over ``auth_service.AuthService``. Wiring in ``main.py`` is two
lines: import ``router`` and ``app.include_router(router)``.
"""

import functools
import logging
from typing import Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from auth_service import AuthError, AuthService, build_default_service
from auth_store import AuthStoreConfigError, AuthStoreError

log = logging.getLogger("veltrix.auth")

SESSION_COOKIE = "veltrix_session"

router = APIRouter(prefix="/auth", tags=["auth"])

_service: Optional[AuthService] = None


def get_service() -> AuthService:
    """Lazily build the service so importing the app never touches the database.

    The database comes from the environment (VELTRIX_AUTH_DATABASE_URL / DATABASE_URL / VELTRIX_AUTH_DB);
    see ``auth_store.py``. Routes only ever see ``AuthService``, never the database.
    """
    global _service
    if _service is None:
        _service = build_default_service()
    return _service


def set_service(service: Optional[AuthService]) -> None:
    """Swap the service (tests inject an in-memory one)."""
    global _service
    _service = service


# ----- request bodies (length caps stop oversized payloads before any hashing)

class SignupStartBody(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field(max_length=320)
    password: str = Field(max_length=256)


class EmailBody(BaseModel):
    email: str = Field(max_length=320)


class EmailOtpBody(EmailBody):
    otp: str = Field(max_length=12)


class LoginBody(EmailBody):
    password: str = Field(max_length=256)


class ResetLinkBody(EmailBody):
    token: str = Field(max_length=200)


class ResetBody(ResetLinkBody):
    new_password: str = Field(max_length=256)


# ----- helpers

def _error(err: AuthError) -> JSONResponse:
    headers = {"Retry-After": str(err.retry_after)} if err.retry_after else None
    body = {"detail": err.message, "code": err.code}
    if err.retry_after:
        body["retry_after"] = err.retry_after
    return JSONResponse(status_code=err.status, content=body, headers=headers)


def _guarded(handler):
    """Turn AuthError into a JSON error response (keeps the FastAPI signature intact)."""
    @functools.wraps(handler)
    def wrapper(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except AuthError as err:
            return _error(err)
        except AuthStoreConfigError:
            # e.g. DATABASE_URL points at a database with no registered store. The operator needs the
            # detail (logged); the visitor only needs to know sign-in is unavailable.
            log.exception("Auth storage is misconfigured")
            return _error(AuthError(503, "auth_unavailable", "Sign-in is temporarily unavailable. Please try again later."))
        except AuthStoreError:
            log.exception("Auth storage failure")
            return _error(AuthError(503, "auth_unavailable", "Sign-in is temporarily unavailable. Please try again later."))
    return wrapper


def _with_session(payload: dict, token: str, service: AuthService) -> JSONResponse:
    response = JSONResponse(payload)
    response.set_cookie(
        SESSION_COOKIE, token, max_age=service.config.session_ttl, httponly=True, path="/",
        secure=service.config.cookie_secure, samesite=service.config.cookie_samesite,
    )
    response.headers["Cache-Control"] = "no-store"
    return response


def _no_store(payload: dict, status_code: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status_code, headers={"Cache-Control": "no-store"})


# ----- sign-up: name + e-mail + password -> 6-digit e-mail OTP

@router.post("/signup/start")
@_guarded
def signup_start(body: SignupStartBody):
    return _no_store(get_service().start_signup(body.name, body.email, body.password))


@router.post("/signup/resend")
@_guarded
def signup_resend(body: EmailBody):
    return _no_store(get_service().resend_signup_otp(body.email))


@router.post("/signup/verify")
@_guarded
def signup_verify(body: EmailOtpBody):
    service = get_service()
    user, token = service.verify_signup(body.email, body.otp)
    return _with_session({"authenticated": True, "user": user}, token, service)


# ----- sign-in / session

@router.post("/login")
@_guarded
def login(body: LoginBody):
    service = get_service()
    user, token = service.login(body.email, body.password)
    return _with_session({"authenticated": True, "user": user}, token, service)


@router.get("/session")
@_guarded
def session(request: Request):
    service = get_service()
    token = request.cookies.get(SESSION_COOKIE)
    user = service.get_session(token)
    if not user:
        return _no_store({"authenticated": False, "user": None})
    # Re-issue the cookie so its browser-side expiry slides forward together with the server-side one.
    return _with_session({"authenticated": True, "user": user}, token, service)


@router.post("/logout")
@_guarded
def logout(request: Request):
    service = get_service()
    service.logout(request.cookies.get(SESSION_COOKIE))
    response = _no_store({"authenticated": False})
    response.delete_cookie(SESSION_COOKIE, path="/", secure=service.config.cookie_secure,
                           httponly=True, samesite=service.config.cookie_samesite)
    return response


# ----- forgot password (e-mailed reset link -> New Password screen)

@router.post("/password/forgot")
@_guarded
def password_forgot(body: EmailBody):
    return _no_store(get_service().request_password_reset(body.email))


@router.post("/password/reset/check")
@_guarded
def password_reset_check(body: ResetLinkBody):
    return _no_store(get_service().check_reset_link(body.email, body.token))


@router.post("/password/reset")
@_guarded
def password_reset(body: ResetBody):
    return _no_store(get_service().reset_password(body.email, body.token, body.new_password))
