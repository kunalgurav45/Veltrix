"""Tiny ``.env`` loader (standard library only) so e-mail settings can live in ``backend/.env``.

Rules: ``KEY=value`` lines, optional ``export`` prefix, ``#`` comments, optional single/double quotes.
Values already present in the real environment always win, so production secrets set by the host or
process manager are never overridden by a stray file. The file is optional: a missing file is not an error.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import MutableMapping, Optional

_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")


def parse_env_text(text: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in (text or "").splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        match = _LINE.match(raw)
        if not match:
            continue
        key, value = match.groups()
        if value[:1] in ("'", '"') and value.count(value[0]) >= 2:
            value = value[1:value.index(value[0], 1)]           # quoted: keep everything inside, including "#"
        else:
            value = re.split(r"\s+#", value, maxsplit=1)[0].strip()  # unquoted: strip a trailing comment
        values[key] = value
    return values


def load_env_file(path: Optional[str] = None, environ: Optional[MutableMapping[str, str]] = None) -> list[str]:
    """Load ``backend/.env`` (or ``VELTRIX_ENV_FILE``) into ``environ`` without overriding existing keys.

    Returns the names that were set (never their values).
    """
    environ = os.environ if environ is None else environ
    target = Path(path or environ.get("VELTRIX_ENV_FILE") or Path(__file__).resolve().parent / ".env")
    try:
        text = target.read_text(encoding="utf-8")
    except OSError:
        return []
    loaded = []
    for key, value in parse_env_text(text).items():
        if key not in environ:
            environ[key] = value
            loaded.append(key)
    return loaded


def env_int(name: str, default: int, environ: Optional[MutableMapping[str, str]] = None, minimum: int = 1) -> int:
    """Read a positive integer setting (e.g. ``VELTRIX_AUTH_SESSION_DAYS``); bad or missing values give ``default``."""
    environ = os.environ if environ is None else environ
    try:
        value = int(str(environ.get(name, "")).strip())
    except ValueError:
        return default
    return value if value >= minimum else default
