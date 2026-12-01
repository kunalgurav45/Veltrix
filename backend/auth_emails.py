"""Plain-text + HTML bodies for Veltrix's two transactional e-mails (sign-up code, reset link).

Pure functions, no I/O. Each returns ``(subject, text, html)``; the text part is always complete on its
own so clients that block HTML still get the code / link.
"""

from __future__ import annotations

from html import escape

_GOLD, _PANEL, _BG, _MUTED = "#D4AF37", "#1F1F1F", "#141414", "#9a9a9a"


def _frame(heading: str, body_html: str) -> str:
    return (
        f'<div style="background:{_BG};padding:24px;font-family:Arial,Helvetica,sans-serif;color:#eaeaea">'
        f'<div style="max-width:460px;margin:0 auto;background:{_PANEL};border:1px solid {_GOLD};border-radius:12px;padding:28px">'
        f'<p style="margin:0 0 4px;color:{_GOLD};font-weight:700;letter-spacing:2px">VELTRIX</p>'
        f'<h1 style="margin:0 0 16px;font-size:20px;color:#fff">{escape(heading)}</h1>{body_html}'
        f'<p style="margin:24px 0 0;font-size:12px;color:{_MUTED}">Veltrix uses delayed market data and virtual money. It is not a broker.</p>'
        "</div></div>"
    )


def render_signup_email(name: str, code: str, minutes: int) -> tuple[str, str, str]:
    subject = "Your Veltrix verification code"
    text = (f"Hi {name},\n\nYour Veltrix verification code is {code}.\nIt expires in {minutes} minutes.\n\n"
            "If you didn't try to create a Veltrix account, you can ignore this email.")
    html = _frame("Verify your email", (
        f'<p style="margin:0 0 16px">Hi {escape(name)}, enter this code to finish creating your account:</p>'
        f'<p style="margin:0 0 16px;font-size:32px;letter-spacing:8px;font-weight:700;color:{_GOLD}">{escape(code)}</p>'
        f'<p style="margin:0;color:{_MUTED}">It expires in {minutes} minutes. If you didn\'t try to create a Veltrix account, ignore this email.</p>'))
    return subject, text, html


def render_reset_email(name: str, link: str, minutes: int) -> tuple[str, str, str]:
    subject = "Reset your Veltrix password"
    text = (f"Hi {name},\n\nWe received a request to reset your Veltrix password. Open this link to choose a new one:\n\n{link}\n\n"
            f"The link expires in {minutes} minutes and works once.\n\n"
            "If you didn't ask for this, ignore this email; your password has not changed.")
    safe = escape(link, quote=True)
    html = _frame("Reset your password", (
        f'<p style="margin:0 0 16px">Hi {escape(name)}, we received a request to reset your Veltrix password.</p>'
        f'<p style="margin:0 0 20px"><a href="{safe}" style="background:{_GOLD};color:#141414;text-decoration:none;font-weight:700;'
        'padding:12px 20px;border-radius:8px;display:inline-block">Choose a new password</a></p>'
        f'<p style="margin:0 0 8px;color:{_MUTED};font-size:13px">Button not working? Paste this link into your browser:</p>'
        f'<p style="margin:0 0 16px;word-break:break-all;font-size:12px"><a href="{safe}" style="color:{_GOLD}">{escape(link)}</a></p>'
        f'<p style="margin:0;color:{_MUTED}">The link expires in {minutes} minutes and works once. If you didn\'t ask for this, ignore this email.</p>'))
    return subject, text, html
