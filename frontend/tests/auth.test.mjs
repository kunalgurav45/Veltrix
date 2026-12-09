import assert from "node:assert/strict";
import test from "node:test";
import { createAuthApi, AuthApiError, resolveAuthBase } from "../src/auth/authApi.js";
import * as authLogic from "../src/auth/authLogic.js";
import {
  SCREENS, authErrorMessage, devHelp, devLinkHelp, formatCountdown, initialsOf, maskEmail, normalizeEmail, parseResetHash,
  parseResetLink, passwordChecks, passwordStrength, sanitizeOtp, validateEmail, validateName, validateOtp, validatePassword,
} from "../src/auth/authLogic.js";

const TOKEN = "Zk3p9Qw2Lm8Xv1Rt6Yb4Nc7Hd0Jf5Ga_sEu-iOA"; // shaped like secrets.token_urlsafe(32)

test("email validation and normalisation (one account per email starts with a canonical form)", () => {
  assert.equal(normalizeEmail("  Kunal@Example.COM "), "kunal@example.com");
  assert.equal(validateEmail("kunal@example.com"), "");
  for (const bad of ["", "kunal", "kunal@", "a b@c.com", "a@b", "a@@b.com", "a..b@c.com"]) {
    assert.notEqual(validateEmail(bad), "", bad);
  }
});

test("name validation", () => {
  assert.equal(validateName("Kunal Gurav"), "");
  assert.notEqual(validateName(" "), "");
  assert.notEqual(validateName("K"), "");
  assert.notEqual(validateName("x".repeat(61)), "");
});

test("sign-up is e-mail only: the mobile helpers and screens are gone", () => {
  for (const removed of ["buildMobile", "normalizeDialCode", "maskMobile", "DEFAULT_DIAL_CODE"]) assert.equal(authLogic[removed], undefined, removed);
  assert.equal(SCREENS.PHONE, undefined);
  assert.deepEqual(Object.keys(SCREENS), ["WELCOME", "LOGIN", "DETAILS", "EMAIL_OTP", "FORGOT", "FORGOT_SENT", "RESET"]);
});

test("password rules and strength meter", () => {
  assert.equal(validatePassword("Veltrix2026"), "");
  assert.notEqual(validatePassword("short1"), "");
  assert.notEqual(validatePassword("onlyletters"), "");
  assert.notEqual(validatePassword("12345678"), "");
  assert.notEqual(validatePassword("a@b.com1", "a@b.com1"), "");
  assert.deepEqual(passwordChecks("abc1").map((c) => c.ok), [false, true, true]);
  assert.equal(passwordStrength(""), 0);
  assert.ok(passwordStrength("abc") <= 1);
  assert.ok(passwordStrength("Veltrix2026!x") > passwordStrength("veltrix1"));
});

test("otp helpers keep digits only and cap at six", () => {
  assert.equal(sanitizeOtp("12 34-56789"), "123456");
  assert.equal(validateOtp("123456"), "");
  assert.notEqual(validateOtp("123"), "");
  assert.notEqual(validateOtp(""), "");
});

test("formatting helpers", () => {
  assert.equal(formatCountdown(27), "0:27");
  assert.equal(formatCountdown(125), "2:05");
  assert.equal(formatCountdown(-4), "0:00");
  assert.equal(maskEmail("kunal@example.com"), "ku•••@example.com");
  assert.equal(initialsOf("Kunal Rajan Gurav"), "KG");
  assert.equal(initialsOf(""), "V");
});

test("authErrorMessage prefers the server's message and falls back by status", () => {
  assert.equal(authErrorMessage(new AuthApiError("Incorrect email or password.", { status: 401 })), "Incorrect email or password.");
  assert.equal(authErrorMessage(new AuthApiError("", { status: 429 })), "Too many attempts. Please wait a moment and try again.");
  assert.match(authErrorMessage(new AuthApiError("", { status: 500 })), /Something went wrong/);
  assert.match(authErrorMessage(new AuthApiError("Can't reach the Veltrix server.", { code: "network" })), /Can't reach/);
});

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const { status = 200, body = {} } = await handler(url, init);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { impl, calls };
}

test("api client sends credentials, JSON bodies and snake_case fields", async () => {
  const { impl, calls } = fakeFetch(() => ({ body: { authenticated: false } }));
  const api = createAuthApi({ base: "http://api.test/", fetchImpl: impl });
  await api.session();
  await api.startSignup({ name: "A B", email: "a@b.co", password: "pw" });
  await api.resetPassword("a@b.co", TOKEN, "NewPass123");
  await api.checkResetLink("a@b.co", TOKEN);
  await api.forgotPassword("a@b.co");
  assert.equal(calls[0].url, "http://api.test/auth/session");
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[1].url, "http://api.test/auth/signup/start");
  assert.deepEqual(JSON.parse(calls[1].init.body), { name: "A B", email: "a@b.co", password: "pw" }); // no phone_token any more
  assert.equal(calls[2].url, "http://api.test/auth/password/reset");
  assert.deepEqual(JSON.parse(calls[2].init.body), { email: "a@b.co", token: TOKEN, new_password: "NewPass123" });
  assert.equal(calls[3].url, "http://api.test/auth/password/reset/check");
  assert.deepEqual(JSON.parse(calls[3].init.body), { email: "a@b.co", token: TOKEN });
  assert.equal(calls[4].url, "http://api.test/auth/password/forgot");
  assert.equal(api.sendPhoneOtp, undefined);
  assert.equal(api.verifyPhoneOtp, undefined);
  assert.equal(calls[1].init.headers["Content-Type"], "application/json");
});

test("api client surfaces the duplicate-email conflict with its code", async () => {
  const { impl } = fakeFetch(() => ({ status: 409, body: { detail: "An account with this email already exists.", code: "email_exists" } }));
  const api = createAuthApi({ base: "http://api.test", fetchImpl: impl });
  await assert.rejects(api.startSignup({ name: "N N", email: "a@b.co", password: "x" }), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, "email_exists");
    assert.match(error.message, /already exists/);
    return true;
  });
});

test("api client maps rate limits, validation errors and network failures", async () => {
  const limited = createAuthApi({ base: "x", fetchImpl: fakeFetch(() => ({ status: 429, body: { detail: "Please wait 12s.", code: "cooldown", retry_after: 12 } })).impl });
  await assert.rejects(limited.resendSignupOtp("a@b.co"), (error) => error.retryAfter === 12 && error.code === "cooldown");
  const invalid = createAuthApi({ base: "x", fetchImpl: fakeFetch(() => ({ status: 422, body: { detail: [{ msg: "field required" }] } })).impl });
  await assert.rejects(invalid.login("a@b.co", "p"), (error) => error.status === 422 && /check the details/.test(error.message));
  const offline = createAuthApi({ base: "x", fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  await assert.rejects(offline.session(), (error) => error.code === "network" && /Can't reach/.test(error.message));
});

test("dev OTP helper only appears when no provider delivered the code, and never invents a code", () => {
  assert.equal(devHelp(null), null);
  assert.equal(devHelp({ delivery: "live", dev_otp: "123456" }), null); // a real provider sent it: no helper, no code
  const echoed = devHelp({ delivery: "console", dev_otp: "483920" });
  assert.equal(echoed.code, "483920");
  assert.match(echoed.text, /no email provider/);
  const consoleOnly = devHelp({ delivery: "console" });
  assert.equal(consoleOnly.code, "");
  assert.match(consoleOnly.text, /terminal running the API/);
  assert.match(consoleOnly.text, /VELTRIX_ENV=development/);
  assert.equal(devHelp({ delivery: "console", dev_otp: "12ab56" }).code, ""); // malformed values are ignored
  assert.match(devHelp({ delivery: "console" }, { unregisteredNote: true }).text, /no account/);
});

test("reset link: the token is read from the URL fragment and validated strictly", () => {
  const hash = `#reset-password?token=${TOKEN}&email=Kunal%40Example.com`;
  assert.deepEqual(parseResetHash(hash), { email: "kunal@example.com", token: TOKEN });
  assert.deepEqual(parseResetHash(hash.slice(1)), { email: "kunal@example.com", token: TOKEN }); // leading # optional
  for (const other of ["", "#", "#welcome", "#reset", "#reset-passwords?token=x", null, undefined]) assert.equal(parseResetHash(other), null, String(other));
  // A reset link that is damaged is flagged, not ignored, so the person sees "this link can't be used".
  for (const bad of ["#reset-password", "#reset-password?token=short&email=a%40b.co", `#reset-password?token=${TOKEN}`,
    `#reset-password?token=${TOKEN}&email=not-an-email`, `#reset-password?token=${TOKEN}%20%3Cb%3E&email=a%40b.co`]) {
    assert.deepEqual(parseResetHash(bad), { email: "", token: "", invalid: true }, bad);
  }
});

test("reset link: full URLs from the dev helper parse the same way", () => {
  assert.deepEqual(parseResetLink(`http://localhost:5173/#reset-password?token=${TOKEN}&email=a%40b.co`), { email: "a@b.co", token: TOKEN });
  assert.equal(parseResetLink("http://localhost:5173/"), null);
  assert.equal(parseResetLink("not a url"), null);
  assert.equal(parseResetLink(undefined), null);
});

test("dev reset-link helper only shows a link the API echoed and that is a real reset link", () => {
  assert.equal(devLinkHelp(null), null);
  assert.equal(devLinkHelp({ delivery: "live", dev_reset_link: `http://x/#reset-password?token=${TOKEN}&email=a%40b.co` }), null);
  const link = `http://localhost:5173/#reset-password?token=${TOKEN}&email=a%40b.co`;
  const echoed = devLinkHelp({ delivery: "console", dev_reset_link: link });
  assert.equal(echoed.link, link);
  assert.match(echoed.text, /reset link/);
  const consoleOnly = devLinkHelp({ delivery: "console" });
  assert.equal(consoleOnly.link, "");
  assert.match(consoleOnly.text, /terminal running the API/);
  assert.equal(devLinkHelp({ delivery: "console", dev_reset_link: "http://localhost:5173/#other" }).link, ""); // not a reset link: ignored
  assert.equal(devLinkHelp({ delivery: "console", dev_reset_link: "javascript:alert(1)" }).link, "");
});

test("resolveAuthBase keeps /auth same-origin for a loopback API so the session cookie survives F5", () => {
  assert.equal(resolveAuthBase({}), "");
  assert.equal(resolveAuthBase({ apiUrl: "http://127.0.0.1:8000" }), "");
  assert.equal(resolveAuthBase({ apiUrl: "http://localhost:8000/" }), "");
  assert.equal(resolveAuthBase({ apiUrl: "http://[::1]:8000" }), "");
  // a real remote API, or an explicit auth host, is used as given (trailing slash trimmed)
  assert.equal(resolveAuthBase({ apiUrl: "https://api.veltrix.app/" }), "https://api.veltrix.app");
  assert.equal(resolveAuthBase({ authUrl: "https://auth.veltrix.app/", apiUrl: "http://127.0.0.1:8000" }), "https://auth.veltrix.app");
  assert.equal(resolveAuthBase({ apiUrl: "/api/" }), "/api");
  // same-origin base produces relative URLs the dev proxy forwards
  const calls = [];
  const api = createAuthApi({ base: "", fetchImpl: async (url) => { calls.push(url); return { ok: true, status: 200, json: async () => ({ authenticated: false }) }; } });
  return api.session().then(() => assert.equal(calls[0], "/auth/session"));
});
