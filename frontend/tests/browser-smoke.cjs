// Run with node tests/browser-smoke.cjs [path to an installed playwright package].
// Browser channel defaults to Microsoft Edge; set PW_CHANNEL=chrome, or PW_CHANNEL=bundled for Playwright's own Chromium.
const { chromium } = require(process.argv[2] || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const channel = process.env.PW_CHANNEL || 'msedge';
  // PW_CHANNEL=bundled uses the Chromium that `npx playwright install chromium` downloads.
  const browser = await chromium.launch(channel === 'bundled' ? { headless: true } : { channel, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    const requests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // The mocked 404/429/400 API responses make the browser log "Failed to load resource"; every other console error is a real failure.
    page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
    const history = Array.from({ length: 150 }, (_, index) => ({
      date: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10),
      open: 100 + index, high: 102 + index, low: 99 + index,
      close: 101 + index, volume: 1000 + index,
    }));
    await page.route('http://127.0.0.1:8001/**', async (route) => {
      const url = new URL(route.request().url());
      // The terminal now sits behind the Veltrix Auth Gate: pretend a verified session already exists.
      if (url.pathname === '/auth/session') {
        return route.fulfill({
          json: { authenticated: true, user: { id: 1, name: 'Smoke Tester', email: 'smoke@example.com' } },
          headers: { 'access-control-allow-origin': route.request().headers().origin || '*', 'access-control-allow-credentials': 'true' },
        });
      }
      requests.push(url);
      if (url.pathname === '/search') {
        const q = (url.searchParams.get('q') || '').toLowerCase();
        const catalogue = [
          { symbol: 'RELIANCE.NS', name: 'Reliance Industries', exchange: 'NSE' },
          { symbol: 'INFY.NS', name: 'Infosys', exchange: 'NSE' },
          { symbol: 'AAPL', name: 'Apple', exchange: 'US' },
        ];
        return route.fulfill({ json: { query: q, results: catalogue.filter((item) => !q || item.symbol.toLowerCase().startsWith(q) || item.name.toLowerCase().startsWith(q)) } });
      }
      const symbol = decodeURIComponent(url.pathname.split('/')[2]);
      if (url.pathname.startsWith('/intraday/')) {
        if (symbol === 'TCS.BO') return route.fulfill({ status: 429, json: { detail: 'The market data provider is rate limiting requests. Please wait a minute and try again.' } });
        const base = Date.UTC(2026, 9, 8, 9, 15) / 1000;
        const candles = Array.from({ length: 160 }, (_, index) => ({
          time: base + index * 300, open: 100 + index * 0.1, high: 101 + index * 0.1, low: 99 + index * 0.1,
          close: 100.5 + index * 0.1, volume: 500 + index,
        }));
        return route.fulfill({ json: { ticker: symbol, currency: 'INR', data_kind: 'intraday', range: url.searchParams.get('range'),
          interval: '5m', interval_label: '5 minutes', candles, view_start_index: 100, session_dates: ['2026-10-08'],
          notice: 'Intraday bars come from Yahoo Finance and may be delayed, incomplete or missing. This is not an exchange-grade real-time feed.' } });
      }
      if (symbol === 'INVALID') {
        return route.fulfill({ status: 404, json: { detail: 'Stock not found' } });
      }
      if (url.pathname.startsWith('/stock/')) {
        return route.fulfill({ json: { ticker: symbol, history, latest_price: 250,
          currency: /\.(NS|BO)$/.test(symbol) ? 'INR' : 'USD' } });
      }
      if (url.pathname.startsWith('/predict/')) {
        if (symbol.endsWith('.BO')) return route.fulfill({ status: 400, json: { detail: 'Not enough historical data' } });
        const days = Number(url.searchParams.get('days'));
        return route.fulfill({ json: { days, current_price: 250, predicted_change_percent: days,
          predictions: Array.from({ length: days }, (_, index) => ({
            date: new Date(Date.UTC(2025, 5, index + 1)).toISOString().slice(0, 10), predicted: 251 + index,
          })) } });
      }
      return route.fulfill({ json: { price: 251 } });
    });
    await page.goto(process.env.APP_URL || 'http://127.0.0.1:5174/');

    // --- Brand: splash screen, then the terminal with the VELTRIX top bar ---
    assert.match(await page.locator('.splash').innerText(), /VELTRIX/, 'Splash shows the VELTRIX name');
    assert.ok(await page.locator('.splash svg[aria-label]').count() > 0, 'Splash shows the logo');
    await page.waitForSelector('.splash', { state: 'detached', timeout: 8000 });
    assert.equal((await page.locator('.brandName').innerText()).trim(), 'VELTRIX');
    assert.equal(await page.title(), 'VELTRIX');

    // --- 3-panel layout ---
    const left = await page.locator('.watchlist').boundingBox();
    const middle = await page.locator('.center').boundingBox();
    const right = await page.locator('.analytics').boundingBox();
    assert.ok(left.x < middle.x && middle.x < right.x, 'Watchlist | chart | analytics columns, left to right');
    assert.equal(await page.locator('.symbolBar').count(), 0, 'No symbol selected yet');
    assert.match(await page.locator('.emptyState').innerText(), /welcome to veltrix/i);

    // --- Watchlist: default symbols with real (mocked) daily-close prices and change badges ---
    await page.waitForFunction(() => document.querySelectorAll('.wlRow').length === 6
      && ![...document.querySelectorAll('.wlRow .badge')].some((badge) => badge.textContent.includes('…')));
    for (const symbol of ['AAPL', 'RELIANCE.NS', 'TCS.BO']) {
      assert.ok(await page.locator('.wlRow', { hasText: symbol }).count() === 1, `${symbol} is in the default watchlist`);
    }
    assert.match(await page.locator('.wlRow', { hasText: 'AAPL' }).innerText(), /\$250\.00[\s\S]*\+0\.40%/);
    assert.match(await page.locator('.wlRow', { hasText: 'RELIANCE.NS' }).innerText(), /₹250\.00[\s\S]*\+0\.40%/);
    assert.ok(requests.every((url) => !(url.pathname.startsWith('/stock/') && url.searchParams.get('period') === 'max')) && !requests.some((url) => url.pathname.startsWith('/predict/')),
      'Initial screen only fetches watchlist prices, not full history or forecasts');
    await page.getByLabel('Filter watchlist').fill('TCS');
    assert.equal(await page.locator('.wlRow').count(), 1);
    await page.getByLabel('Filter watchlist').fill('');

    // --- Clicking a watchlist row loads that stock into the chart ---
    await page.getByRole('button', { name: /^MSFT/ }).click();
    await page.waitForSelector('.rangeSummary');
    assert.equal((await page.locator('.symbolName').innerText()).trim(), 'MSFT');
    assert.ok(requests.some((url) => url.pathname === '/stock/MSFT' && url.searchParams.get('period') === 'max'));
    assert.match(await page.locator('.wlRow--active').innerText(), /MSFT/);

    // --- Existing search flow still works (market select + ticker + Search) ---
    await page.getByLabel('Stock market').selectOption('.NS');
    await page.getByLabel('Stock ticker', { exact: true }).fill('RELIANCE');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.symbolName')?.textContent === 'RELIANCE.NS');
    await page.waitForSelector('.rangeSummary');
    assert.ok(requests.some((url) => url.pathname === '/stock/RELIANCE.NS' && url.searchParams.get('period') === 'max'));
    assert.match(await page.locator('.symbolBar').innerText(), /INR/);
    assert.match(await page.locator('.symbolBar').innerText(), /Delayed data/, 'Data is labelled as delayed, not live');

    // --- AI prediction & analytics drawer ---
    await page.waitForFunction(() => document.querySelector('.analytics .forecastChange'));
    const drawer = await page.locator('.analytics').innerText();
    assert.match(drawer, /\+7%/);
    assert.match(drawer, /Bullish/);
    assert.match(drawer, /forecast target/i);
    assert.match(drawer, /signal agreement/i);
    assert.match(drawer, /not a probability/i, 'Agreement is not presented as a confidence score');
    assert.match(drawer, /trend signals/i);
    assert.match(drawer, /market analytics/i);
    const maxRequestCount = () => requests.filter((url) => url.pathname.startsWith('/stock/') && url.searchParams.get('period') === 'max').length;
    const historyRequestCount = maxRequestCount();
    await page.getByLabel('Forecast length (weekdays)').fill('14');
    await page.getByRole('button', { name: 'Update forecast' }).click();
    await page.waitForFunction(() => document.querySelector('.analytics').textContent.includes('+14%'));
    assert.equal(maxRequestCount(), historyRequestCount, 'Changing the forecast length must not refetch history');

    // --- Ranges, custom dates, table, CSV ---
    await page.getByRole('button', { name: 'MAX', exact: true }).click();
    assert.match(await page.locator('.rangeSummary').innerText(), /2025-01-01.*150 daily records/);
    await page.getByLabel('More chart ranges').selectOption('CUSTOM');
    await page.getByLabel('History start date').fill('2025-01-10');
    await page.getByLabel('History end date').fill('2025-01-20');
    assert.match(await page.locator('.rangeSummary').innerText(), /11 daily records/);
    assert.match(await page.locator('.chartCard').innerText(), /choose a range that includes the latest available trading date/, 'Old date ranges should not show a current forecast');
    assert.ok(await page.locator('.tvChart canvas').count() > 0, 'Chart canvas should render for a custom range');
    await page.locator('.historyTable summary').click();
    assert.equal(await page.locator('.historyTable tbody tr').count(), 11);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download history CSV' }).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'RELIANCE.NS-2025-01-10-2025-01-20.csv');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString().split('\r\n').length, 12);
    await page.getByLabel('History start date').fill('2025-02-01');
    assert.match(await page.locator('.chartCard').getByRole('alert').innerText(), /start date must be on or before/);
    await page.getByRole('button', { name: 'MAX', exact: true }).click();
    await page.locator('.historyTable summary').click(); // the table remounts collapsed after an invalid range
    await page.getByRole('button', { name: 'Last', exact: true }).click();
    assert.match(await page.locator('.pagination').innerText(), /Page 3 of 3/);

    // --- Forecast error keeps the history chart ---
    await page.getByLabel('Stock market').selectOption('.BO');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForSelector('.rangeSummary');
    await page.getByText('Forecast: Not enough historical data', { exact: true }).waitFor();
    assert.ok(await page.locator('.tvChart canvas').count() > 0, 'History should survive a forecast error');

    // --- Chart type, indicators, panes, theme ---
    await page.getByRole('button', { name: '3M', exact: true }).click();
    await page.waitForSelector('.tvChart canvas');
    assert.match(await page.locator('.tvLegend').innerText(), /O .*H .*L .*C .*Vol/s, 'Legend shows OHLC and volume');
    await page.getByRole('button', { name: 'Line', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Line', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.getByRole('button', { name: 'Area', exact: true }).click();
    await page.getByRole('button', { name: 'Candles', exact: true }).click();
    await page.getByLabel('SMA 20').check();
    assert.match(await page.locator('.tvLegend').innerText(), /SMA 20/);
    const heightBefore = (await page.locator('.tvChartWrap').boundingBox()).height;
    await page.getByLabel('RSI 14').check();
    await page.getByLabel('MACD', { exact: true }).check();
    assert.ok((await page.locator('.tvChartWrap').boundingBox()).height > heightBefore + 200, 'RSI and MACD add separate panes');
    const stub = await page.evaluate(() => window.__chart || null);
    if (stub) {
      assert.ok(stub.maxPane >= 2, 'RSI and MACD are added to panes 1 and 2');
      assert.equal(stub.created - stub.removed, 1, 'Exactly one live chart: every rebuild removes the previous chart');
    }
    await page.getByRole('button', { name: 'Light chart' }).click();
    assert.equal(await page.locator('.chartCard').getAttribute('data-theme'), 'light');
    await page.getByRole('button', { name: 'Dark chart' }).click();

    // --- Intraday ranges and rate-limit error ---
    await page.getByRole('button', { name: '1D', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.rangeSummary')?.textContent.includes('bars of 5 minutes'));
    assert.ok(requests.some((url) => url.pathname === '/intraday/RELIANCE.BO' && url.searchParams.get('range') === '1D'));
    assert.equal(await page.getByRole('button', { name: 'Download history CSV' }).isDisabled(), true, 'CSV export is daily-only');
    await page.getByRole('button', { name: '1W', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.chartCard').textContent.includes('not an exchange-grade real-time feed'));
    await page.getByLabel('Stock ticker', { exact: true }).fill('TCS');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: '1D', exact: true }).click();
    await page.getByText(/rate limiting requests/).waitFor();
    await page.getByRole('button', { name: 'Retry' }).waitFor();

    // --- Searchable selector (free typing still works) ---
    await page.getByLabel('Stock market').selectOption('');
    await page.getByLabel('Stock ticker', { exact: true }).fill('infos');
    await page.getByRole('option', { name: /INFY\.NS/ }).click();
    await page.waitForFunction(() => document.querySelector('.symbolName')?.textContent === 'INFY.NS');
    assert.ok(requests.some((url) => url.pathname === '/stock/INFY.NS'));

    // --- Watchlist add / persist / remove ---
    await page.getByLabel('Stock ticker', { exact: true }).fill('NVDA');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.symbolName')?.textContent === 'NVDA');
    await page.getByRole('button', { name: '☆ Add to watchlist' }).click();
    await page.getByRole('button', { name: 'Remove NVDA from watchlist' }).waitFor();
    await page.reload();
    assert.equal(await page.locator('.splash').count(), 0, 'Splash is shown once per browser session');
    await page.getByRole('button', { name: 'Remove NVDA from watchlist' }).waitFor();
    await page.getByRole('button', { name: 'Remove NVDA from watchlist' }).click();
    assert.equal(await page.getByRole('button', { name: 'Remove NVDA from watchlist' }).count(), 0);

    // --- Forecast/stock errors from the API are shown, not hidden ---
    await page.getByLabel('Stock ticker', { exact: true }).fill('INVALID');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByText('Stock not found').first().waitFor();

    // --- Mobile layout ---
    await page.getByLabel('Stock ticker', { exact: true }).fill('AAPL');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.symbolBar')?.textContent.includes('USD'));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Mobile page should not overflow');
    assert.deepEqual(errors, []);
    console.log('PASS: VELTRIX splash/brand, 3-panel layout, watchlist prices + select/add/remove/persist, search flow, AI prediction drawer, ranges, custom dates, table, CSV, error handling, candlestick/line/area, indicators + panes, themes, intraday ranges, searchable selector, mobile layout.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
