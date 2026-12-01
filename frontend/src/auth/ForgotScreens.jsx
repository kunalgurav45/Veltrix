import { useEffect, useState } from "react";
import AuthShell from "./AuthShell.jsx";
import { AuthButton, AuthField, AuthNotice, DevLinkHint, ResendRow } from "./AuthUi.jsx";
import {
  SCREENS, STRENGTH_LABELS, authErrorMessage, devLinkHelp, maskEmail, normalizeEmail, parseResetLink, passwordChecks,
  passwordStrength, validateEmail, validatePassword,
} from "./authLogic.js";
import { useAuth } from "./authContext.js";
import useCountdown from "./useCountdown.js";

/** Forgot password, step 1: enter the registered email; the server e-mails a time-limited reset link. */
export function ForgotEmailScreen({ go, email: initialEmail = "", onSent }) {
  const { api } = useAuth();
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const problem = validateEmail(email);
    setError(problem); setFailure("");
    if (problem) return;
    setBusy(true);
    try {
      const result = await api.forgotPassword(normalizeEmail(email));
      onSent({ email: normalizeEmail(email), result });
      return;
    } catch (caught) { setFailure(authErrorMessage(caught)); }
    setBusy(false);
  }

  return (
    <AuthShell screen={SCREENS.FORGOT} title="Forgot password?" subtitle="Enter the email you registered with and we'll send you a link to choose a new password."
      onBack={() => go(SCREENS.LOGIN, { email })} backLabel="Sign in">
      <form className="vxAuth__form" onSubmit={submit} noValidate>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <AuthField label="Email" type="email" name="email" autoComplete="email" inputMode="email" placeholder="you@example.com"
          value={email} onChange={(event) => setEmail(event.target.value)} error={error} autoFocus />
        <AuthButton type="submit" busy={busy}>Send reset link</AuthButton>
      </form>
    </AuthShell>
  );
}

/** Forgot password, step 2: "check your email". The link in that email opens the New Password screen. */
export function ForgotSentScreen({ go, sent, onOpenLink }) {
  const { api } = useAuth();
  const [info, setInfo] = useState("");
  const [failure, setFailure] = useState("");
  const [dev, setDev] = useState(() => devLinkHelp(sent.result));
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(sent.result?.resend_in ?? 30);

  async function resend() {
    if (busy) return;
    setBusy(true); setFailure("");
    try {
      const result = await api.forgotPassword(sent.email);
      setDev(devLinkHelp(result)); setInfo("If that email is registered, a new link is on its way."); countdown.restart(result.resend_in ?? 30);
    } catch (error) {
      if (error.code === "cooldown") countdown.restart(error.retryAfter || 30);
      setFailure(authErrorMessage(error));
    }
    setBusy(false);
  }

  return (
    <AuthShell screen={SCREENS.FORGOT_SENT} title="Check your email"
      subtitle={`If ${maskEmail(sent.email)} is registered, we've sent a link to reset your password. It expires in 30 minutes and works once.`}
      onBack={() => go(SCREENS.FORGOT, { email: sent.email })} backLabel="Change email"
      footer={<p>Remembered it? <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.LOGIN, { email: sent.email })}>Back to sign in</button></p>}>
      <div className="vxAuth__form">
        <AuthNotice tone="info">{info}</AuthNotice>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <p className="vxAuth__hint">Open the email on this device and tap <strong>Choose a new password</strong>. Check your spam folder if it doesn't arrive.</p>
        <DevLinkHint help={dev} onOpen={(link) => { const parsed = parseResetLink(link); if (parsed) onOpenLink(parsed); }} />
        <ResendRow noun="link" seconds={countdown.seconds} busy={busy} onResend={resend} />
      </div>
    </AuthShell>
  );
}

/**
 * Forgot password, step 3: the New Password screen that the e-mailed link opens.
 * The link is checked first so an expired or already-used link is explained up front, not after typing.
 */
export function NewPasswordScreen({ go, reset, onDone }) {
  const { api } = useAuth();
  const [phase, setPhase] = useState(reset.invalid ? "invalid" : "checking"); // checking | ready | invalid
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(password);

  useEffect(() => {
    if (reset.invalid) return undefined;
    let active = true;
    api.checkResetLink(reset.email, reset.token).then(
      () => { if (active) setPhase("ready"); },
      (error) => {
        if (!active) return;
        if (error.code === "reset_link_invalid") setPhase("invalid");
        else { setFailure(authErrorMessage(error)); setPhase("ready"); }  // a network blip must not hide the form
      },
    );
    return () => { active = false; };
  }, [api, reset]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const next = {
      password: validatePassword(password, reset.email),
      confirm: !confirm ? "Re-enter your new password." : confirm !== password ? "Passwords don't match." : "",
    };
    setErrors(next); setFailure("");
    if (next.password || next.confirm) return;
    setBusy(true);
    try {
      await api.resetPassword(reset.email, reset.token, password);
      onDone();
      go(SCREENS.LOGIN, { email: reset.email, flash: "Password updated. Sign in with your new password." });
      return;
    } catch (error) {
      if (error.code === "weak_password") setErrors({ password: error.message });
      else if (error.code === "reset_link_invalid") setPhase("invalid");
      else setFailure(authErrorMessage(error));
    }
    setBusy(false);
  }

  if (phase === "checking") {
    return (
      <AuthShell screen={SCREENS.RESET} title="Checking your link" subtitle="One moment…">
        <div className="vxAuth__loading" role="status" aria-label="Checking your reset link"><span className="vxAuth__spinner" aria-hidden="true" /></div>
      </AuthShell>
    );
  }

  if (phase === "invalid") {
    return (
      <AuthShell screen={SCREENS.RESET} title="This link can't be used"
        subtitle="Reset links expire after 30 minutes and work only once. Request a new one to continue.">
        <div className="vxAuth__stack">
          <AuthButton onClick={() => go(SCREENS.FORGOT, { email: reset.email })}>Request a new link</AuthButton>
          <AuthButton variant="ghost" onClick={() => go(SCREENS.LOGIN, { email: reset.email })}>Back to sign in</AuthButton>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell screen={SCREENS.RESET} title="Choose a new password"
      subtitle={`Set a new password for ${maskEmail(reset.email)}. You'll be signed out on all devices.`}
      onBack={() => go(SCREENS.LOGIN, { email: reset.email })} backLabel="Sign in">
      <form className="vxAuth__form" onSubmit={submit} noValidate>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <AuthField label="New password" name="new-password" type="password" revealable autoComplete="new-password" placeholder="At least 8 characters"
          value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password} autoFocus>
          <div className="vxAuth__meter" data-level={strength} aria-hidden="true"><span /><span /><span /><span /></div>
          <ul className="vxAuth__rules" aria-label="Password requirements">
            {passwordChecks(password).map((check) => <li key={check.key} className={check.ok ? "is-ok" : ""}>{check.label}</li>)}
            {strength > 0 && <li className="vxAuth__strength">{STRENGTH_LABELS[strength]}</li>}
          </ul>
        </AuthField>
        <AuthField label="Confirm new password" name="confirm-password" type="password" revealable autoComplete="new-password" placeholder="Re-enter the password"
          value={confirm} onChange={(event) => setConfirm(event.target.value)} error={errors.confirm} />
        <AuthButton type="submit" busy={busy}>Update password</AuthButton>
      </form>
    </AuthShell>
  );
}
