import { CATEGORIES } from "./assetClass.js";
import "./markets.css";

/** Quick-filter pills (All / India / Global / Crypto / Commodities) shown above the ticker suggestions. */
export default function MarketPills({ value, onChange }) {
  return (
    <div className="vxMkBar" role="group" aria-label="Filter symbols by market"
      onMouseDown={(event) => event.preventDefault()}>
      {CATEGORIES.map(({ id, label }) => (
        <button type="button" key={id} className="vxMkPill" aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}
