import { useId, useState } from "react";
import { formatCountdown } from "./authLogic.js";

export function AuthButton({ busy = false, variant = "gold", children, disabled, ...rest }) {
  return (
    <button type="button" className={`vxAuth__btn vxAuth__btn--${variant}`} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy && <span className="vxAuth__spinner" aria-hidden="true" />}
      <span>{children}</span>
    </button>
  );
}

export function AuthNotice({ tone = "info", children }) {
  if (!children) return null;
  return <div className={`vxAuth__notice vxAuth__notice--${tone}`} role={tone === "error" ? "alert" : "status"}>{children}</div>;
}

/** "Resend code in 0:27" -> "Resend code" once the countdown reaches zero. */
export function ResendRow({ seconds, busy, onResend }) {
  return (
    <p className="vxAuth__resend">
      {seconds > 0
        ? <span aria-live="polite">Resend code in <strong>{formatCountdown(seconds)}</strong></span>
        : <button type="button" className="vxAuth__link" onClick={onResend} disabled={busy}>Resend code</button>}
    </p>
  );
}

export function AuthField({
  label, error, hint, revealable = false, type = "text", id, className = "", children, ...input
}) {
  const auto = useId();
  const fieldId = id || auto;
  const [shown, setShown] = useState(false);
  const describedBy = error ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined;
  return (
    <div className={`vxAuth__field${error ? " is-invalid" : ""} ${className}`.trim()}>
      <label htmlFor={fieldId}>{label}</label>
      <div className="vxAuth__control">
        <input id={fieldId} type={revealable && shown ? "text" : type} aria-invalid={error ? true : undefined}
          aria-describedby={describedBy} {...input} />
        {revealable && (
          <button type="button" className="vxAuth__reveal" aria-pressed={shown} onClick={() => setShown((value) => !value)}>
            {shown ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {error ? <p id={`${fieldId}-err`} className="vxAuth__error">{error}</p>
        : hint ? <p id={`${fieldId}-hint`} className="vxAuth__hint">{hint}</p> : null}
      {children}
    </div>
  );
}
