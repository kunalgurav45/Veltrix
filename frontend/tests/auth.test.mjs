import assert from "node:assert/strict";
import test from "node:test";
import { createAuthApi, AuthApiError } from "../src/auth/authApi.js";
import {
  authErrorMessage, buildMobile, devHelp, formatCountdown, initialsOf, maskEmail, maskMobile, normalizeDialCode,
  normalizeEmail, passwordChecks, passwordStrength, sanitizeOtp, validateEmail, validateName, validateOtp, validatePassword,
} from "../src/auth/authLogic.js";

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

test("mobile: +91 default is validated as a 10-digit Indian number and other codes as E.164", () => {
  assert.deepEqual(buildMobile("+91", "98765 43210"), { ok: true, e164: "+919876543210", error: "" });
  assert.equal(buildMobile("91", "9876543210").e164, "+919876543210");
  assert.equal(buildMobile("+91", "1234567890").ok, false); // must start 6-9
  assert.equal(buildMobile("+91", "98765").ok, false);
  assert.equal(buildMobile("+91", "98765abcde").ok, false);
  assert.equal(buildMobile("+44", "7911123456").e164, "+447911123456");
  assert.equal(buildMobile("", "9876543210").ok, false);
  assert.equal(buildMobile("+91", "").ok, false);
  assert.equal(normalizeDialCode(" + 9 1 "), "+91");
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
  assert.equal(maskMobile("+919876543210"), "+91 ••••••3210");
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
  await api.startSignup({ phoneToken: "tok", name: "A B", email: "a@b.co", password: "pw" });
  await api.resetPassword("a@b.co", "123456", "NewPass123");
  assert.equal(calls[0].url, "http://api.test/auth/session");
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[0].init.method, "GET");
  assert.deepEqual(JSON.parse(calls[1].init.body), { phone_token: "tok", name: "A B", email: "a@b.co", password: "pw" });
  assert.deepEqual(JSON.parse(calls[2].init.body), { email: "a@b.co", otp: "123456", new_password: "NewPass123" });
  assert.equal(calls[1].init.headers["Content-Type"], "application/json");
});

test("api client surfaces the duplicate-email conflict with its code", async () => {
  const { impl } = fakeFetch(() => ({ status: 409, body: { detail: "An account with this email already exists.", code: "email_exists" } }));
  const api = createAuthApi({ base: "http://api.test", fetchImpl: impl });
  await assert.rejects(api.startSignup({ phoneToken: "t", name: "N N", email: "a@b.co", password: "x" }), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, "email_exists");
    assert.match(error.message, /already exists/);
    return true;
  });
});

test("api client maps rate limits, validation errors and network failures", async () => {
  const limited = createAuthApi({ base: "x", fetchImpl: fakeFetch(() => ({ status: 429, body: { detail: "Please wait 12s.", code: "cooldown", retry_after: 12 } })).impl });
  await assert.rejects(limited.sendPhoneOtp("+919876543210"), (error) => error.retryAfter === 12 && error.code === "cooldown");
  const invalid = createAuthApi({ base: "x", fetchImpl: fakeFetch(() => ({ status: 422, body: { detail: [{ msg: "field required" }] } })).impl });
  await assert.rejects(invalid.login("a@b.co", "p"), (error) => error.status === 422 && /check the details/.test(error.message));
  const offline = createAuthApi({ base: "x", fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  await assert.rejects(offline.session(), (error) => error.code === "network" && /Can't reach/.test(error.message));
});

test("dev OTP helper only appears when no provider delivered the code, and never invents a code", () => {
  assert.equal(devHelp(null, "sms"), null);
  assert.equal(devHelp({ delivery: "live", dev_otp: "123456" }, "email"), null); // a real provider sent it: no helper, no code
  const echoed = devHelp({ delivery: "console", dev_otp: "483920" }, "sms");
  assert.equal(echoed.code, "483920");
  assert.match(echoed.text, /SMS/);
  const consoleOnly = devHelp({ delivery: "console" }, "email");
  assert.equal(consoleOnly.code, "");
  assert.match(consoleOnly.text, /terminal running the API/);
  assert.match(consoleOnly.text, /VELTRIX_ENV=development/);
  assert.equal(devHelp({ delivery: "console", dev_otp: "12ab56" }, "email").code, ""); // malformed values are ignored
  assert.match(devHelp({ delivery: "console" }, "email", { unregisteredNote: true }).text, /no account/);
});
