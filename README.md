# VELTRIX

VELTRIX (formerly "AI Stock Predictor") is a dark, Kite-style trading terminal UI.

A small stock-analytics app: search a ticker, view historical prices, and see an
experimental short-term forecast.

- **Backend:** FastAPI + yfinance + scikit-learn (`backend/`)
- **Frontend:** React 19 + Vite 8 + TradingView Lightweight Charts (`frontend/`)
- **Data source:** Yahoo Finance via `yfinance` (unofficial, no API key)
- **Phase 1:** process-local TTL cache, ticker format validation, and a bundled 122-instrument searchable catalogue.
- **Phase 2:** candlestick/line/area charts, volume, SMA/EMA/RSI/MACD/Bollinger indicators, 1D-MAX ranges, dark/light chart theme, searchable stock selector.
- **UI revamp (VELTRIX):** 3-panel terminal layout (watchlist | chart | AI prediction & analytics drawer), gold/charcoal palette, SVG logo and splash screen. Frontend only: no backend route, response shape or forecast logic changed.

> **Disclaimer:** the forecast is experimental and educational. It is a simple
> linear regression on past prices and is not financial advice.

## Project layout

```
stock-prediction-app/
├── backend/
│   ├── main.py                  # FastAPI app: all endpoints + forecast model
│   ├── cache.py                 # process-local TTL cache
│   ├── instruments.py           # catalogue loader + search ranking
│   ├── chart_data.py            # intraday chart payload + provider-error mapping (pure, unit-tested)
│   ├── data/instruments.json    # bundled instrument catalogue
│   ├── test_api.py              # API tests (yfinance mocked, no network needed)
│   ├── test_phase1.py           # cache + catalogue tests
│   ├── test_chart_data.py       # intraday payload / error-mapping tests (pure pandas)
│   ├── test_chart_api.py        # /intraday HTTP tests (yfinance mocked)
│   ├── requirements.txt         # pinned direct dependencies
│   └── requirements.lock.txt    # full pinned snapshot incl. transitive deps
└── frontend/
    ├── src/App.jsx              # state + data fetching, composes the terminal layout
    ├── src/components/          # TopBar, Watchlist, AnalyticsPanel, TradingChart, StockSelector,
    │                            #   VeltrixLogo (SVG), SplashScreen
    ├── src/chart/               # indicators.js, chartData.js, signals.js, themes.js (pure, unit-tested)
    ├── src/App.css              # terminal theme + component styles (plain CSS, no Tailwind)
    ├── src/index.css            # global base styles
    ├── tests/*.test.mjs         # indicator, chart-data and signals unit tests (node --test)
    ├── tests/browser-smoke.cjs  # Playwright smoke test (mocked API)
    ├── package.json / package-lock.json
    └── .env.example             # VITE_API_URL
```

## Requirements

- Python **3.11+** (developed on 3.13)
- Node.js **20.19+ or 22.13+** (required by Vite 8 / ESLint 10)

## Run the backend

From `backend/`:

```bash
python -m venv venv
# Windows (PowerShell):  .\venv\Scripts\Activate.ps1
# macOS / Linux:         source venv/bin/activate
pip install -r requirements.txt        # or requirements.lock.txt for exact versions
uvicorn main:app --reload --port 8000
```

API docs are served at <http://127.0.0.1:8000/docs>.

## Run the frontend

From `frontend/`:

```bash
npm install        # first run after Phase 2: adds lightweight-charts and refreshes package-lock.json
npm run dev        # http://localhost:5173
```

> Phase 2 swapped Recharts for `lightweight-charts`. The package-lock.json in this
> repository was not regenerated (the build environment had no network), so run
> `npm install` once and commit the updated lock file. `npm ci` works after that.

The frontend calls `http://127.0.0.1:8000` by default. To point it elsewhere,
copy `.env.example` to `.env.local` and edit `VITE_API_URL`.

Other scripts: `npm run build`, `npm run preview`, `npm run lint`.

## API endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/` | Health check |
| GET | `/health` | Liveness check (`{"status": "ok"}`); never calls the data provider |
| GET | `/instruments?exchange=NSE` | Bundled instrument catalogue (optional exchange/type filters) |
| GET | `/search?q=infosys&limit=10` | Search supported catalogue instruments by symbol or company name |
| GET | `/stock/{ticker}?period=1mo\|3mo\|6mo\|1y\|5y\|max` | Daily OHLCV history (split/dividend adjusted) and currency |
| GET | `/intraday/{ticker}?range=1D\|1W` | Intraday OHLCV bars (5 min for 1D, 15 min for 1W) from Yahoo; may be delayed or missing. Earlier sessions are included before `view_start_index` only to warm up indicators |
| GET | `/realtime/{ticker}` | Latest 1-minute bar from Yahoo (delayed, polled every 30 s by the UI) |
| GET | `/predict/{ticker}?days=1..30` | Weekday forecast; the model is trained on each request |

Tickers use Yahoo symbols, e.g. `AAPL`, `RELIANCE.NS` (NSE), `TCS.BO` (BSE).
In the UI you can also pick NSE/BSE and type `RELIANCE`, and the suffix is added.

## Tests

Backend (from `backend/`, with the venv active):

```bash
python -m unittest test_api test_phase1 test_chart_data test_chart_api -v
```

Frontend unit tests (indicators, chart-data formatting; no browser, no network):

```bash
cd frontend && npm test
```

Frontend browser smoke test (uses a mocked API on port 8001 and Microsoft Edge by default;
set `PW_CHANNEL=chrome` to use Chrome instead):

```bash
# terminal 1, from frontend/  (PowerShell shown; use VAR=value on macOS/Linux)
$env:VITE_API_URL="http://127.0.0.1:8001"; npm run dev -- --port 5174

# terminal 2, from frontend/
npm install --no-save playwright
node tests/browser-smoke.cjs
```

## The VELTRIX interface

- **Top bar:** logo, market + symbol search, timeframes (1D, 1W, 1M, 3M, 1Y, MAX; 6M, 5Y and
  Custom dates are under *More*), chart type (Candles / Line / Area), indicator switches,
  and the chart light/dark toggle.
- **Left, watchlist:** AAPL, MSFT, RELIANCE.NS, TCS.BO, INFY.NS and HDFCBANK.NS by default.
  Each row shows the latest **daily close** and its change versus the previous close,
  loaded from the existing `/stock/{ticker}?period=1mo` endpoint (two requests at a time;
  refresh with the ↻ button). Click a row to load it into the chart. Use "☆ Add to
  watchlist" above the chart to add the active symbol; × removes one. The list is kept in
  the browser's `localStorage`.
- **Centre:** candlestick / line / area chart with volume, overlays and RSI / MACD panes.
- **Right, AI prediction & market analytics:** the `/predict` forecast (change %, target,
  forecast length control, forecast path), a **Bullish / Neutral / Bearish** label (forecast
  change of at least +0.5% / within ±0.5% / at most -0.5%), rule-based trend signals from the
  latest daily bar (price vs SMA 20/50, SMA 20 vs SMA 50, RSI 14, MACD vs signal), and summary
  figures (last close, change vs prior bar, 52W or N-day high/low, 20-day average volume).
- **No confidence score:** `/predict` returns no probability or confidence interval, so none
  is shown. "Signal agreement" is only a count of how many directional indicator readings
  point the same way as the forecast; it is not a probability.
- **Splash:** shown once per browser session; click, Enter or Esc skips it.

## How the charts work

- **Ranges:** 1D and 1W use intraday bars (`/intraday`); 1M, 3M, 6M, 1Y, 5Y, MAX and
  Custom dates use the daily history (`/stock?period=max`), loaded once per symbol.
- **Indicators** (SMA 20/50, EMA 20, RSI 14, MACD 12/26/9, Bollinger 20/2, Volume) are
  calculated in the browser from the real closing prices, over the *full* loaded
  history and then sliced to the visible range, so a short range still shows
  correctly warmed-up values. Where there is not enough history an indicator is left
  empty and a note explains why; nothing is padded or back-filled.
- **EMA** is seeded with the SMA of its first N closes; **RSI** uses Wilder smoothing;
  **Bollinger** uses the population standard deviation.
- **Data labelling:** daily bars are historical and split/dividend adjusted. Intraday
  bars and the latest-price card come from Yahoo Finance and can be delayed or
  incomplete. Nothing in the UI claims real-time data or market open/closed status.
- **Forecast** is drawn as a dashed line on daily ranges that include the latest date,
  and is labelled as an estimate.
- Intraday times are shown in the exchange's local time.

## Known limitations

- Prices are **not real-time**: Yahoo data is unofficial and typically delayed;
  the UI polls rather than streams.
- 1D/1W availability depends on Yahoo: some instruments (many indices, thinly traded or newly listed stocks) return no intraday bars, and 1W uses 15-minute bars from roughly the last month.
- The chart theme toggle styles the chart card only; the rest of the terminal stays dark.
- Watchlist prices are daily closes fetched on load and on refresh, not streaming quotes.
- Forecast skips weekends only (exchange holidays are not excluded) and has no
  accuracy metrics or confidence interval yet.
- A short-lived, process-local TTL cache reduces repeated Yahoo requests; cache entries are lost on restart and multiple workers do not share them.
- Yahoo Finance's terms restrict commercial or redistributed use.


## Accounts, email OTP and sessions (Auth & Onboarding)

Entry sequence: splash animation -> **Welcome to Veltrix** card (once the session has been checked) -> auth flow -> terminal (only after sign-in).

| Flow | Screens |
| --- | --- |
| Open an account | Full name + email + password -> 6-digit **email OTP** -> account created and signed in. There is no mobile / SMS step. |
| Sign in to Veltrix | Email + password. No OTP, and any number of devices can be signed in at once. |
| Forgot password | Email -> "check your email" -> the **reset link** in that email opens the **New Password** screen -> sign in with the new password. |

- The terminal is a separate component (`Terminal` in `App.jsx`) that `AuthGate` mounts **only** for a verified session, so a signed-out visitor never gets a flash of the dashboard (no terminal DOM, no market requests). While the splash plays, the gate already sits beneath it (inert), so the splash fades straight into a solid dark card.
- Frontend: `frontend/src/auth/` (all screens, styles and API helpers). Touchpoints in existing files: `App.jsx` (`App` = splash + `<AuthGate>`, the terminal moved into `Terminal`) and `TopBar.jsx` (`<AccountMenu />`).
- Backend: `backend/auth_service.py` (business rules, standard library only), `backend/auth_store.py` (storage interface + SQLite and in-memory implementations), `backend/auth_routes.py` (FastAPI router, mounted by 2 lines in `main.py`).
- One account per email: e-mail is lower-cased and UNIQUE in the store; sign-up answers 409 `email_exists`, sign-in to that account works as normal (repeat logins are always allowed).
- Passwords: scrypt + random salt. Sessions: random token in an HttpOnly `veltrix_session` cookie (persistent: 90-day sliding window refreshed on every valid session check, so no logout on inactivity or reload; ends only on Logout or password reset; `VELTRIX_AUTH_SESSION_DAYS` overrides), only its SHA-256 is stored; logout and password reset revoke sessions server-side.
- Sign-up OTP: 6 digits, stored only as an HMAC, 10 min, single use, 5 wrong tries, 30 s resend cooldown, 5 sends per hour per address. The account is only created once the code is verified; an email that already has an account is rejected at the first step (409 `email_exists`) before anything is emailed.
- Reset link: `<VELTRIX_APP_URL>/#reset-password?token=...&email=...`. The token is 256-bit random, stored only as an HMAC, valid 30 min, single use, and a newer link replaces the older one. It travels in the URL **fragment**, so it is never sent to a server or leaked through a `Referer` header; the app reads it once and removes it from the address bar. A reset overwrites the stored password hash, signs the user out everywhere and clears any login lockout. `POST /auth/password/forgot` answers identically for unknown emails (no account discovery).
- API: `POST /auth/signup/start` (`name`, `email`, `password`), `/auth/signup/resend`, `/auth/signup/verify`, `/auth/login`, `/auth/session`, `/auth/logout`, `/auth/password/forgot`, `/auth/password/reset/check` (is the link still good?), `/auth/password/reset` (`email`, `token`, `new_password`). The old `/auth/signup/phone/*` endpoints were removed.

### Choosing the database

Users, password hashes, OTP records, pending sign-ups, throttling counters and sessions are all persisted through the `AuthStore` interface in `auth_store.py`. The auth routes and the frontend never see the database, so switching is configuration plus one class, not a rewrite.

| Variable | Meaning |
| --- | --- |
| `VELTRIX_AUTH_DATABASE_URL` | Auth-specific database URL (highest priority) |
| `DATABASE_URL` | Shared application database URL |
| `VELTRIX_AUTH_DB` | Legacy: path of a SQLite file |
| _(none)_ | SQLite file `backend/data/auth.db` |

Built in: `sqlite:///data/auth.db` (relative), `sqlite:////var/lib/veltrix/auth.db` (absolute), `sqlite:///:memory:` and `memory://` (volatile, for tests). Any other scheme (`postgresql://`, `mongodb://`, ...) needs a store registered for it; until then the API logs a clear error and answers 503 on `/auth/*` rather than quietly using another database. To add one:

```python
# my_postgres_store.py  (implement every abstract method of AuthStore; create_user must raise DuplicateEmailError on a duplicate e-mail)
from auth_store import AuthStore, register_store
class PostgresAuthStore(AuthStore): ...
register_store("postgresql", lambda url: PostgresAuthStore(url))   # import this module before the first /auth request
```

The store keeps its legacy phone-verification methods and `phone` column so existing `auth.db` files keep working; sign-up no longer uses them.

The contract tests in `test_auth_store.py` (`StoreContractMixin`) and the whole `test_auth_service.py` suite run against both built-in stores, so a new store can be checked by adding it to `STORES`. Credentials in a URL are never logged.

### Email delivery (real SMTP) and local-development fallback

Settings are read from environment variables, or from `backend/.env` (copy `backend/.env.example`; the file is git-ignored). The auth service loads that file on its first request through a tiny built-in loader (no extra dependency, `backend/auth_env.py`) and **real environment variables always win** over the file. Point `VELTRIX_ENV_FILE` at another path if you keep it elsewhere.

| Purpose | Variables |
| --- | --- |
| Email (SMTP) | `VELTRIX_SMTP_HOST`, `VELTRIX_SMTP_PORT` (587), `VELTRIX_SMTP_USER`, `VELTRIX_SMTP_PASSWORD`, `VELTRIX_SMTP_FROM`, `VELTRIX_SMTP_SECURITY` (`starttls` / `ssl` / `none`; port 465 implies `ssl`) |
| Reset-link target | `VELTRIX_APP_URL` (public URL of the web app, default `http://localhost:5173`; set it to your real site in production) |
| Cookies | `VELTRIX_AUTH_COOKIE_SECURE=1` (HTTPS), `VELTRIX_AUTH_COOKIE_SAMESITE` (`lax` default) |
| Secrets | `VELTRIX_AUTH_SECRET` (OTP / link HMAC key; random and stored in the database if unset) |
| Environment | `VELTRIX_ENV=development` turns on the dev echo below; `VELTRIX_ENV=production` forces it off |
| Dev echo | `VELTRIX_AUTH_EXPOSE_OTP=1` is the explicit opt-in (ignored when `VELTRIX_ENV=production`) |

**Gmail (free):** turn on 2-Step Verification, create an *App Password* at https://myaccount.google.com/apppasswords, then set `VELTRIX_SMTP_HOST=smtp.gmail.com`, `VELTRIX_SMTP_USER=you@gmail.com`, `VELTRIX_SMTP_PASSWORD=<the 16-character app password>` (spaces are ignored). Gmail always sends from the authenticated account. **Transactional providers** (Brevo, Resend, SendGrid, Mailgun, Amazon SES, ...) all offer an SMTP relay on their free tier: use their host, SMTP username / key and a verified sender in `VELTRIX_SMTP_FROM`. Messages are sent as multipart (plain text + HTML); a delivery failure is logged on the server and the user sees "we couldn't send the email right now".

**Without SMTP settings** the API falls back safely to dev mode: the sign-up code and the reset link are printed to the API console (labelled DEV) and a warning is logged at startup so a production deployment cannot miss it. For the smoothest local testing start the API with `VELTRIX_ENV=development`: the responses then also carry the code / link, and the screens show a small dashed **DEV** box (a **Fill code** button under the code boxes, an **Open link** button on "Check your email" that goes straight to the New Password screen). The echo is deliberately narrow: it never happens once SMTP is configured, never for a forgot-password request on an unregistered email, and the helper is compiled out of production frontend builds (`import.meta.env.PROD`). Without the echo the box just tells you to look in the API console.

Tests: `cd backend && python -m unittest test_auth_service test_auth_store test_auth_delivery test_auth_api` (the last needs FastAPI), `cd frontend && npm test && npm run lint`, and the browser test of the whole flow against a mocked API: `VITE_API_URL=http://127.0.0.1:8001 npm run dev`, then `node tests/auth-flow.cjs http://127.0.0.1:5173` (needs Playwright; see the header of that file).
