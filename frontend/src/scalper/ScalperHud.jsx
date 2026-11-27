import { useEffect, useRef, useState } from "react";
import { getPaperBridge } from "./scalperBridge.js";
import {
  ARM_WINDOW_MS, MAX_QTY, blockReason, isEditableTarget, matchHotkey, openPositionsFor, overlayBlocks, parseQty,
  scalperBuy, scalperCloseAll, scalperSell,
} from "./scalperLogic.js";
import "./scalper.css";

const QTY_KEY = "veltrixScalperQty";
const PRODUCT_KEY = "veltrixScalperProduct";
const FLASH_MS = 450;
const TOAST_MS = 2400;

function loadQty() {
  try { const qty = parseQty(localStorage.getItem(QTY_KEY)); return qty ? String(qty) : "1"; } catch { return "1"; }
}
function loadProduct() {
  try { return localStorage.getItem(PRODUCT_KEY) === "CNC" ? "CNC" : "MIS"; } catch { return "MIS"; }
}

/**
 * Compact hotkeys bar + keyboard handler. It is mounted only while Scalper mode is ON, so switching the mode
 * off removes the key listener entirely. Orders go through the Paper Trading drawer's own wallet (bridge).
 */
export default function ScalperHud({ ticker, price, currency, paused = false }) {
  const [qty, setQty] = useState(loadQty);
  const [product, setProduct] = useState(loadProduct);
  const [toast, setToast] = useState(null);
  const [armed, setArmed] = useState(false);
  const [flash, setFlash] = useState(null);
  const live = useRef({ qty, product, paused });
  const armedRef = useRef(false);

  useEffect(() => { live.current = { qty, product, paused }; });
  useEffect(() => { try { localStorage.setItem(QTY_KEY, qty); } catch { /* storage unavailable */ } }, [qty]);
  useEffect(() => { try { localStorage.setItem(PRODUCT_KEY, product); } catch { /* storage unavailable */ } }, [product]);

  useEffect(() => {
    const timers = { toast: 0, arm: 0, flash: 0 };
    let seq = 0;
    const say = (text, tone) => {
      seq += 1;
      setToast({ id: seq, text, tone });
      clearTimeout(timers.toast);
      timers.toast = setTimeout(() => setToast(null), TOAST_MS);
    };
    const flashHud = (kind) => {
      seq += 1;
      setFlash({ n: seq, kind });
      clearTimeout(timers.flash);
      timers.flash = setTimeout(() => setFlash(null), FLASH_MS);
    };
    const disarm = () => {
      clearTimeout(timers.arm);
      if (armedRef.current) { armedRef.current = false; setArmed(false); }
    };
    const finish = (result) => {
      flashHud(result.ok ? result.kind : "error");
      say(result.message, result.tone);
    };

    function order(side) {
      disarm();
      const bridge = getPaperBridge();
      if (!bridge) { say("Paper wallet is not ready yet.", "bad"); flashHud("error"); return; }
      const amount = parseQty(live.current.qty);
      if (amount === null) { say(`Enter a valid quantity (1 to ${MAX_QTY.toLocaleString("en-IN")}).`, "bad"); flashHud("error"); return; }
      const run = side === "buy" ? scalperBuy : scalperSell;
      finish(bridge.run((state, ctx) => run(state, ctx, { qty: amount, product: live.current.product })));
    }

    function escape() {
      const bridge = getPaperBridge();
      if (!bridge) { say("Paper wallet is not ready yet.", "bad"); return; }
      if (armedRef.current) {
        disarm();
        finish(bridge.run((state, ctx) => scalperCloseAll(state, ctx)));
        return;
      }
      const ctx = bridge.context();
      if (!ctx.symbol) { say("Select a stock first.", "info"); return; }
      if (!openPositionsFor(bridge.state(), ctx.symbol).length) { say(`No open positions in ${ctx.symbol}.`, "info"); return; }
      armedRef.current = true;
      setArmed(true);
      setToast(null);
      timers.arm = setTimeout(() => { armedRef.current = false; setArmed(false); }, ARM_WINDOW_MS);
    }

    const onKeyDown = (event) => {
      const action = matchHotkey(event);
      if (!action) return;
      // Typing in a field is never a hotkey; check both the event target and the focused element.
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      if (live.current.paused || overlayBlocks(document, action)) return;
      event.preventDefault();
      if (action === "escape") escape(); else order(action);
    };
    const onBlur = () => disarm();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
      clearTimeout(timers.toast); clearTimeout(timers.arm); clearTimeout(timers.flash);
    };
  }, []);

  const stepQty = (delta) => setQty(String(Math.min(MAX_QTY, Math.max(1, (parseQty(qty) ?? 1) + delta))));
  const ltp = Number(price);
  const reason = ticker ? blockReason({ symbol: ticker, price, currency }) : "Select a stock";
  const qtyValid = parseQty(qty) !== null;

  return (
    <div className="sc sc-dock">
      {armed ? (
        <div className="sc-toast sc-toast--warn" role="status">
          Press <kbd>Esc</kbd> again within 2s to close all {ticker} positions
          <span className="sc-countdown" style={{ animationDuration: `${ARM_WINDOW_MS}ms` }} />
        </div>
      ) : toast && (
        <div key={toast.id} className={`sc-toast sc-toast--${toast.tone}`} role="status">{toast.text}</div>
      )}
      <section className="sc-hud" aria-label="Scalper mode hotkeys">
        {flash && <span key={flash.n} className={`sc-flash sc-flash--${flash.kind}`} aria-hidden="true" />}
        <span className="sc-badge"><span className="sc-dot" aria-hidden="true" />SCALPER</span>
        <span className="sc-sym" title={reason || undefined}>
          <strong>{ticker || "--"}</strong>
          {Number.isFinite(ltp) && ltp > 0 && <span>{ltp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>}
        </span>
        <div className="sc-qtyBox" role="group" aria-label="Order quantity">
          <button type="button" className="sc-step" aria-label="Decrease quantity" onClick={() => stepQty(-1)}>−</button>
          <input className="sc-qty" inputMode="numeric" maxLength={6} value={qty} aria-label="Scalper quantity" aria-invalid={!qtyValid} title="Quantity per hotkey order"
            onChange={(event) => setQty(event.target.value.replace(/\D/g, ""))}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur(); }} />
          <button type="button" className="sc-step" aria-label="Increase quantity" onClick={() => stepQty(1)}>+</button>
        </div>
        <div className="sc-product" role="group" aria-label="Product type">
          {["MIS", "CNC"].map((key) => (
            <button type="button" key={key} aria-pressed={product === key} onClick={() => setProduct(key)}>{key}</button>
          ))}
        </div>
        {paused ? <span className="sc-note">Paused in 2×2 grid</span> : (
          <div className="sc-keys">
            <span className="sc-key sc-key--buy"><kbd>⇧B</kbd>Buy</span>
            <span className="sc-key sc-key--sell"><kbd>⇧S</kbd>Sell</span>
            <span className="sc-key sc-key--close" title="Closes every open position in the active symbol"><kbd>Esc</kbd>×2 Close all</span>
          </div>
        )}
        {!paused && reason && <span className="sc-note sc-note--warn" title={reason}>{reason}</span>}
      </section>
    </div>
  );
}
