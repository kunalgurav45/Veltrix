import { useEffect, useRef } from "react";
import { clearPaperBridge, setPaperBridge } from "./scalperBridge.js";

/**
 * Called once from the Paper Trading drawer. Registers a bridge exposing the live wallet context and a
 * `run(fn)` that applies a pure state transition in one setState. The latest values are kept in a ref so a
 * second key press before React re-renders still starts from the newest wallet.
 */
export default function useScalperBridge({ state, setState, priceFor, ticker, currency }) {
  const live = useRef({ state, setState, priceFor, ticker, currency });
  useEffect(() => { live.current = { state, setState, priceFor, ticker, currency }; });

  useEffect(() => {
    const context = () => ({ symbol: live.current.ticker, price: live.current.priceFor(live.current.ticker), currency: live.current.currency });
    const bridge = {
      context,
      state: () => live.current.state,
      run(transition) {
        const result = transition(live.current.state, context());
        if (result?.state) {
          live.current = { ...live.current, state: result.state };
          live.current.setState(result.state);
        }
        return result;
      },
    };
    setPaperBridge(bridge);
    return () => clearPaperBridge(bridge);
  }, []);
}
