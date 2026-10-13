# AI Stock Predictor

A small stock-analytics app: search a ticker, view historical prices, and see an
experimental short-term forecast.

- **Backend:** FastAPI + yfinance + scikit-learn (`backend/`)
- **Frontend:** React 19 + Vite 8 + TradingView Lightweight Charts (`frontend/`)
- **Data source:** Yahoo Finance via `yfinance` (unofficial, no API key)
- **Phase 1:** process-local TTL cache, ticker format validation, and a bundled 122-instrument searchable catalogue.
- **Phase 2:** candlestick/line/area charts, volume, SMA/EMA/RSI/MACD/Bollinger indicators, 1D-MAX ranges, dark/light chart theme, searchable stock selector.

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
    ├── src/App.jsx              # page: search, cards, range/indicator controls, table, CSV
    ├── src/components/          # TradingChart.jsx (chart), StockSelector.jsx (search box)
    ├── src/chart/               # indicators.js, chartData.js, themes.js (pure, unit-tested)
    ├── src/App.css              # component styles
    ├── src/index.css            # global base styles
    ├── tests/*.test.mjs         # indicator + chart-data unit tests (node --test)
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
- The chart theme toggle styles the chart card only; the rest of the page stays dark.
- Forecast skips weekends only (exchange holidays are not excluded) and has no
  accuracy metrics or confidence interval yet.
- A short-lived, process-local TTL cache reduces repeated Yahoo requests; cache entries are lost on restart and multiple workers do not share them.
- Yahoo Finance's terms restrict commercial or redistributed use.
