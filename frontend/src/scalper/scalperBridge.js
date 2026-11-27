/**
 * Tiny registry that lets the Scalper HUD reach the ONE paper-trading wallet owned by the Paper Trading
 * drawer, without lifting or duplicating that state. The drawer registers a bridge via useScalperBridge.
 */
let current = null;

export const setPaperBridge = (bridge) => { current = bridge; };
export const clearPaperBridge = (bridge) => { if (current === bridge) current = null; };
export const getPaperBridge = () => current;
