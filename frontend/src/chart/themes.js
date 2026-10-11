// Colours for the chart canvas. The surrounding card is styled in App.css via
// the same `data-theme` value.
export const THEMES = {
  dark: {
    background: "#0f1626", text: "#aab4c8", grid: "#1d2740", border: "#2a3550",
    crosshair: "#7d8aa6", up: "#22c55e", down: "#ef4444",
    upVolume: "rgba(34,197,94,0.45)", downVolume: "rgba(239,68,68,0.45)",
    line: "#38bdf8", areaTop: "rgba(56,189,248,0.35)", areaBottom: "rgba(56,189,248,0.02)",
    forecast: "#c084fc",
  },
  light: {
    background: "#ffffff", text: "#475569", grid: "#e5e9f0", border: "#cbd5e1",
    crosshair: "#64748b", up: "#16a34a", down: "#dc2626",
    upVolume: "rgba(22,163,74,0.40)", downVolume: "rgba(220,38,38,0.40)",
    line: "#0369a1", areaTop: "rgba(3,105,161,0.30)", areaBottom: "rgba(3,105,161,0.02)",
    forecast: "#7e22ce",
  },
};

export const INDICATOR_COLORS = {
  sma20: "#f59e0b", sma50: "#3b82f6", ema20: "#a855f7",
  bollinger: "#94a3b8", rsi14: "#8b5cf6", macd: "#2563eb", macdSignal: "#f97316",
};
