import assert from "node:assert/strict";
import test from "node:test";
import { baseTicker, isUsableLogo, logoDomain, logoUrl, monogram, normalizeSymbol } from "../src/logos/logoLogic.js";

test("known symbols get a logo url, unknown ones and indices do not", () => {
  for (const s of ["AAPL", "RELIANCE.NS", "TCS.BO", "INFY.NS", "HDFCBANK.NS"]) {
    assert.match(logoUrl(s), /^https:\/\/www\.google\.com\/s2\/favicons\?domain=[a-z0-9.%-]+&sz=64$/, s);
  }
  assert.equal(logoUrl("ZZZZ.NS"), null);
  assert.equal(logoUrl("^NSEI"), null);
  assert.equal(logoUrl(""), null);
  assert.equal(logoUrl(undefined), null);
  assert.equal(logoUrl("constructor"), null);
  assert.equal(logoUrl("__proto__"), null);
});

test("lookup is case and whitespace tolerant", () => {
  assert.equal(logoDomain(" aapl "), "apple.com");
  assert.equal(normalizeSymbol(null), "");
});

test("monogram falls back to a first letter or compact index mark", () => {
  assert.equal(monogram("RELIANCE.NS"), "R");
  assert.equal(monogram("tcs.bo"), "T");
  assert.equal(monogram("^NSEI"), "N50");
  assert.equal(monogram("^CNXIT"), "CNX");
  assert.equal(monogram("M&M.NS"), "M");
  assert.equal(monogram(""), "?");
  assert.equal(monogram(null), "?");
});

test("baseTicker strips exchange suffixes", () => {
  assert.equal(baseTicker("RELIANCE.NS"), "RELIANCE");
  assert.equal(baseTicker("TCS.BO"), "TCS");
  assert.equal(baseTicker("^NSEI"), "NSEI");
});

test("tiny placeholder icons are rejected", () => {
  assert.equal(isUsableLogo(16, 16), false);
  assert.equal(isUsableLogo(0, 0), false);
  assert.equal(isUsableLogo(64, 64), true);
});
