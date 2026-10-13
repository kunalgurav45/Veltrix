// Run with node tests/browser-smoke.cjs [path to an installed playwright package].
// Browser channel defaults to Microsoft Edge; set PW_CHANNEL=chrome (or chromium) to use another.
const { chromium } = require(process.argv[2] || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    const requests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const history = Array.from({ length: 150 }, (_, index) => ({
      date: new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10),
      open: 100 + index, high: 102 + index, low: 99 + index,
      close: 101 + index, volume: 1000 + index,
    }));
    await page.route('http://127.0.0.1:8001/**', async (route) => {
      const url = new URL(route.request().url());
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
    assert.equal(await page.locator('.cards').count(), 0);
    assert.equal(requests.length, 0, 'Initial search screen should not fetch stock data');
    const box = await page.locator('.search').boundingBox();
    assert.ok(Math.abs(box.y + box.height / 2 - 500) < 15, 'Search should be vertically centered');
    await page.getByLabel('Stock market').selectOption('.NS');
    await page.getByLabel('Stock ticker', { exact: true }).fill('RELIANCE');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForSelector('.rangeSummary');
    assert.ok(requests.some((url) => url.pathname === '/stock/RELIANCE.NS' && url.searchParams.get('period') === 'max'));
    assert.match(await page.locator('.cards').innerText(), /INR/);
    const historyRequestCount = requests.filter((url) => url.pathname.startsWith('/stock/')).length;
    await page.getByLabel('Forecast length (weekdays)').fill('14');
    await page.getByRole('button', { name: 'Update forecast' }).click();
    await page.waitForFunction(() => document.querySelector('.cards').textContent.includes('+14%'));
    assert.equal(requests.filter((url) => url.pathname.startsWith('/stock/')).length, historyRequestCount);
    await page.getByRole('button', { name: 'MAX', exact: true }).click();
    assert.match(await page.locator('.rangeSummary').innerText(), /2025-01-01.*150 daily records/);
    await page.getByRole('button', { name: 'Custom dates', exact: true }).click();
    await page.getByLabel('History start date').fill('2025-01-10');
    await page.getByLabel('History end date').fill('2025-01-20');
    assert.match(await page.locator('.rangeSummary').innerText(), /11 daily records/);
    assert.match(await page.locator('.chartCard').innerText(), /choose a range that includes the latest available trading date/, 'Old date ranges should not show a current forecast');
    assert.ok(await page.locator('.tvChart canvas').count() > 0, 'Chart canvas should render for a custom range');
    await page.locator('summary').click();
    assert.equal(await page.locator('tbody tr').count(), 11);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download history CSV' }).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'RELIANCE.NS-2025-01-10-2025-01-20.csv');
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString().split('\r\n').length, 12);
    await page.getByLabel('History start date').fill('2025-02-01');
    assert.match(await page.getByRole('alert').innerText(), /start date must be on or before/);
    await page.getByRole('button', { name: 'MAX', exact: true }).click();
    await page.locator('summary').click();
    await page.getByRole('button', { name: 'Last', exact: true }).click();
    assert.match(await page.locator('.pagination').innerText(), /Page 3 of 3/);
    await page.getByLabel('Stock market').selectOption('.BO');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForSelector('.rangeSummary');
    await page.getByText('Forecast: Not enough historical data', { exact: true }).waitFor();
    assert.ok(await page.locator('.tvChart canvas').count() > 0, 'History should survive a forecast error');
    // Phase 2: legend, chart type, indicators, theme, intraday ranges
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
    await page.getByRole('button', { name: 'Light chart' }).click();
    assert.equal(await page.locator('.chartCard').getAttribute('data-theme'), 'light');
    await page.getByRole('button', { name: 'Dark chart' }).click();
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
    // Phase 2: searchable selector (keeps free typing working)
    await page.getByLabel('Stock market').selectOption('');
    await page.getByLabel('Stock ticker', { exact: true }).fill('infos');
    await page.getByRole('option', { name: /INFY\.NS/ }).click();
    await page.waitForFunction(() => document.querySelector('.cards').textContent.includes('INFY.NS'));
    assert.ok(requests.some((url) => url.pathname === '/stock/INFY.NS'));
    await page.getByLabel('Stock market').selectOption('');
    await page.getByLabel('Stock ticker', { exact: true }).fill('AAPL');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.cards').textContent.includes('USD'));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Mobile page should not overflow');
    assert.deepEqual(errors, []);
    console.log('PASS: centered initial search, NSE/BSE selection, currency, forecast length, history ranges, table, CSV, error handling, candlestick/line/area, indicators, themes, intraday ranges, searchable selector, mobile layout.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
