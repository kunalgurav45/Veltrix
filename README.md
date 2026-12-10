VELTRIX

Live Demo : https://veltrix-navy-xi.vercel.app

A dark, Kite-style trading terminal I built to practise full-stack work with real market data. Search a stock, look at its price history on proper charts, and see a short-term forecast next to a few rule-based trend signals. You need an account to get in, so it also has a complete sign-up and login system.

Why I built this

I come from a data analytics background (Python, SQL, Power BI) and wanted a project where the data arrives live, gets cleaned, calculated on and shown in a real interface. A stock terminal needs an API, a database, authentication, charting maths and a proper front end, so it was a good fit. It started as a small "AI Stock Predictor" page and grew into VELTRIX.

## Features

- Search 122 NSE, BSE and US instruments, or type any Yahoo symbol
- Candlestick, line and area charts with volume, from 1 day to full history
- Indicators: SMA 20/50, EMA 20, RSI 14, MACD 12/26/9, Bollinger Bands
- Forecast up to 30 weekdays, labelled Bullish, Neutral or Bearish
- Rule-based trend signals and a watchlist saved in the browser
- Email-OTP sign-up, login, forgot password, and sessions that survive a refresh

## Quick start

You need **Python 3.11+** and **Node.js 20.19+ or 22.13+**.

**Backend** (from `backend/`)

```bash
python -m venv venv
# Windows (PowerShell):  .\venv\Scripts\Activate.ps1
# macOS / Linux:         source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

**Frontend** (from `frontend/`, second terminal)

```bash
npm install
npm run dev
```

Open <http://localhost:5173> and create an account. Restart `npm run dev` after any change to `vite.config.js`.

No SMTP set up? The OTP and reset link are printed in the backend console, so local testing still works. For real emails, copy `backend/.env.example` to `backend/.env` and add your SMTP details. Never commit that file.

## How the screen is laid out

| Panel | What is in it |
| --- | --- |
| **Top bar** | Logo, symbol search, timeframes, chart type, indicator switches, account menu |
| **Left: watchlist** | Last daily close and change for each stock. Click to load, × to remove |
| **Centre: chart** | Candles, line or area with volume and optional RSI and MACD panes |
| **Right: analytics** | Forecast, Bullish/Neutral/Bearish label, trend signals, 52-week high/low |

The label is simple: forecast change of +0.5% or more is Bullish, -0.5% or less is Bearish, anything in between is Neutral. There is no confidence score because the model does not produce one, and I did not want to invent a number that looks scientific.

## Accounts and sessions

| What you want | What happens |
| --- | --- |
| Open an account | Name, email, password, then a 6-digit code sent by email |
| Sign in | Email and password, on any number of devices |
| Forgot password | Email, then a reset link, then the New Password screen |

<details>
<summary><b>▶ Security details</b></summary>

<br>

- Passwords are hashed with scrypt and a random salt
- The session is a random token in an `HttpOnly` cookie (`veltrix_session`), and only its SHA-256 is stored on the server
- Sessions slide: every valid check pushes expiry 90 days ahead, so you stay signed in across refreshes. A session ends only on logout, password reset, or 90 days of no use
- OTP: valid 10 minutes, single use, 5 wrong tries, 30 second resend cooldown
- Reset link: valid 30 minutes, single use, sent in the URL fragment so it is never leaked through a Referer header
- Forgot-password answers the same way for unknown emails, so nobody can discover who has an account

</details>

<details>
<summary><b>▶ Why /auth goes through the Vite proxy</b></summary>

<br>

Browsers treat `localhost` and `127.0.0.1` as different sites. If the page runs on `localhost:5173` and the API is called on `127.0.0.1:8000`, the session cookie is not sent back on reload, and you land on the Welcome screen right after signing in. So the frontend calls `/auth/*` on its own origin and Vite forwards it to the backend (see `vite.config.js`). Market data calls still go straight to the API through CORS because they carry no cookie.

</details>

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Liveness check |
| GET | `/search?q=infosys` | Search the catalogue |
| GET | `/stock/{ticker}?period=1mo` | Daily OHLCV history |
| GET | `/intraday/{ticker}?range=1D` | Intraday bars (1D or 1W) |
| GET | `/predict/{ticker}?days=5` | Forecast for 1 to 30 weekdays |
| POST | `/auth/signup/start`, `/signup/verify`, `/login`, `/logout` | Sign-up and sign-in |
| GET | `/auth/session` | Is this browser signed in? |

Tickers use Yahoo symbols: `AAPL`, `RELIANCE.NS` for NSE, `TCS.BO` for BSE. Interactive docs are at <http://127.0.0.1:8000/docs>.

## Tests

```bash
# backend, from backend/ with the venv active
python -m unittest test_api test_auth_service test_auth_store test_auth_api

# frontend, from frontend/
npm test
npm run lint
```

Yahoo is mocked in the API tests, so none of this needs internet.

## File structure

<details>
<summary><b>▶ Backend</b></summary>

<br>

| File | Purpose |
| --- | --- |
| `main.py` | App entry point. Market endpoints and the forecast model |
| `auth_routes.py` | `/auth` routes: signup, login, session, logout, password reset |
| `auth_service.py` | Auth rules: hashing, OTP, lockout, sessions |
| `auth_store.py` | Database layer. SQLite stores users and sessions |
| `auth_emails.py` | Sends the OTP and reset-link emails |
| `auth_env.py` | Loads `.env` for SMTP settings |
| `cache.py` | Small cache to reduce repeat Yahoo requests |
| `chart_data.py` | Prepares intraday chart data and handles errors |
| `instruments.py` | Searches the 122-stock catalogue |
| `data/` | `instruments.json` (stock list) and `auth.db` (accounts) |

</details>

<details>
<summary><b>▶ Frontend</b></summary>

<br>

| File / Folder | Purpose |
| --- | --- |
| `vite.config.js` | Dev config. Proxies `/auth` so login survives a refresh |
| `src/App.jsx` | Main screen: splash, login gate and terminal |
| `src/auth/` | Login, signup, OTP, forgot-password screens and session handling |
| `src/components/` | Top bar, watchlist, chart, analytics panel, stock selector |
| `src/chart/` | Indicator maths, trend signals, timeframes, themes |
| `src/paper/`, `journal/`, `options/`, `grid/`, `scalper/` | Paper trading, trade journal, option chain, multi-chart grid, scalper tools |
| `tests/` | Unit tests and browser tests |

</details>

## Known limitations

- Prices come from Yahoo Finance, so they can be delayed. This is not a real-time feed
- Intraday charts (1D, 1W) are missing for some stocks and indices
- The forecast has no accuracy score and does not skip exchange holidays
- The cache is per process and is lost on restart

## Things I ran into

**Signed in, then logged out on refresh.** Login worked, but F5 sent me back to Welcome. The cause was `localhost` vs `127.0.0.1` and the cookie. The fix was the Vite proxy above, plus a few quiet retries on the first session check so a restarting backend does not look like a logout.

**Indicators looked wrong on short ranges.** Calculating RSI or SMA only on the visible window gave empty values. Computing on the full history and then slicing the visible part fixed it.

Author

Kunal Gurav, Mumbai. B.Tech in Computer Science, interested in data analytics and building things that solve business problems.

• LinkedIn: linkedin.com/in/kunalgurav45
• Email: kunalgurav111@gmail.com

If something breaks or you have an idea, open an issue or write to me.
