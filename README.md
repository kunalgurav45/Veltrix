# AI Stock Predictor

A small stock-analytics app: search a ticker, view historical prices, and see an
experimental short-term forecast.

- **Backend:** FastAPI + yfinance + scikit-learn (`backend/`)
- **Frontend:** React 19 + Vite 8 + Recharts (`frontend/`)
- **Data source:** Yahoo Finance via `yfinance` (unofficial, no API key)
- **Phase 1:** process-local TTL cache, ticker format validation, and a bundled 122-instrument searchable catalogue.

> **Disclaimer:** the forecast is experimental and educational. It is a simple
> linear regression on past prices and is not financial advice.

## Project layout

```
stock-prediction-app/
├── backend/
│   ├── main.py                  # FastAPI app: all endpoints + forecast model
│   ├── test_api.py              # unit tests (yfinance mocked, no network needed)
│   ├── requirements.txt         # pinned direct dependencies
│   └── requirements.lock.txt    # full pinned snapshot incl. transitive deps
└── frontend/
    ├── src/App.jsx              # entire UI (search, cards, chart, table, CSV)
    ├── src/App.css              # component styles
    ├── src/index.css            # global base styles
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
npm ci
npm run dev        # http://localhost:5173
```

The frontend calls `http://127.0.0.1:8000` by default. To point it elsewhere,
copy `.env.example` to `.env.local` and edit `VITE_API_URL`.

Other scripts: `npm run build`, `npm run preview`, `npm run lint`.

## API endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/` | Health check |
| GET | `/instruments?exchange=NSE` | Bundled instrument catalogue (optional exchange/type filters) |
| GET | `/search?q=infosys&limit=10` | Search supported catalogue instruments by symbol or company name |
| GET | `/stock/{ticker}?period=1mo\|3mo\|6mo\|1y\|5y\|max` | Daily OHLCV history (split/dividend adjusted) and currency |
| GET | `/realtime/{ticker}` | Latest 1-minute bar from Yahoo (delayed, polled every 30 s by the UI) |
| GET | `/predict/{ticker}?days=1..30` | Weekday forecast; the model is trained on each request |

Tickers use Yahoo symbols, e.g. `AAPL`, `RELIANCE.NS` (NSE), `TCS.BO` (BSE).
In the UI you can also pick NSE/BSE and type `RELIANCE`, and the suffix is added.

## Tests

Backend (from `backend/`, with the venv active):

```bash
python -m unittest test_api -v
```

Frontend browser smoke test (uses a mocked API on port 8001 and Microsoft Edge):

```bash
# terminal 1, from frontend/  (PowerShell shown; use VAR=value on macOS/Linux)
$env:VITE_API_URL="http://127.0.0.1:8001"; npm run dev -- --port 5174

# terminal 2, from frontend/
npm install --no-save playwright
node tests/browser-smoke.cjs
```

## Known limitations

- Prices are **not real-time**: Yahoo data is unofficial and typically delayed;
  the UI polls rather than streams.
- Forecast skips weekends only (exchange holidays are not excluded) and has no
  accuracy metrics or confidence interval yet.
- A short-lived, process-local TTL cache reduces repeated Yahoo requests; cache entries are lost on restart and multiple workers do not share them.
- Yahoo Finance's terms restrict commercial or redistributed use.
