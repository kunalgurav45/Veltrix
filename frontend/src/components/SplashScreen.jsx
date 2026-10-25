import { useEffect, useState } from "react";
import VeltrixLogo from "./VeltrixLogo.jsx";

const reducedMotion = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};

/** Brief branded intro. Click anywhere (or press Enter/Escape) to skip. */
export default function SplashScreen({ onDone }) {
  const [leaving, setLeaving] = useState(false);
  const [duration] = useState(() => (reducedMotion() ? 600 : 1600));

  useEffect(() => {
    const leave = setTimeout(() => setLeaving(true), duration);
    const done = setTimeout(onDone, duration + 450);
    return () => { clearTimeout(leave); clearTimeout(done); };
  }, [duration, onDone]);

  useEffect(() => {
    const skip = (event) => { if (event.key === "Escape" || event.key === "Enter") onDone(); };
    window.addEventListener("keydown", skip);
    return () => window.removeEventListener("keydown", skip);
  }, [onDone]);

  return (
    <div className={`splash${leaving ? " splash--leaving" : ""}`} role="status" aria-label="VELTRIX is loading" onClick={onDone}>
      <div className="splashInner">
        <VeltrixLogo size={112} className="splashLogo" />
        <p className="splashWord">VELTRIX</p>
        <p className="splashTag">Charts · Forecasts · Analytics</p>
        <div className="splashBar" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}
