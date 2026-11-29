import { useState } from "react";
import AuthShell from "./AuthShell.jsx";
import OtpInput from "./OtpInput.jsx";
import { AuthButton, AuthNotice, ResendRow } from "./AuthUi.jsx";
import { DEFAULT_DIAL_CODE, SCREENS, authErrorMessage, buildMobile, maskMobile, validateOtp } from "./authLogic.js";
import { useAuth } from "./authContext.js";
import useCountdown from "./useCountdown.js";

function devHint(result) {
  if (!result) return "";
  const parts = [];
  if (result.delivery === "console") parts.push("Developer mode: no SMS provider is configured, so the code was printed in the API server console.");
  if (result.dev_otp) parts.push(`Dev code: ${result.dev_otp}`);
  return parts.join(" ");
}

/** Step 2: mobile number (+91 default, editable) and mobile OTP with a resend timer. */
export default function PhoneStep({ go, signup, onVerified }) {
  const { api } = useAuth();
  const [dial, setDial] = useState(DEFAULT_DIAL_CODE);
  const [number, setNumber] = useState("");
  const [phase, setPhase] = useState("enter"); // "enter" | "verify"
  const [e164, setE164] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState(signup.notice || "");
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(0);

  async function send(event) {
    event?.preventDefault();
    if (busy) return;
    const mobile = buildMobile(dial, number);
    setError("");
    if (!mobile.ok) { setError(mobile.error); return; }
    setBusy(true);
    try {
      const result = await api.sendPhoneOtp(mobile.e164);
      setE164(mobile.e164); setPhase("verify"); setOtp(""); setInfo(devHint(result));
      countdown.restart(result.resend_in ?? 30);
    } catch (failure) {
      if (failure.code === "cooldown") { // a code was just sent; let the user enter it
        setE164(mobile.e164); setPhase("verify"); countdown.restart(failure.retryAfter || 30);
        setInfo("A code was sent a moment ago. Enter it below.");
      } else setError(authErrorMessage(failure));
    }
    setBusy(false);
  }

  async function verify(event) {
    event.preventDefault();
    if (busy) return;
    const problem = validateOtp(otp);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    try {
      const result = await api.verifyPhoneOtp(e164, otp);
      onVerified({ phone: result.phone || e164, phoneToken: result.phone_token });
      return;
    } catch (failure) {
      setError(authErrorMessage(failure));
      if (failure.code === "otp_locked" || failure.code === "otp_invalid") setOtp("");
    }
    setBusy(false);
  }

  if (phase === "verify") {
    return (
      <AuthShell screen={SCREENS.PHONE} title="Verify your mobile" step={{ current: 2, total: 3, label: "Mobile verification" }}
        subtitle={`Enter the 6-digit code sent by SMS to ${maskMobile(e164)}. It expires in 5 minutes.`}
        onBack={() => { setPhase("enter"); setError(""); setInfo(""); }} backLabel="Change number">
        <form className="vxAuth__form" onSubmit={verify} noValidate>
          <AuthNotice tone="info">{info}</AuthNotice>
          <AuthNotice tone="error">{error}</AuthNotice>
          <OtpInput value={otp} onChange={(value) => { setOtp(value); setError(""); }} invalid={Boolean(error)} autoFocus label="Mobile verification code" />
          <AuthButton type="submit" busy={busy}>Verify mobile</AuthButton>
          <ResendRow seconds={countdown.seconds} busy={busy} onResend={() => send()} />
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell screen={SCREENS.PHONE} title="Your mobile number" step={{ current: 2, total: 3, label: "Mobile verification" }}
      subtitle="We'll text you a one-time code to confirm it's really you."
      onBack={() => go(SCREENS.WELCOME)}
      footer={<p>Already have an account? <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.LOGIN)}>Sign in</button></p>}>
      <form className="vxAuth__form" onSubmit={send} noValidate>
        <AuthNotice tone="info">{info}</AuthNotice>
        <AuthNotice tone="error">{error}</AuthNotice>
        <div className={`vxAuth__field${error ? " is-invalid" : ""}`}>
          <label htmlFor="vxAuthMobile">Mobile number</label>
          <div className="vxAuth__phone">
            <input aria-label="Country code" className="vxAuth__dial" inputMode="tel" autoComplete="tel-country-code" maxLength={5}
              value={dial} onChange={(event) => setDial(event.target.value)} />
            <input id="vxAuthMobile" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" autoFocus
              value={number} onChange={(event) => setNumber(event.target.value)} aria-invalid={error ? true : undefined} />
          </div>
          <p className="vxAuth__hint">Country code defaults to +91 (India) and can be edited.</p>
        </div>
        <AuthButton type="submit" busy={busy}>Send code</AuthButton>
      </form>
    </AuthShell>
  );
}
