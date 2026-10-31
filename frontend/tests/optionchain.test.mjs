import test from "node:test";
import assert from "node:assert/strict";
import { STORAGE_KEY, initialState, placeBuy, squareOff, summarize } from "../src/paper/paperLogic.js";
import {
  OPTION_STORAGE_KEY, blackScholes, compactCount, buildSimulatedChain, chainFromApi, contractLabel, contractSymbol, loadOptionLedger, maxPain,
  nextExpiries, normCdf, parseContract, priceContract, sentimentFor, simulateOption, strikeStep, summarizeChain, atmStrike,
  unitHash, windowRows, yearsToExpiry,
} from "../src/options/optionsLogic.js";

const NOW = new Date("2026-10-31T10:00:00"); // a Saturday
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("normal CDF anchors", () => {
  near(normCdf(0), 0.5, 1e-7);
  near(normCdf(1.96), 0.975, 1e-3);
  near(normCdf(-1.96), 0.025, 1e-3);
});

test("Black-Scholes: put-call parity, known value, intrinsic fallback", () => {
  const args = { spot: 100, strike: 105, years: 0.5, vol: 0.25, rate: 0.07 };
  const call = blackScholes({ ...args, type: "CE" });
  const put = blackScholes({ ...args, type: "PE" });
  near(call - put, args.spot - args.strike * Math.exp(-args.rate * args.years), 1e-6);
  near(blackScholes({ spot: 100, strike: 100, years: 1, vol: 0.2, rate: 0.05, type: "CE" }), 10.4506, 1e-3);
  assert.equal(blackScholes({ spot: 120, strike: 100, years: 0, vol: 0.2, type: "CE" }), 20);
  assert.equal(blackScholes({ spot: 80, strike: 100, years: 0.1, vol: 0, type: "PE" }), 20);
  assert.equal(blackScholes({ spot: NaN, strike: 100, years: 1, vol: 0.2, type: "CE" }), 0);
});

test("strike step and ATM strike", () => {
  assert.equal(strikeStep(25012), 100);
  assert.equal(strikeStep(190), 1);
  assert.equal(strikeStep(1400), 5);
  assert.equal(strikeStep(0), 1);
  assert.equal(strikeStep(NaN), 1);
  assert.equal(atmStrike(25012, 100), 25000);
  assert.equal(atmStrike(190.4, 0.5), 190.5);
});

test("model expiries are upcoming Thursdays; today counts only before the 15:30 close", () => {
  assert.deepEqual(nextExpiries(NOW, 3), ["2026-11-05", "2026-11-12", "2026-11-19"]);
  assert.equal(nextExpiries(new Date("2026-11-05T10:00:00"), 1)[0], "2026-11-05");
  assert.equal(nextExpiries(new Date("2026-11-05T16:00:00"), 1)[0], "2026-11-12");
  for (const date of nextExpiries(NOW, 4)) assert.equal(new Date(`${date}T12:00:00`).getDay(), 4);
  assert.deepEqual(nextExpiries(NOW, 0), []);
});

test("time to expiry is positive and never below one hour", () => {
  assert.ok(yearsToExpiry("2026-11-05", NOW) > 4 / 365);
  assert.ok(yearsToExpiry("2020-01-01", NOW) > 0);
  assert.ok(Number.isFinite(yearsToExpiry("garbage", NOW)));
});

test("contract symbols round-trip, including dotted and caret underlyings", () => {
  for (const [underlying, strike] of [["RELIANCE.NS", 1400], ["^NSEI", 25000], ["AAPL", 187.5]]) {
    const symbol = contractSymbol(underlying, "2026-11-05", strike, "CE");
    assert.deepEqual(parseContract(symbol), { underlying, expiry: "2026-11-05", strike, type: "CE" });
  }
  assert.equal(parseContract("TCS.NS"), null);
  assert.equal(parseContract(null), null);
  assert.equal(contractLabel("RELIANCE.NS 2026-11-05 1400PE"), "RELIANCE 05 Nov 1400 PE");
  assert.equal(contractLabel("not a contract"), "not a contract");
});

test("unitHash is deterministic and within [0, 1)", () => {
  assert.equal(unitHash("abc"), unitHash("abc"));
  assert.notEqual(unitHash("abc"), unitHash("abd"));
  for (const text of ["", "x", "RELIANCE.NS|2026-11-05|1400|CE|oi"]) { const v = unitHash(text); assert.ok(v >= 0 && v < 1); }
});

function sim(spot = 25012.4, symbol = "^NSEI") {
  return buildSimulatedChain({ symbol, spot, expiry: "2026-11-05", expiries: nextExpiries(NOW, 4), now: NOW });
}

test("simulated chain: 41 sorted strikes around ATM, finite positive premiums, labelled simulated", () => {
  const chain = sim();
  assert.equal(chain.source, "simulated");
  assert.equal(chain.rows.length, 41);
  assert.equal(chain.rows[20].strike, 25000);
  for (let i = 1; i < chain.rows.length; i += 1) assert.ok(chain.rows[i].strike > chain.rows[i - 1].strike);
  for (const row of chain.rows) {
    for (const side of ["ce", "pe"]) {
      const leg = row[side];
      assert.ok(leg.last >= 0.05 && Number.isFinite(leg.last));
      assert.ok(leg.iv >= 5 && Number.isFinite(leg.iv));
      assert.ok(Number.isInteger(leg.oi) && leg.oi >= 0);
      assert.ok(Number.isInteger(leg.volume) && leg.volume >= 0);
      assert.ok(Number.isInteger(leg.oi_change));
      assert.equal(leg.simulated, true);
    }
  }
});

test("simulated chain is deterministic and calls fall / puts rise with strike", () => {
  assert.deepEqual(sim(), sim());
  const rows = sim().rows;
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i].ce.last <= rows[i - 1].ce.last + 0.2, `call ${i}`);
    assert.ok(rows[i].pe.last >= rows[i - 1].pe.last - 0.2, `put ${i}`);
  }
});

test("simulated chain works for small prices and USD-sized spots, and skips non-positive strikes", () => {
  const cheap = sim(12.3, "PENNY.NS");
  assert.ok(cheap.rows.every((row) => row.strike > 0));
  assert.ok(cheap.rows.length > 0);
  assert.equal(sim(190.2, "AAPL").rows[20].strike, 190);
});

test("simulateOption agrees with the chain rows (so open positions price consistently)", () => {
  const chain = sim();
  const row = chain.rows[25];
  const direct = simulateOption({ symbol: "^NSEI", expiry: "2026-11-05", strike: row.strike, type: "PE", spot: chain.spot, now: NOW });
  assert.equal(direct.last, row.pe.last);
  assert.equal(direct.iv, row.pe.iv);
});

test("summary over the simulated chain: PCR matches OI totals, support/resistance sit on real strikes", () => {
  const chain = sim();
  const stats = summarizeChain(chain);
  const ce = chain.rows.reduce((t, r) => t + r.ce.oi, 0);
  const pe = chain.rows.reduce((t, r) => t + r.pe.oi, 0);
  near(stats.pcr, pe / ce, 1e-9);
  assert.equal(stats.callOi, ce);
  assert.equal(stats.putOi, pe);
  assert.ok(chain.rows.some((r) => r.strike === stats.maxPain));
  assert.ok(chain.rows.some((r) => r.strike === stats.resistance.strike));
  assert.ok(chain.rows.some((r) => r.strike === stats.support.strike));
  assert.equal(stats.atmStrike, 25000);
  assert.ok(stats.atmIv > 5 && stats.atmIv < 60);
  assert.equal(stats.sentiment.label, sentimentFor(stats.pcr).label);
});

test("sentiment bands and missing data", () => {
  assert.equal(sentimentFor(0.5).label, "Bearish");
  assert.equal(sentimentFor(0.8).label, "Mildly bearish");
  assert.equal(sentimentFor(1).label, "Neutral");
  assert.equal(sentimentFor(1.2).label, "Mildly bullish");
  assert.equal(sentimentFor(1.8).label, "Bullish");
  assert.equal(sentimentFor(0.7).label, "Mildly bearish");
  assert.equal(sentimentFor(1.3).label, "Bullish");
  assert.equal(sentimentFor(null).label, "No data");
  assert.equal(sentimentFor(NaN).label, "No data");
});

test("max pain on a hand-built chain", () => {
  const rows = [
    { strike: 100, ce: { oi: 10 }, pe: { oi: 50 } },
    { strike: 110, ce: { oi: 40 }, pe: { oi: 40 } },
    { strike: 120, ce: { oi: 50 }, pe: { oi: 10 } },
  ];
  assert.equal(maxPain(rows), 110);
  assert.equal(maxPain([]), null);
  assert.equal(maxPain([{ strike: 100, ce: { last: 1 }, pe: { last: 1 } }]), null);
});

test("empty / partial chains give null metrics, never NaN", () => {
  const stats = summarizeChain({ rows: [{ strike: 100, ce: { last: 5 }, pe: null }], spot: 100 });
  assert.equal(stats.pcr, null);
  assert.equal(stats.maxPain, null);
  assert.equal(stats.resistance, null);
  assert.equal(stats.callOiChange, null);
  assert.equal(stats.sentiment.label, "No data");
  assert.equal(summarizeChain(null).pcr, null);
  assert.deepEqual(summarizeChain({ rows: [] }).atmStrike, null);
});

test("chainFromApi merges calls and puts by strike, keeps missing values null, rejects empty payloads", () => {
  const payload = {
    spot: 190, expiry: "2026-11-06", expiries: ["2026-11-06", "2026-11-13"],
    calls: [{ strike: 190, last: 4.1, iv: 25, volume: 10, oi: 100, oi_change: null, change: 0.2 }, { strike: 195, last: null, iv: null, volume: null, oi: 5, oi_change: null, change: null }],
    puts: [{ strike: 185, last: 2, iv: 27, volume: 3, oi: 80, oi_change: null, change: null }, { strike: 190, last: 3.9, iv: 26, volume: 9, oi: 90, oi_change: null, change: null }],
  };
  const chain = chainFromApi(payload, "AAPL", 191.2);
  assert.equal(chain.source, "live");
  assert.deepEqual(chain.rows.map((r) => r.strike), [185, 190, 195]);
  assert.equal(chain.rows[0].ce, null);
  assert.equal(chain.rows[2].pe, null);
  assert.equal(chain.rows[1].ce.last, 4.1);
  assert.equal(chain.rows[1].pe.last, 3.9);
  assert.equal(chain.rows[2].ce.last, null);
  assert.equal(chain.rows[1].ce.oi_change, null);
  assert.equal(chain.spot, 191.2);
  assert.equal(chainFromApi(payload, "AAPL", null).spot, 190);
  assert.equal(chainFromApi({ calls: [], puts: [] }, "X"), null);
  assert.equal(chainFromApi(null, "X"), null);
  assert.equal(chainFromApi({ calls: [{ strike: "bad" }], puts: [{ strike: -1 }] }, "X"), null);
  const stats = summarizeChain(chain);
  near(stats.pcr, 170 / 105, 1e-9);
  assert.equal(stats.callOiChange, null);
});

test("windowRows centres on the strike nearest the spot and clamps at the edges", () => {
  const rows = Array.from({ length: 41 }, (_, i) => ({ strike: 100 + i }));
  assert.deepEqual(windowRows(rows, 120.2, 2).map((r) => r.strike), [118, 119, 120, 121, 122]);
  assert.equal(windowRows(rows, 100, 5).length, 6);
  assert.equal(windowRows(rows, 140, 5).length, 6);
  assert.equal(windowRows(rows, null, 3).length, 7);
  assert.deepEqual(windowRows([], 100, 3), []);
});

test("priceContract: simulated prices any expiry of the active underlying; live prices the loaded expiry only", () => {
  const chain = sim();
  const row = chain.rows[22];
  assert.equal(priceContract(chain, contractSymbol("^NSEI", "2026-11-05", row.strike, "CE")), row.ce.last);
  assert.ok(priceContract(chain, contractSymbol("^NSEI", "2026-11-12", row.strike, "CE")) > 0);
  assert.equal(priceContract(chain, contractSymbol("TCS.NS", "2026-11-05", 4000, "CE")), null);
  assert.equal(priceContract(chain, "garbage"), null);
  assert.equal(priceContract(null, "x"), null);
  const live = chainFromApi({ spot: 190, expiry: "2026-11-06", expiries: [], calls: [{ strike: 190, last: 4.1 }], puts: [{ strike: 190, last: 0 }] }, "AAPL");
  assert.equal(priceContract(live, contractSymbol("AAPL", "2026-11-06", 190, "CE")), 4.1);
  assert.equal(priceContract(live, contractSymbol("AAPL", "2026-11-13", 190, "CE")), null);
  assert.equal(priceContract(live, contractSymbol("AAPL", "2026-11-06", 190, "PE")), null);
  assert.equal(priceContract(live, contractSymbol("AAPL", "2026-11-06", 200, "CE")), null);
});

test("option paper ledger: buy and square off with the shared pure rules, stored under its own key", () => {
  assert.notEqual(OPTION_STORAGE_KEY, STORAGE_KEY);
  const chain = sim();
  const row = chain.rows[20];
  const symbol = contractSymbol("^NSEI", "2026-11-05", row.strike, "CE");
  let state = initialState();
  const bought = placeBuy(state, { symbol, product: "MIS", qty: 100, price: row.ce.last, now: 1 });
  assert.ok(bought.state, bought.error);
  state = bought.state;
  near(state.cash, 100000 - 100 * row.ce.last, 0.01);
  assert.equal(state.positions[0].symbol, symbol);
  const summary = summarize(state, (s) => priceContract(chain, s));
  near(summary.unrealized, 0, 0.01);
  const closed = squareOff(state, { symbol, product: "MIS", price: row.ce.last + 5, now: 2 });
  near(closed.pnl, 500, 0.01);
  near(closed.state.realized, 500, 0.01);
  assert.equal(closed.state.positions.length, 0);
  const tooBig = placeBuy(initialState(), { symbol, product: "MIS", qty: 1000000, price: row.ce.last });
  assert.match(tooBig.error, /Insufficient/);
});

test("loadOptionLedger: fresh wallet when nothing / garbage / no storage; restores a saved ledger", () => {
  assert.equal(loadOptionLedger({ getItem: () => null }).cash, 100000);
  assert.equal(loadOptionLedger({ getItem: () => "{not json" }).cash, 100000);
  assert.equal(loadOptionLedger(null).cash, 100000);
  assert.equal(loadOptionLedger({ getItem: () => { throw new Error("blocked"); } }).cash, 100000);
  const saved = placeBuy(initialState(), { symbol: "^NSEI 2026-11-05 25000CE", product: "CNC", qty: 10, price: 100, now: 5 }).state;
  const restored = loadOptionLedger({ getItem: (key) => (key === OPTION_STORAGE_KEY ? JSON.stringify(saved) : null) });
  assert.equal(restored.positions.length, 1);
  assert.equal(restored.cash, 99000);
});

test("compactCount uses K / L (lakh) / Cr (crore), never T, and handles missing and negative values", () => {
  assert.equal(compactCount(null), "--");
  assert.equal(compactCount(NaN), "--");
  assert.equal(compactCount(0), "0");
  assert.equal(compactCount(999), "999");
  assert.equal(compactCount(41450), "41.45K");
  assert.equal(compactCount(467000), "4.67L");
  assert.equal(compactCount(24300000), "2.43Cr");
  assert.equal(compactCount(-44600), "-44.6K");
  assert.equal(compactCount(-120), "-120");
});
