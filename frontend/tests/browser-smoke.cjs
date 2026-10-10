// Run with node tests/browser-smoke.cjs [path to an installed playwright package].
const { chromium } = require(process.argv[2] || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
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
      const symbol = decodeURIComponent(url.pathname.split('/')[2]);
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
    await page.getByRole('button', { name: 'All history', exact: true }).click();
    assert.match(await page.locator('.rangeSummary').innerText(), /2025-01-01.*150 daily records/);
    await page.getByRole('button', { name: 'Custom dates', exact: true }).click();
    await page.getByLabel('History start date').fill('2025-01-10');
    await page.getByLabel('History end date').fill('2025-01-20');
    assert.match(await page.locator('.rangeSummary').innerText(), /11 daily records/);
    assert.equal(await page.locator('.recharts-line').count(), 1, 'Old date ranges should not connect to a current forecast');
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
    await page.getByRole('button', { name: 'All history', exact: true }).click();
    await page.locator('summary').click();
    await page.getByRole('button', { name: 'Last', exact: true }).click();
    assert.match(await page.locator('.pagination').innerText(), /Page 3 of 3/);
    await page.getByLabel('Stock market').selectOption('.BO');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForSelector('.rangeSummary');
    await page.getByText('Forecast: Not enough historical data', { exact: true }).waitFor();
    assert.ok(await page.locator('.recharts-line').count() > 0, 'History should survive a forecast error');
    await page.getByLabel('Stock market').selectOption('');
    await page.getByLabel('Stock ticker', { exact: true }).fill('AAPL');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.cards').textContent.includes('USD'));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Mobile page should not overflow');
    assert.deepEqual(errors, []);
    console.log('PASS: centered initial search, NSE/BSE selection, currency, forecast length, history ranges, table, CSV, error handling, mobile layout.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
