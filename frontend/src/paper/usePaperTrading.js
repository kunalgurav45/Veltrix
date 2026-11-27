import { useCallback, useEffect, useMemo, useState } from "react";
import {
  STORAGE_KEY, cancelOrder, evaluateOrders, initialState, parseState, placeBuy, placePending, squareOff, summarize,
} from "./paperLogic.js";

const POLL_MS = 30000;

function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === null ? initialState() : parseState(stored);
  } catch { return initialState(); }
}

/**
 * Wallet + positions persisted in localStorage. Prices come from the app: the active stock uses the
 * price App already tracks; other open positions are refreshed from the EXISTING /realtime endpoint
 * every 30 s (read-only), falling back to the watchlist quote if that is unavailable.
 */
export default function usePaperTrading({ api, activeSymbol, activePrice, quotes }) {
  const [state, setState] = useState(loadState);
  const [polled, setPolled] = useState({});

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }, [state]);

  const symbolsKey = [...new Set([...state.positions, ...state.orders].map((item) => item.symbol))]
    .filter((symbol) => symbol !== activeSymbol).sort().join(",");

  useEffect(() => {
    if (!symbolsKey) return undefined;
    const controller = new AbortController();
    async function refresh() {
      for (const symbol of symbolsKey.split(",")) {
        try {
          const response = await fetch(`${api}/realtime/${encodeURIComponent(symbol)}`, { signal: controller.signal });
          if (!response.ok) continue;
          const data = await response.json();
          if (!controller.signal.aborted && typeof data?.price === "number" && data.price > 0) {
            setPolled((current) => ({ ...current, [symbol]: data.price }));
          }
        } catch { /* keep the last known price */ }
      }
    }
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => { controller.abort(); clearInterval(timer); };
  }, [api, symbolsKey]);

  const priceFor = useCallback((symbol) => {
    if (symbol === activeSymbol) return Number.isFinite(Number(activePrice)) ? Number(activePrice) : null;
    return polled[symbol] ?? quotes?.[symbol]?.price ?? null;
  }, [activeSymbol, activePrice, polled, quotes]);

  // Pending Limit / GTT orders are checked against every fresh price while the app is open. This is
  // derived during render (React's "adjust state when inputs change" pattern) rather than in an
  // effect; evaluateOrders returns the same object when nothing fires, so it settles immediately.
  const evaluated = useMemo(() => evaluateOrders(state, priceFor), [state, priceFor]);
  if (evaluated !== state) setState(evaluated);

  const summary = useMemo(() => summarize(state, priceFor), [state, priceFor]);

  const buy = (order) => {
    const result = placeBuy(state, order);
    if (result.state) setState(result.state);
    return result;
  };
  const placeOrder = (order) => {
    const result = placePending(state, order);
    if (result.state) setState(result.state);
    return result;
  };
  const cancel = (id) => {
    const result = cancelOrder(state, id);
    if (result.state) setState(result.state);
    return result;
  };
  const close = (leg) => {
    const result = squareOff(state, { ...leg, price: leg.price ?? priceFor(leg.symbol) });
    if (result.state) setState(result.state);
    return result;
  };
  const reset = () => setState(initialState());

  return { state, summary, priceFor, buy, placeOrder, cancel, close, reset, setState };
}
