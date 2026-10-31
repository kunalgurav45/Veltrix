import { useEffect, useState } from "react";

const REFRESH_MS = 30000;

/**
 * Fetches the listed option chain from the backend while the module is open.
 * Result: { status: "idle" | "loading" | "live" | "unavailable", payload, reason }.
 * "unavailable" means the provider has no options for this symbol (or the request failed): the caller then
 * shows its clearly-labelled simulated chain. Results are keyed by symbol + expiry so stale ones are ignored.
 */
export default function useOptionChain({ api, ticker, expiry, active }) {
  const [result, setResult] = useState(null);
  const [tick, setTick] = useState(0);
  const key = `${ticker}|${expiry || ""}`;

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setTick((count) => count + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!active || !ticker) return undefined;
    const controller = new AbortController();
    const query = expiry ? `?expiry=${encodeURIComponent(expiry)}` : "";
    (async () => {
      try {
        const response = await fetch(`${api}/options/${encodeURIComponent(ticker)}${query}`, { signal: controller.signal });
        let data = null;
        try { data = await response.json(); } catch { /* non-JSON error body */ }
        if (controller.signal.aborted) return;
        if (response.ok && data) setResult({ key, status: "live", payload: data, reason: "" });
        else setResult({ key, status: "unavailable", payload: null, reason: typeof data?.detail === "string" ? data.detail : "The option chain could not be loaded." });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({ key, status: "unavailable", payload: null, reason: error?.message ? "The market data server could not be reached." : "The option chain could not be loaded." });
      }
    })();
    return () => controller.abort();
  }, [api, ticker, expiry, active, key, tick]);

  if (!active || !ticker) return { status: "idle", payload: null, reason: "" };
  if (!result || result.key !== key) return { status: "loading", payload: null, reason: "" };
  return result;
}
