import "./scalper.css";

/** Top-bar switch for Scalper & Hotkeys mode. Always starts OFF (App owns the state, default false). */
export default function ScalperToggle({ on, onChange }) {
  return (
    <label className="sc sc-toggle" title="Scalper mode: Shift+B buy, Shift+S sell, Esc twice closes the active symbol's positions">
      <input type="checkbox" role="switch" checked={on} onChange={(event) => onChange(event.target.checked)} aria-label="Scalper mode" />
      <span className="sc-track" aria-hidden="true" />
      <span className="sc-toggleLabel">Scalper</span>
    </label>
  );
}
