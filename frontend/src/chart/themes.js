// Colours for the chart canvas (VELTRIX palette: Kite-style charcoal, green/red
// candles, gold accent). The surrounding card is styled in App.css via the same
// `data-theme` value.
export const THEMES = {
  dark: {
    background: "#12151a", text: "#9aa0ac", grid: "#1c2029", border: "#2a2e39",
    crosshair: "#6c7384", up: "#089981", down: "#f23645",
    upVolume: "rgba(8,153,129,0.45)", downVolume: "rgba(242,54,69,0.45)",
    line: "#d4af37", areaTop: "rgba(212,175,55,0.30)", areaBottom: "rgba(212,175,55,0.02)",
    forecast: "#5b9cf5",
    baselineUpFill: ["rgba(8,153,129,0.32)", "rgba(8,153,129,0.04)"], baselineDownFill: ["rgba(242,54,69,0.04)", "rgba(242,54,69,0.32)"],
    cloudUp: "rgba(8,153,129,0.16)", cloudDown: "rgba(242,54,69,0.16)",
  },
  light: {
    background: "#ffffff", text: "#4a5060", grid: "#eceef2", border: "#d5d8df",
    crosshair: "#8a90a0", up: "#089981", down: "#f23645",
    upVolume: "rgba(8,153,129,0.40)", downVolume: "rgba(242,54,69,0.40)",
    line: "#b8901f", areaTop: "rgba(184,144,31,0.28)", areaBottom: "rgba(184,144,31,0.02)",
    forecast: "#2563eb",
    baselineUpFill: ["rgba(8,153,129,0.28)", "rgba(8,153,129,0.04)"], baselineDownFill: ["rgba(242,54,69,0.04)", "rgba(242,54,69,0.28)"],
    cloudUp: "rgba(8,153,129,0.18)", cloudDown: "rgba(242,54,69,0.18)",
  },
};

export const INDICATOR_COLORS = {
  sma20: "#f39c12", sma50: "#4aa3ff", ema20: "#c77dff",
  bollinger: "#8a94a6", supertrend: "#089981", rsi14: "#d4af37", macd: "#4aa3ff", macdSignal: "#f39c12",
  vwap: "#ec407a", ichimoku: "#4f8bff", ichimokuKijun: "#ff7a59", ichimokuChikou: "#26c6da",
  stochastic: "#4aa3ff", stochasticD: "#f39c12", volumeprofile: "#d4af37",
  stochrsi: "#2dd4bf", stochrsiD: "#ff8fab", atr14: "#9ccc65", adx14: "#ba68c8", obv: "#64b5f6",
};
