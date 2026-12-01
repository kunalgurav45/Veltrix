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

/** "Resend code in 0:27" -> "Resend code" once the countdown reaches zero (`noun` = "link" for the reset e-mail). */
export function ResendRow({ seconds, busy, onResend, noun = "code" }) {
  return (
    <p className="vxAuth__resend">
      {seconds > 0
        ? <span aria-live="polite">Resend {noun} in <strong>{formatCountdown(seconds)}</strong></span>
        : <button type="button" className="vxAuth__link" onClick={onResend} disabled={busy}>Resend {noun}</button>}
    </p>
  );
}

// Vite replaces import.meta.env.PROD at build time; the helper never ships enabled in a production build.
const PRODUCTION_BUILD = Boolean(import.meta.env?.PROD);

/** Small developer-only helper under the OTP boxes: where the code went and, in dev mode, a one-tap fill. */
export function DevOtpHint({ help, onUse }) {
  if (PRODUCTION_BUILD || !help) return null;
  return (
    <div className="vxAuth__dev" role="note" data-testid="dev-otp-hint">
      <span className="vxAuth__devTag">DEV</span>
      <p className="vxAuth__devText">{help.text}</p>
      {help.code && (
        <div className="vxAuth__devCode">
          <code aria-label="Development one-time code">{help.code}</code>
          <button type="button" className="vxAuth__link" onClick={() => onUse(help.code)}>Fill code</button>
        </div>
      )}
    </div>
  );
}

/** Developer-only helper under "check your email": when no provider is configured, one tap opens the reset link. */
export function DevLinkHint({ help, onOpen }) {
  if (PRODUCTION_BUILD || !help) return null;
  return (
    <div className="vxAuth__dev" role="note" data-testid="dev-link-hint">
      <span className="vxAuth__devTag">DEV</span>
      <p className="vxAuth__devText">{help.text}</p>
      {help.link && (
        <div className="vxAuth__devCode">
          <code aria-label="Development reset link" className="vxAuth__devLink">{help.link}</code>
          <button type="button" className="vxAuth__link" onClick={() => onOpen(help.link)}>Open link</button>
        </div>
      )}
    </div>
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
