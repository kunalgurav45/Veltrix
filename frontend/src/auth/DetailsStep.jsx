import { useState } from "react";
import AuthShell from "./AuthShell.jsx";
import { AuthButton, AuthField, AuthNotice } from "./AuthUi.jsx";
import {
  SCREENS, STRENGTH_LABELS, authErrorMessage, normalizeEmail, passwordChecks, passwordStrength,
  validateEmail, validateName, validatePassword,
} from "./authLogic.js";
import { useAuth } from "./authContext.js";

/** Sign-up step 1 of 2: name, email and password. The server rejects an email that already has an account, otherwise it e-mails a 6-digit code. */
export default function DetailsStep({ go, signup, onStarted, notice = "" }) {
  const { api } = useAuth();
  const [name, setName] = useState(signup.name || "");
  const [email, setEmail] = useState(signup.email || "");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(password);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const next = { name: validateName(name), email: validateEmail(email), password: validatePassword(password, email) };
    setErrors(next); setFailure(""); setExists(false);
    if (next.name || next.email || next.password) return;
    setBusy(true);
    try {
      const result = await api.startSignup({ name: name.trim(), email: normalizeEmail(email), password });
      onStarted({ name: name.trim(), email: result.email || normalizeEmail(email), result });
      return;
    } catch (error) {
      if (error.code === "email_exists") { setExists(true); setErrors({ email: error.message || "An account with this email already exists." }); }
      else if (error.code === "weak_password") setErrors({ password: error.message });
      else if (error.code === "invalid_email") setErrors({ email: error.message });
      else setFailure(authErrorMessage(error));
    }
    setBusy(false);
  }

  return (
    <AuthShell screen={SCREENS.DETAILS} title="Create your account" step={{ current: 1, total: 2, label: "Your details" }}
      subtitle="Add your details and we'll email a 6-digit code to confirm your address."
      onBack={() => go(SCREENS.WELCOME)}
      footer={<p>Already have an account? <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.LOGIN, { email: normalizeEmail(email) })}>Sign in</button></p>}>
      <form className="vxAuth__form" onSubmit={submit} noValidate>
        <AuthNotice tone="info">{notice}</AuthNotice>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <AuthField label="Full name" name="name" autoComplete="name" placeholder="Your full name" value={name}
          onChange={(event) => setName(event.target.value)} error={errors.name} autoFocus />
        <AuthField label="Email" type="email" name="email" autoComplete="email" inputMode="email" placeholder="you@example.com" value={email}
          onChange={(event) => { setEmail(event.target.value); setExists(false); }} error={errors.email}>
          {exists && (
            <p className="vxAuth__hint">
              <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.LOGIN, { email: normalizeEmail(email) })}>Sign in to that account</button>
              {" · "}
              <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.FORGOT, { email: normalizeEmail(email) })}>Forgot password?</button>
            </p>
          )}
        </AuthField>
        <AuthField label="Password" name="new-password" type="password" revealable autoComplete="new-password" placeholder="At least 8 characters"
          value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password}>
          <div className="vxAuth__meter" data-level={strength} aria-hidden="true"><span /><span /><span /><span /></div>
          <ul className="vxAuth__rules" aria-label="Password requirements">
            {passwordChecks(password).map((check) => <li key={check.key} className={check.ok ? "is-ok" : ""}>{check.label}</li>)}
            {strength > 0 && <li className="vxAuth__strength">{STRENGTH_LABELS[strength]}</li>}
          </ul>
        </AuthField>
        <AuthButton type="submit" busy={busy}>Send email code</AuthButton>
      </form>
    </AuthShell>
  );
}
