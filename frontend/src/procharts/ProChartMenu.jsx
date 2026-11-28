import { useEffect, useId, useRef, useState } from "react";
import { PRO_CHART_GROUPS, PRO_CHART_LABELS, isProChartType } from "./proChartLogic.js";
import "./procharts.css";

const MENU_WIDTH = 260; // keep in sync with .pcPopover min-width in procharts.css

/**
 * "More" dropdown for the professional chart types. It sits inside the existing chart-type button group, shows the
 * name of the active pro type on its trigger, and closes on pick, outside click or Escape.
 */
export default function ProChartMenu({ chartType, onChartType }) {
  const [open, setOpen] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const rootRef = useRef(null);
  const menuId = useId();
  const active = isProChartType(chartType);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      rootRef.current?.querySelector(".pcTrigger")?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function toggle() {
    if (!open && rootRef.current) {
      // Open towards the left when the menu would run off the right edge of the window.
      setAlignEnd(rootRef.current.getBoundingClientRect().left + MENU_WIDTH > window.innerWidth - 8);
    }
    setOpen(!open);
  }

  function pick(key) {
    onChartType(key);
    setOpen(false);
  }

  return (
    <div className="pcMenu" ref={rootRef}>
      <button type="button" className="pcTrigger" aria-haspopup="true" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-pressed={active} title="More chart types: OHLC bars, hollow candles, Kagi, Point & Figure, volume profile and more" onClick={toggle}>
        <span className="pcTriggerLabel">{active ? PRO_CHART_LABELS[chartType] : "More"}</span>
        <span className="pcCaret" aria-hidden="true" />
      </button>
      {open && (
        <div className="pcPopover" id={menuId} role="group" aria-label="More chart types" data-align={alignEnd ? "end" : "start"}>
          {PRO_CHART_GROUPS.map((group) => (
            <div className="pcGroup" key={group.title}>
              <p className="pcGroupTitle">{group.title}</p>
              {group.types.map(([key, label, hint]) => (
                <button type="button" className="pcItem" key={key} aria-current={chartType === key ? "true" : undefined} onClick={() => pick(key)}>
                  <span className="pcItemLabel">{label}</span>
                  <span className="pcItemHint">{hint}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
