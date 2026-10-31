import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PANES, GRID_TIMEFRAMES, defaultPanes, paneCandles, paneLabel, paneRequest, paneStats, parsePanes, sanitizeSymbol, updatePane,
} from "../src/grid/gridLogic.js";

test("default layout is Nifty, Bank Nifty, Reliance, TCS on daily bars", () => {
  assert.deepEqual(DEFAULT_PANES.map((pane) => pane.symbol), ["^NSEI", "^NSEBANK", "RELIANCE.NS", "TCS.NS"]);
  assert.ok(DEFAULT_PANES.every((pane) => pane.timeframe === "1D"));
  assert.equal(new Set(DEFAULT_PANES.map((pane) => pane.id)).size, 4);
  assert.deepEqual(GRID_TIMEFRAMES.map((item) => item.key), ["5m", "15m", "1h", "1D"]);
  assert.equal(paneLabel("^NSEI"), "NIFTY 50");
  assert.equal(paneLabel("^NSEBANK"), "BANK NIFTY");
  assert.equal(paneLabel("TCS.NS"), "TCS.NS");
});

test("defaultPanes returns fresh copies", () => {
  const panes = defaultPanes();
  panes[0].symbol = "X";
  assert.equal(DEFAULT_PANES[0].symbol, "^NSEI");
});

test("sanitizeSymbol accepts Yahoo-style tickers and rejects junk", () => {
  assert.equal(sanitizeSymbol(" tcs.ns "), "TCS.NS");
  assert.equal(sanitizeSymbol("^nsebank"), "^NSEBANK");
  assert.equal(sanitizeSymbol("BRK-B"), "BRK-B");
  for (const bad of ["", "   ", "a b", "A/B", "<script>", ".NS", "X".repeat(30), null, undefined, 42]) assert.equal(sanitizeSymbol(bad), null, String(bad));
});

test("updatePane changes only the targeted pane", () => {
  const panes = defaultPanes();
  const next = updatePane(panes, "pane-2", { timeframe: "15m" });
  assert.equal(next[1].timeframe, "15m");
  assert.equal(next[1].symbol, "^NSEBANK");
  for (const index of [0, 2, 3]) assert.equal(next[index], panes[index]); // same object: other panes untouched
  assert.equal(panes[1].timeframe, "1D"); // input not mutated
  assert.deepEqual(updatePane(panes, "missing", { symbol: "X" }), panes);
});

test("parsePanes validates saved layouts pane by pane", () => {
  assert.deepEqual(parsePanes(null), defaultPanes());
  assert.deepEqual(parsePanes("not json"), defaultPanes());
  assert.deepEqual(parsePanes("{}"), defaultPanes());
  const saved = JSON.stringify([
    { symbol: "infy.ns", timeframe: "5m" }, { symbol: "<bad>", timeframe: "2h" }, null, { symbol: "AAPL", timeframe: "1h" },
  ]);
  const panes = parsePanes(saved);
  assert.deepEqual(panes[0], { id: "pane-1", symbol: "INFY.NS", timeframe: "5m" });
  assert.deepEqual(panes[1], { id: "pane-2", symbol: "^NSEBANK", timeframe: "1D" });
  assert.deepEqual(panes[2], { id: "pane-3", symbol: "RELIANCE.NS", timeframe: "1D" });
  assert.deepEqual(panes[3], { id: "pane-4", symbol: "AAPL", timeframe: "1h" });
  assert.equal(panes.length, 4);
});

test("paneRequest uses only the existing endpoints and encodes symbols", () => {
  assert.deepEqual(paneRequest("TCS.NS", "1D"), { key: "TCS.NS|1D", intraday: false, path: "/stock/TCS.NS?period=6mo" });
  assert.equal(paneRequest("^NSEI", "1D").path, "/stock/%5ENSEI?period=6mo");
  assert.equal(paneRequest("^NSEI", "5m").path, "/intraday/%5ENSEI?range=1D&interval=5m");
  assert.equal(paneRequest("TCS.NS", "15m").path, "/intraday/TCS.NS?range=1W&interval=15m");
  assert.equal(paneRequest("TCS.NS", "1h").path, "/intraday/TCS.NS?range=1W&interval=1h");
  assert.notEqual(paneRequest("TCS.NS", "5m").key, paneRequest("TCS.NS", "15m").key);
});

test("paneCandles normalises daily history and trims intraday warm-up bars", () => {
  const daily = paneRequest("TCS.NS", "1D");
  const history = [
    { date: "2026-10-02", open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { date: "2026-10-01", open: 9, high: 11, low: 8, close: 10, volume: 90 },
    { date: "bad", open: 1, high: 1, low: 1, close: 1, volume: 1 },
  ];
  assert.deepEqual(paneCandles(daily, { history }).map((c) => c.time), ["2026-10-01", "2026-10-02"]);
  const intraday = paneRequest("TCS.NS", "5m");
  const candles = [1000, 1300, 1600, 1900].map((time, i) => ({ time, open: 10 + i, high: 12 + i, low: 9, close: 11 + i, volume: 5 }));
  assert.deepEqual(paneCandles(intraday, { candles, view_start_index: 2 }).map((c) => c.time), [1600, 1900]);
  assert.deepEqual(paneCandles(intraday, null), []);
  assert.deepEqual(paneCandles(daily, { history: [] }), []);
});

test("paneStats: daily vs previous close, intraday vs first open", () => {
  const candles = [{ open: 100, close: 102 }, { open: 102, close: 110 }];
  const daily = paneStats(candles, false);
  assert.equal(daily.price, 110);
  assert.equal(daily.change, 8);
  assert.ok(Math.abs(daily.changePercent - (8 / 102) * 100) < 1e-9);
  const intraday = paneStats(candles, true);
  assert.equal(intraday.change, 10);
  assert.equal(paneStats([{ open: 5, close: 6 }], false).change, null);
  assert.equal(paneStats([], false), null);
});
