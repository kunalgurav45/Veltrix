/**
 * Pure logic for Scalper & Hotkeys mode (no React, no browser globals) so it can be unit tested.
 * It only COMPOSES the existing paper-trading primitives (placeBuy / squareOff) and never changes them.
 * The paper wallet is long-only: "sell" reduces an open long position, it never opens a short.
 */
import { PRODUCTS, placeBuy, squareOff } from "../paper/paperLogic.js";

export const MAX_QTY = 100000;
export const ARM_WINDOW_MS = 2000;

const inr = (value) => `₹${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value) => `${value >= 0 ? "+" : "-"}${inr(Math.abs(value))}`;
const fail = (message) => ({ ok: false, message, tone: "bad" });

/** Quantity text -> whole number in 1..MAX_QTY, or null when it is not usable. */
export function parseQty(raw) {
  const text = String(raw ?? "").trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= 1 && value <= MAX_QTY ? value : null;
}

/** True for inputs, textareas, selects and contenteditable regions (works on plain objects in tests). */
export function isEditableTarget(el) {
  if (!el || typeof el !== "object") return false;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === "function") {
    const host = el.closest('[contenteditable=""], [contenteditable="true"], [role="textbox"]');
    if (host) return true;
  }
  return false;
}

/**
 * Map a keydown event to a scalper action: "buy" (Shift+B), "sell" (Shift+S), "escape" (plain Escape) or null.
 * Ctrl/Alt/Meta, key auto-repeat and IME composition never match, so holding a key cannot spam orders.
 */
export function matchHotkey(event) {
  if (!event || event.ctrlKey || event.altKey || event.metaKey || event.repeat || event.isComposing) return null;
  const code = event.code || "";
  const key = typeof event.key === "string" ? event.key : "";
  if (event.shiftKey) {
    if (code === "KeyB" || (!code && key.toLowerCase() === "b")) return "buy";
    if (code === "KeyS" || (!code && key.toLowerCase() === "s")) return "sell";
    return null;
  }
  return key === "Escape" ? "escape" : null;
}

/**
 * Which on-screen layers should swallow a hotkey. Modal dialogs and the splash block everything; for Escape
 * the paper drawer, other dialogs and open menus keep their own Escape-to-close behaviour.
 */
export function overlayBlocks(doc, action) {
  if (!doc || typeof doc.querySelector !== "function") return false;
  if (doc.querySelector('[aria-modal="true"], .splash')) return true;
  if (action !== "escape") return false;
  return Boolean(doc.querySelector('[role="dialog"], [aria-haspopup][aria-expanded="true"]'));
}

/** Why an order cannot be placed for this context, or "" when it can. Mirrors the paper drawer's own checks. */
export function blockReason(ctx) {
  if (!ctx?.symbol) return "Select a stock first.";
  if (ctx.currency !== "INR") return ctx.currency ? `Paper wallet is in ₹; ${ctx.symbol} trades in ${ctx.currency}.` : "Waiting for the stock's currency...";
  if (!Number.isFinite(Number(ctx.price)) || Number(ctx.price) <= 0) return "Waiting for a price...";
  return "";
}

export const openPositionsFor = (state, symbol) => (state?.positions ?? []).filter((p) => p.symbol === symbol);

/** Instant market BUY of `qty` at the current price. */
export function scalperBuy(state, ctx, { qty, product = "MIS", now } = {}) {
  const reason = blockReason(ctx);
  if (reason) return fail(reason);
  if (!PRODUCTS.includes(product)) return fail("Choose MIS or CNC.");
  if (!Number.isInteger(qty) || qty < 1) return fail("Enter a valid quantity (whole number, 1 or more).");
  const price = Number(ctx.price);
  const result = placeBuy(state, { symbol: ctx.symbol, product, qty, price, now });
  if (result.error) return fail(result.error);
  return { ok: true, state: result.state, kind: "buy", tone: "up", message: `BUY ${qty} ${ctx.symbol} (${product}) @ ${inr(price)}` };
}

/** Instant market SELL of `qty` (capped at what is held) from the chosen product's long position. */
export function scalperSell(state, ctx, { qty, product = "MIS", now } = {}) {
  const reason = blockReason(ctx);
  if (reason) return fail(reason);
  if (!PRODUCTS.includes(product)) return fail("Choose MIS or CNC.");
  if (!Number.isInteger(qty) || qty < 1) return fail("Enter a valid quantity (whole number, 1 or more).");
  const held = (state.positions ?? []).find((p) => p.symbol === ctx.symbol && p.product === product);
  if (!held) {
    const other = openPositionsFor(state, ctx.symbol)[0];
    return fail(other
      ? `No ${product} position in ${ctx.symbol} (you hold ${other.product}). Paper wallet is long-only.`
      : `No open position in ${ctx.symbol} to sell. Paper wallet is long-only.`);
  }
  const exitQty = Math.min(qty, held.qty);
  const result = squareOff(state, { symbol: ctx.symbol, product, price: Number(ctx.price), qty: exitQty, now });
  if (result.error) return fail(result.error);
  const capped = exitQty < qty ? ` (all you held)` : "";
  return {
    ok: true, state: result.state, kind: "sell", tone: result.pnl >= 0 ? "up" : "down", pnl: result.pnl,
    message: `SELL ${exitQty} ${ctx.symbol} (${product}) @ ${inr(ctx.price)}${capped} · ${signed(result.pnl)}`,
  };
}

/**
 * Close every open position (MIS and CNC) in the active symbol at the current price, applied as ONE state
 * change so no leg overwrites another. Pending Limit/GTT orders are left alone.
 */
export function scalperCloseAll(state, ctx, { now } = {}) {
  const legs = openPositionsFor(state, ctx?.symbol);
  if (!legs.length) return { ok: false, message: ctx?.symbol ? `No open positions in ${ctx.symbol}.` : "Select a stock first.", tone: "info" };
  const reason = blockReason(ctx);
  if (reason) return fail(reason);
  const base = now ?? Date.now();
  let next = state;
  let pnl = 0;
  let closed = 0;
  for (const leg of legs) {
    // +closed keeps each leg's trade id unique even though they all close in the same millisecond.
    const result = squareOff(next, { symbol: leg.symbol, product: leg.product, price: Number(ctx.price), now: base + closed });
    if (result.error) return fail(result.error);
    next = result.state;
    pnl += result.pnl;
    closed += 1;
  }
  return {
    ok: true, state: next, kind: "close", tone: pnl >= 0 ? "up" : "down", pnl, closed,
    message: `Closed ${closed} position${closed === 1 ? "" : "s"} in ${ctx.symbol} · ${signed(pnl)}`,
  };
}
