import test from "node:test";
import assert from "node:assert/strict";
import { initialState, placeBuy } from "../src/paper/paperLogic.js";
import {
  blockReason, isEditableTarget, matchHotkey, overlayBlocks, parseQty, scalperBuy, scalperCloseAll, scalperSell,
} from "../src/scalper/scalperLogic.js";

const ctx = { symbol: "TCS.NS", price: 100, currency: "INR" };
const key = (o) => ({ ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false, code: "", key: "", ...o });
const withPosition = (product = "MIS", qty = 10, price = 100, symbol = "TCS.NS") => placeBuy(initialState(), { symbol, product, qty, price }).state;

test("parseQty accepts whole numbers 1..100000 only", () => {
  assert.equal(parseQty("5"), 5);
  assert.equal(parseQty(" 100000 "), 100000);
  for (const bad of ["", "0", "-1", "1.5", "abc", "100001", null, undefined]) assert.equal(parseQty(bad), null, String(bad));
});

test("Shift+B / Shift+S / Escape match; everything else does not", () => {
  assert.equal(matchHotkey(key({ shiftKey: true, code: "KeyB", key: "B" })), "buy");
  assert.equal(matchHotkey(key({ shiftKey: true, code: "KeyS", key: "S" })), "sell");
  assert.equal(matchHotkey(key({ key: "Escape", code: "Escape" })), "escape");
  assert.equal(matchHotkey(key({ code: "KeyB", key: "b" })), null, "B without Shift");
  assert.equal(matchHotkey(key({ shiftKey: true, key: "Escape" })), null, "Shift+Escape");
  assert.equal(matchHotkey(key({ shiftKey: true, code: "KeyQ", key: "Q" })), null);
});

test("Ctrl / Alt / Meta, auto-repeat and IME composition never match", () => {
  for (const mod of ["ctrlKey", "altKey", "metaKey", "repeat", "isComposing"]) {
    assert.equal(matchHotkey(key({ shiftKey: true, code: "KeyB", [mod]: true })), null, mod);
    assert.equal(matchHotkey(key({ key: "Escape", [mod]: true })), null, mod);
  }
});

test("editable targets are detected", () => {
  for (const tagName of ["INPUT", "textarea", "Select"]) assert.equal(isEditableTarget({ tagName }), true, tagName);
  assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isEditableTarget({ tagName: "SPAN", closest: () => ({}) }), true);
  assert.equal(isEditableTarget({ tagName: "BUTTON", closest: () => null }), false);
  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget({ tagName: "BODY" }), false);
});

test("overlays: modal/splash block all keys; drawers and menus block only Escape", () => {
  const doc = (hits) => ({ querySelector: (sel) => (hits.some((h) => sel.includes(h)) ? {} : null) });
  assert.equal(overlayBlocks(doc([]), "buy"), false);
  assert.equal(overlayBlocks(doc([]), "escape"), false);
  assert.equal(overlayBlocks(doc(['aria-modal']), "buy"), true);
  assert.equal(overlayBlocks(doc(['role="dialog"']), "escape"), true);
  assert.equal(overlayBlocks(doc(['role="dialog"']), "sell"), false);
  assert.equal(overlayBlocks(null, "buy"), false);
});

test("blockReason mirrors the paper drawer rules", () => {
  assert.equal(blockReason(ctx), "");
  assert.match(blockReason({ ...ctx, symbol: "" }), /Select a stock/);
  assert.match(blockReason({ ...ctx, currency: "USD" }), /trades in USD/);
  assert.match(blockReason({ ...ctx, currency: undefined }), /currency/);
  assert.match(blockReason({ ...ctx, price: null }), /price/);
  assert.match(blockReason({ ...ctx, price: 0 }), /price/);
});

test("scalperBuy opens a position at the current price and does not mutate the input", () => {
  const before = initialState();
  const result = scalperBuy(before, ctx, { qty: 5, product: "MIS" });
  assert.equal(result.ok, true);
  assert.equal(result.state.cash, 100000 - 500);
  assert.deepEqual(result.state.positions.map((p) => [p.symbol, p.product, p.qty, p.avg]), [["TCS.NS", "MIS", 5, 100]]);
  assert.equal(before.positions.length, 0);
});

test("scalperBuy rejects bad qty, non-INR, missing price and insufficient funds", () => {
  const s = initialState();
  assert.equal(scalperBuy(s, ctx, { qty: 0 }).ok, false);
  assert.equal(scalperBuy(s, ctx, { qty: 1.5 }).ok, false);
  assert.equal(scalperBuy(s, { ...ctx, currency: "USD" }, { qty: 1 }).ok, false);
  assert.equal(scalperBuy(s, { ...ctx, price: undefined }, { qty: 1 }).ok, false);
  assert.match(scalperBuy(s, ctx, { qty: 10001 }).message, /Insufficient/);
  assert.equal(scalperBuy(s, ctx, { qty: 1, product: "NRML" }).ok, false);
});

test("scalperSell reduces the long position and realises P&L", () => {
  const result = scalperSell(withPosition("MIS", 10, 100), { ...ctx, price: 110 }, { qty: 4, product: "MIS" });
  assert.equal(result.ok, true);
  assert.equal(result.pnl, 40);
  assert.equal(result.state.positions[0].qty, 6);
  assert.equal(result.state.realized, 40);
});

test("scalperSell caps at the held quantity and removes a fully sold position", () => {
  const result = scalperSell(withPosition("MIS", 3, 100), ctx, { qty: 50, product: "MIS" });
  assert.equal(result.ok, true);
  assert.equal(result.state.positions.length, 0);
  assert.match(result.message, /SELL 3 /);
  assert.match(result.message, /all you held/);
});

test("scalperSell never shorts: no position, or only the other product, is an error", () => {
  assert.match(scalperSell(initialState(), ctx, { qty: 1, product: "MIS" }).message, /No open position/);
  const other = scalperSell(withPosition("CNC", 5), ctx, { qty: 1, product: "MIS" });
  assert.equal(other.ok, false);
  assert.match(other.message, /you hold CNC/);
});

test("scalperCloseAll closes MIS and CNC legs of the active symbol in one state with unique trade ids", () => {
  let s = withPosition("MIS", 10, 100);
  s = placeBuy(s, { symbol: "TCS.NS", product: "CNC", qty: 5, price: 100 }).state;
  s = placeBuy(s, { symbol: "INFY.NS", product: "MIS", qty: 2, price: 50 }).state;
  const result = scalperCloseAll(s, { ...ctx, price: 102 });
  assert.equal(result.ok, true);
  assert.equal(result.closed, 2);
  assert.equal(result.pnl, 30);
  assert.deepEqual(result.state.positions.map((p) => p.symbol), ["INFY.NS"], "other symbols stay open");
  const sells = result.state.trades.filter((t) => t.side === "SELL");
  assert.equal(sells.length, 2);
  assert.equal(new Set(sells.map((t) => t.id)).size, 2, "each closed leg gets its own trade id");
});

test("scalperCloseAll with nothing open (or a missing price) changes nothing", () => {
  const none = scalperCloseAll(initialState(), ctx);
  assert.equal(none.ok, false);
  assert.equal(none.state, undefined);
  const noPrice = scalperCloseAll(withPosition(), { ...ctx, price: null });
  assert.equal(noPrice.ok, false);
  assert.equal(noPrice.state, undefined);
});

test("scalperCloseAll leaves pending orders untouched", () => {
  const s = { ...withPosition(), orders: [{ id: "o1", symbol: "TCS.NS", product: "MIS", type: "LIMIT", dir: "down", qty: 1, price: 90 }] };
  assert.equal(scalperCloseAll(s, ctx).state.orders.length, 1);
});
