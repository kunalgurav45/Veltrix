import { useId } from "react";
import AuthBrand from "./AuthBrand.jsx";

/** Shared frame: dark backdrop, gold-edged card, brand mark, optional step tracker and back button. */
export default function AuthShell({ screen, title, subtitle, step, onBack, backLabel = "Back", hero = false, children, footer }) {
  const titleId = useId();
  return (
    <div className="vxAuth" data-screen={screen}>
      <div className="vxAuth__bg" aria-hidden="true" />
      <main className={`vxAuth__card${hero ? " vxAuth__card--hero" : ""}`} aria-labelledby={titleId}>
        <AuthBrand size={hero ? 76 : 52} tagline={hero ? "Charts · Forecasts · Analytics" : ""} />
        {step && (
          <ol className="vxAuth__steps" aria-label={`Step ${step.current} of ${step.total}`}>
            {Array.from({ length: step.total }, (_, index) => (
              <li key={index} className={index + 1 < step.current ? "is-done" : index + 1 === step.current ? "is-current" : ""}
                aria-current={index + 1 === step.current ? "step" : undefined} />
            ))}
          </ol>
        )}
        <div className="vxAuth__head">
          {onBack && <button type="button" className="vxAuth__back" onClick={onBack}>← {backLabel}</button>}
          {step && <p className="vxAuth__eyebrow">Step {step.current} of {step.total} · {step.label}</p>}
          <h1 id={titleId} className="vxAuth__title">{title}</h1>
          {subtitle && <p className="vxAuth__sub">{subtitle}</p>}
        </div>
        <div className="vxAuth__body">{children}</div>
        {footer && <div className="vxAuth__foot">{footer}</div>}
      </main>
    </div>
  );
}
