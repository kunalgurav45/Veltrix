import { useEffect, useState } from "react";
import GridPane from "./GridPane.jsx";
import { GRID_STORAGE_KEY, defaultPanes, parsePanes, updatePane } from "./gridLogic.js";
import "./grid.css";

/**
 * 2x2 split-screen of four independent mini-charts. Mounted only while the grid layout is selected, so the single-chart
 * view keeps its own state and makes no extra requests. Pane symbols/timeframes persist in their own localStorage key.
 */
export default function GridLayout({ api }) {
  const [panes, setPanes] = useState(() => {
    try { return parsePanes(localStorage.getItem(GRID_STORAGE_KEY)); } catch { return defaultPanes(); }
  });
  const [epoch, setEpoch] = useState(0); // bumping it remounts the panes so their symbol boxes pick up the reset values

  useEffect(() => {
    try { localStorage.setItem(GRID_STORAGE_KEY, JSON.stringify(panes)); } catch { /* storage unavailable */ }
  }, [panes]);

  function resetPanes() {
    setPanes(defaultPanes());
    setEpoch((count) => count + 1);
  }

  return (
    <section className="gl-root" aria-label="Multi-chart grid, two by two">
      <div className="gl-head">
        <h2>Multi-Chart Grid <span className="gl-tag">2×2</span></h2>
        <span className="gl-tag gl-tag--warn" title="Yahoo Finance data is unofficial and may be delayed or incomplete">Delayed data</span>
        <p className="gl-hint">Each pane has its own symbol and timeframe. The top-bar range, chart type and indicators apply to the single-chart view.</p>
        <button type="button" className="gl-reset" onClick={resetPanes}>Reset panes</button>
      </div>
      <div className="gl-grid">
        {panes.map((pane) => (
          <GridPane key={`${pane.id}|${epoch}`} api={api} pane={pane}
            onChange={(patch) => setPanes((current) => updatePane(current, pane.id, patch))} />
        ))}
      </div>
    </section>
  );
}
