import { useState } from "react";
import AuthShell from "./AuthShell.jsx";
import OtpInput from "./OtpInput.jsx";
import { AuthButton, AuthField, AuthNotice, DevOtpHint, ResendRow } from "./AuthUi.jsx";
import {
  SCREENS, STRENGTH_LABELS, authErrorMessage, devHelp, maskEmail, normalizeEmail, passwordChecks, passwordStrength,
  validateEmail, validateOtp, validatePassword,
} from "./authLogic.js";
import { useAuth } from "./authContext.js";
import useCountdown from "./useCountdown.js";

/** Forgot password, step 1: enter the registered email; the server sends a time-limited Email OTP. */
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
    <AuthShell screen={SCREENS.FORGOT} title="Forgot password?" subtitle="Enter the email you registered with and we'll send a 6-digit code to reset your password."
      onBack={() => go(SCREENS.LOGIN, { email })} backLabel="Sign in">
      <form className="vxAuth__form" onSubmit={submit} noValidate>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <AuthField label="Email" type="email" name="email" autoComplete="email" inputMode="email" placeholder="you@example.com"
          value={email} onChange={(event) => setEmail(event.target.value)} error={error} autoFocus />
        <AuthButton type="submit" busy={busy}>Send reset code</AuthButton>
      </form>
    </AuthShell>
  );
}

/** Forgot password, step 2: verify the Email OTP and choose a new password; then back to sign-in. */
export function ForgotResetScreen({ go, reset }) {
  const { api } = useAuth();
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [info, setInfo] = useState("");
  const [dev, setDev] = useState(() => devHelp(reset.result, "email", { unregisteredNote: true }));
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(reset.result?.resend_in ?? 30);
  const strength = passwordStrength(password);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const next = { otp: validateOtp(otp), password: validatePassword(password, reset.email) };
    setErrors(next); setFailure("");
    if (next.otp || next.password) return;
    setBusy(true);
    try {
      await api.resetPassword(reset.email, otp, password);
      go(SCREENS.LOGIN, { email: reset.email, flash: "Password updated. Sign in with your new password." });
      return;
    } catch (error) {
      if (error.code === "weak_password") setErrors({ password: error.message });
      else {
        setFailure(authErrorMessage(error));
        if (error.code === "otp_locked" || error.code === "otp_invalid") setOtp("");
      }
    }
    setBusy(false);
  }

  async function resend() {
    if (busy) return;
    setBusy(true); setFailure("");
    try {
      const result = await api.forgotPassword(reset.email);
      setOtp(""); setDev(devHelp(result, "email", { unregisteredNote: true })); setInfo("If that email is registered, a new code is on its way."); countdown.restart(result.resend_in ?? 30);
    } catch (error) { setFailure(authErrorMessage(error)); }
    setBusy(false);
  }

  return (
    <AuthShell screen={SCREENS.RESET} title="Reset your password"
      subtitle={`If ${maskEmail(reset.email)} is registered, we've emailed a 6-digit code. It expires in 10 minutes.`}
      onBack={() => go(SCREENS.FORGOT, { email: reset.email })} backLabel="Change email">
      <form className="vxAuth__form" onSubmit={submit} noValidate>
        <AuthNotice tone="info">{info}</AuthNotice>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <div className={`vxAuth__field${errors.otp ? " is-invalid" : ""}`}>
          <span className="vxAuth__label" id="vxAuthResetCodeLabel">Email code</span>
          <OtpInput value={otp} onChange={(value) => { setOtp(value); setErrors((prev) => ({ ...prev, otp: "" })); }}
            invalid={Boolean(errors.otp || failure)} autoFocus label="Password reset code" />
          {errors.otp && <p className="vxAuth__error">{errors.otp}</p>}
          <DevOtpHint help={dev} onUse={(code) => { setOtp(code); setErrors((prev) => ({ ...prev, otp: "" })); setFailure(""); }} />
        </div>
        <AuthField label="New password" name="new-password" type="password" revealable autoComplete="new-password" placeholder="At least 8 characters"
          value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password}>
          <div className="vxAuth__meter" data-level={strength} aria-hidden="true"><span /><span /><span /><span /></div>
          <ul className="vxAuth__rules" aria-label="Password requirements">
            {passwordChecks(password).map((check) => <li key={check.key} className={check.ok ? "is-ok" : ""}>{check.label}</li>)}
            {strength > 0 && <li className="vxAuth__strength">{STRENGTH_LABELS[strength]}</li>}
          </ul>
        </AuthField>
        <AuthButton type="submit" busy={busy}>Reset password</AuthButton>
        <ResendRow seconds={countdown.seconds} busy={busy} onResend={resend} />
      </form>
    </AuthShell>
  );
}
