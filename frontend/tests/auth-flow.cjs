// Browser test of the post-splash auth flow against a MOCKED API (no backend, no e-mail needed):
//   Splash -> "Welcome to Veltrix" -> Open an account (email OTP) -> terminal -> sign out -> Sign in
//   -> Forgot password (e-mailed link) -> New Password -> Sign in with the new password.
//
// 1. cd frontend && VITE_API_URL=http://127.0.0.1:8001 npm run dev      (default URL http://127.0.0.1:5173)
// 2. node tests/auth-flow.cjs [base url] [path to an installed playwright package]
// Browser: PW_CHANNEL=chrome|msedge (default msedge), PW_CHANNEL=bundled, or PW_EXECUTABLE=/path/to/chrome.
const assert = require('node:assert/strict');
const BASE = process.argv[2] || 'http://127.0.0.1:5173';
const { chromium } = require(process.argv[3] || 'playwright');

const API = 'http://127.0.0.1:8001';
const OTP = '482913';
const TOKEN = 'Zk3p9Qw2Lm8Xv1Rt6Yb4Nc7Hd0Jf5Ga_sEu-iOA';

function mockApi() {
  const state = { users: new Map(), pending: new Map(), session: null, resetFor: null, calls: [], terminalCalls: [], phoneCalls: 0, forgotCalls: 0, loginCalls: 0, signupStarts: 0 };
  const cors = (route) => ({ 'access-control-allow-origin': route.request().headers().origin || '*', 'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' });
  const publicUser = (user) => ({ id: user.id, name: user.name, email: user.email });

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    const headers = cors(route);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const reply = (status, json) => route.fulfill({ status, json, headers });
    const body = request.postData() ? JSON.parse(request.postData()) : {};
    if (!url.pathname.startsWith('/auth/')) { state.terminalCalls.push({ path: url.pathname, signedIn: Boolean(state.session) }); return reply(404, { detail: 'not mocked' }); }
    state.calls.push(url.pathname);
    if (url.pathname.includes('/phone/')) { state.phoneCalls += 1; return reply(404, { detail: 'Not Found' }); }
    switch (url.pathname) {
      case '/auth/session': return reply(200, state.session ? { authenticated: true, user: publicUser(state.session) } : { authenticated: false, user: null });
      case '/auth/signup/start': {
        state.signupStarts += 1;
        const email = body.email.trim().toLowerCase();
        if (state.users.has(email)) return reply(409, { detail: 'An account with this email already exists. Sign in instead, or use Forgot password.', code: 'email_exists' });
        state.pending.set(email, { name: body.name, password: body.password });
        return reply(200, { sent: true, expires_in: 600, resend_in: 30, delivery: 'console', dev_otp: OTP, email });
      }
      case '/auth/signup/verify': {
        const pending = state.pending.get(body.email);
        if (!pending) return reply(400, { detail: 'Your sign-up session expired. Please start again.', code: 'no_pending_signup' });
        if (body.otp !== OTP) return reply(400, { detail: 'Incorrect code. 4 attempts left.', code: 'otp_wrong' });
        const user = { id: state.users.size + 1, name: pending.name, email: body.email, password: pending.password };
        state.users.set(body.email, user); state.pending.delete(body.email); state.session = user;
        return reply(200, { authenticated: true, user: publicUser(user) });
      }
      case '/auth/login': {
        state.loginCalls += 1;
        const user = state.users.get(String(body.email).trim().toLowerCase());
        if (!user || user.password !== body.password) return reply(401, { detail: 'Incorrect email or password.', code: 'bad_credentials' });
        state.session = user;
        return reply(200, { authenticated: true, user: publicUser(user) });
      }
      case '/auth/logout': state.session = null; return reply(200, { authenticated: false });
      case '/auth/password/forgot': {
        state.forgotCalls += 1;
        const email = body.email.trim().toLowerCase();
        const result = { sent: true, expires_in: 1800, resend_in: 30, delivery: 'console' };
        if (!state.users.has(email)) return reply(200, result);
        state.resetFor = email;
        return reply(200, { ...result, dev_reset_link: `${BASE}/#reset-password?token=${TOKEN}&email=${encodeURIComponent(email)}` });
      }
      case '/auth/password/reset/check':
        if (body.token !== TOKEN || body.email !== state.resetFor) return reply(400, { detail: 'This reset link is invalid or has expired. Request a new one.', code: 'reset_link_invalid' });
        return reply(200, { valid: true });
      case '/auth/password/reset': {
        if (body.token !== TOKEN || body.email !== state.resetFor) return reply(400, { detail: 'This reset link is invalid or has expired. Request a new one.', code: 'reset_link_invalid' });
        state.users.get(body.email).password = body.new_password; state.resetFor = null; state.session = null;
        return reply(200, { reset: true });
      }
      default: return reply(404, { detail: 'Not Found' });
    }
  }
  return { state, handle };
}

(async () => {
  const channel = process.env.PW_CHANNEL || 'msedge';
  const launch = process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE, headless: true, args: ['--no-sandbox'] }
    : channel === 'bundled' ? { headless: true } : { channel, headless: true };
  const browser = await chromium.launch(launch);
  let step = 'start';
  const log = (name) => { step = name; console.log(`  ✓ ${name}`); };
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
    const api = mockApi();
    await page.route(`${API}/**`, api.handle);
    const card = page.locator('.vxAuth__card');
    const terminal = page.locator('.topbar');

    // ---- 1. Splash first, the terminal never flashes, then the Welcome card.
    await page.goto(BASE);
    await page.locator('.splash').waitFor({ state: 'visible' });
    for (let i = 0; i < 6; i += 1) { assert.equal(await terminal.count(), 0, 'terminal must not exist during the splash'); await page.waitForTimeout(250); }
    await page.locator('.splash').waitFor({ state: 'detached', timeout: 8000 });
    await page.getByRole('heading', { name: 'Welcome to Veltrix' }).waitFor();
    assert.equal(await terminal.count(), 0, 'terminal must not exist after the splash for a signed-out visitor');
    await page.getByRole('button', { name: 'Open an account' }).waitFor();
    await page.getByRole('button', { name: 'Sign in to Veltrix' }).waitFor();
    assert.equal(await page.getByText(/step \d of/i).count(), 0, 'the Welcome card has no step tracker');
    log('Splash -> "Welcome to Veltrix" with Open an account / Sign in to Veltrix; no terminal');

    // ---- 2. Email-only sign-up with a 6-digit email OTP.
    await page.getByRole('button', { name: 'Open an account' }).click();
    await page.getByRole('heading', { name: 'Create your account' }).waitFor();
    assert.equal(await page.getByText(/mobile|phone|sms/i).count(), 0, 'no mobile / SMS step anywhere in sign-up');
    await page.getByLabel('Full name').fill('Kunal Gurav');
    await page.getByLabel('Email').fill('Kunal@Example.com');
    await page.getByLabel('Password', { exact: true }).fill('Veltrix2026');
    await page.getByRole('button', { name: 'Send email code' }).click();
    await page.getByRole('heading', { name: 'Verify your email' }).waitFor();
    assert.match(await card.innerText(), /ku•••@example\.com/);
    await page.locator('.vxAuth__otpBox').first().focus();
    await page.keyboard.type('000000');
    await page.getByRole('button', { name: /Verify/ }).click();
    await page.getByText(/Incorrect code/).waitFor();
    assert.equal(await terminal.count(), 0, 'a wrong code must not open the terminal');
    await page.getByTestId('dev-otp-hint').getByRole('button', { name: 'Fill code' }).click();
    await page.getByRole('button', { name: /Verify/ }).click();
    await terminal.first().waitFor({ timeout: 8000 });
    assert.equal(await card.count(), 0, 'the auth card is gone once signed in');
    assert.equal(api.state.phoneCalls, 0, 'no mobile OTP request was ever made');
    assert.ok(api.state.users.has('kunal@example.com'), 'account stored under the lower-cased email');
    log('Open an account -> details -> 6-digit email OTP -> account created and terminal opens');
    assert.equal(api.state.terminalCalls.filter((call) => !call.signedIn).length, 0, 'no terminal/market request before sign-in');

    // ---- 3. Sign out, then one-account-per-email and email + password sign-in (no OTP).
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByRole('heading', { name: 'Welcome to Veltrix' }).waitFor();
    assert.equal(await terminal.count(), 0);
    await page.getByRole('button', { name: 'Open an account' }).click();
    await page.getByLabel('Full name').fill('Someone Else');
    await page.getByLabel('Email').fill('kunal@example.com');
    await page.getByLabel('Password', { exact: true }).fill('Another2026');
    await page.getByRole('button', { name: 'Send email code' }).click();
    await page.getByText(/already exists/).first().waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Verify your email' }).count(), 0, 'a duplicate email never reaches the OTP step');
    await page.getByRole('button', { name: 'Sign in to that account' }).click();
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Email').inputValue(), 'kunal@example.com');
    await page.getByLabel('Password', { exact: true }).fill('wrong-pass1');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Incorrect email or password.').waitFor();
    await page.getByLabel('Password', { exact: true }).fill('Veltrix2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await terminal.first().waitFor({ timeout: 8000 });
    assert.equal(api.state.signupStarts, 2);
    log('duplicate email rejected right away; Email + Password sign-in works without an OTP');

    // ---- 4. Forgot password: link -> New Password -> sign in with the new password.
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in to Veltrix' }).click();
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.getByRole('heading', { name: 'Forgot password?' }).waitFor();
    await page.getByLabel('Email').fill('kunal@example.com');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await page.getByRole('heading', { name: 'Check your email' }).waitFor();
    assert.match(await card.innerText(), /link to reset your password/);
    await page.getByTestId('dev-link-hint').getByRole('button', { name: 'Open link' }).click();
    await page.getByRole('heading', { name: 'Choose a new password' }).waitFor();
    await page.getByLabel('New password', { exact: true }).fill('BrandNew2027');
    await page.getByLabel('Confirm new password').fill('Different2027');
    await page.getByRole('button', { name: 'Update password' }).click();
    await page.getByText("Passwords don't match.").waitFor();
    await page.getByLabel('Confirm new password').fill('BrandNew2027');
    await page.getByRole('button', { name: 'Update password' }).click();
    await page.getByText('Password updated. Sign in with your new password.').waitFor();
    await page.getByLabel('Password', { exact: true }).fill('Veltrix2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Incorrect email or password.').waitFor(); // the old password no longer works
    await page.getByLabel('Password', { exact: true }).fill('BrandNew2027');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await terminal.first().waitFor({ timeout: 8000 });
    log('Forgot password -> check your email -> reset link -> New Password -> sign in with the new password');

    // ---- 5. Opening the e-mailed link directly (fresh tab): splash -> New Password, token removed from the URL.
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByRole('heading', { name: 'Welcome to Veltrix' }).waitFor();
    api.state.resetFor = 'kunal@example.com';
    const fresh = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    fresh.on('pageerror', (error) => errors.push(error.message));
    await fresh.route(`${API}/**`, api.handle);
    await fresh.goto(`${BASE}/#reset-password?token=${TOKEN}&email=kunal%40example.com`);
    await fresh.locator('.splash').waitFor({ state: 'visible' });
    assert.equal(await fresh.locator('.topbar').count(), 0);
    await fresh.locator('.splash').waitFor({ state: 'detached', timeout: 8000 });
    await fresh.getByRole('heading', { name: 'Choose a new password' }).waitFor();
    assert.equal(new URL(fresh.url()).hash, '', 'the token is removed from the address bar once read');
    assert.equal(await fresh.getByRole('heading', { name: 'Welcome to Veltrix' }).count(), 0);
    await fresh.getByLabel('New password', { exact: true }).fill('Third2028pw');
    await fresh.getByLabel('Confirm new password').fill('Third2028pw');
    await fresh.getByRole('button', { name: 'Update password' }).click();
    await fresh.getByText('Password updated. Sign in with your new password.').waitFor();
    assert.equal(api.state.users.get('kunal@example.com').password, 'Third2028pw');
    // The same link is single use: opening it again explains that instead of showing a form.
    await fresh.goto('about:blank');
    await fresh.goto(`${BASE}/#reset-password?token=${TOKEN}&email=kunal%40example.com`);
    await fresh.getByRole('heading', { name: "This link can't be used" }).waitFor({ timeout: 8000 });
    await fresh.getByRole('button', { name: 'Request a new link' }).click();
    await fresh.getByRole('heading', { name: 'Forgot password?' }).waitFor();
    // A damaged link is explained too.
    await fresh.goto('about:blank');
    await fresh.goto(`${BASE}/#reset-password?token=short&email=nope`);
    await fresh.getByRole('heading', { name: "This link can't be used" }).waitFor({ timeout: 8000 });
    log('Direct reset link: splash -> New Password, token stripped from URL, single use, bad links explained');

    // ---- 6. A signed-out visitor never makes a terminal request and the card never overflows a phone screen.
    assert.equal(api.state.terminalCalls.filter((call) => !call.signedIn).length, 0);
    await fresh.setViewportSize({ width: 360, height: 640 });
    await fresh.goto('about:blank');
    await fresh.goto(BASE);
    await fresh.getByRole('heading', { name: /Welcome to Veltrix|Checking your session/ }).first().waitFor({ timeout: 8000 });
    await fresh.getByRole('heading', { name: 'Welcome to Veltrix' }).waitFor();
    assert.equal(await fresh.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal overflow at 360px');
    log('no terminal request before sign-in; no horizontal overflow at 360px');

    assert.deepEqual(errors, [], `console/page errors: ${errors.join(' | ')}`);
    console.log('\nAuth flow browser test: PASS');
  } catch (error) {
    console.error(`\nAuth flow browser test: FAIL at "${step}"\n${error.stack || error}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
