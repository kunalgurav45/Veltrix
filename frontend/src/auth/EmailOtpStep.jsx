import { useState } from "react";
import AuthShell from "./AuthShell.jsx";
import OtpInput from "./OtpInput.jsx";
import { AuthButton, AuthNotice, ResendRow } from "./AuthUi.jsx";
import { SCREENS, authErrorMessage, maskEmail, validateOtp } from "./authLogic.js";
import { useAuth } from "./authContext.js";
import useCountdown from "./useCountdown.js";

function devHint(result) {
  const parts = [];
  if (result?.delivery === "console") parts.push("Developer mode: no email provider is configured, so the code was printed in the API server console.");
  if (result?.dev_otp) parts.push(`Dev code: ${result.dev_otp}`);
  return parts.join(" ");
}

/** Step 3b: 6-digit e-mail OTP; success creates the account, starts the session and opens the terminal. */
export default function EmailOtpStep({ go, signup }) {
  const { api, signedIn } = useAuth();
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState(devHint(signup.startResult));
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(signup.startResult?.resend_in ?? 30);

  async function verify(event) {
    event.preventDefault();
    if (busy) return;
    const problem = validateOtp(otp);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    try {
      const data = await api.verifySignup(signup.email, otp);
      signedIn(data.user);
      return;
    } catch (failure) {
      if (failure.code === "email_exists") go(SCREENS.LOGIN, { email: signup.email, flash: failure.message });
      else if (failure.code === "no_pending_signup") go(SCREENS.DETAILS, { notice: failure.message });
      else {
        setError(authErrorMessage(failure));
        if (failure.code === "otp_locked" || failure.code === "otp_invalid") setOtp("");
      }
    }
    setBusy(false);
  }

  async function resend() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await api.resendSignupOtp(signup.email);
      setOtp(""); setInfo(devHint(result) || "A new code is on its way."); countdown.restart(result.resend_in ?? 30);
    } catch (failure) {
      if (failure.code === "cooldown") countdown.restart(failure.retryAfter || 30);
      if (failure.code === "no_pending_signup") { go(SCREENS.DETAILS, { notice: failure.message }); return; }
      setError(authErrorMessage(failure));
    }
    setBusy(false);
  }

  return (
    <AuthShell screen={SCREENS.EMAIL_OTP} title="Verify your email" step={{ current: 3, total: 3, label: "Email verification" }}
      subtitle={`Enter the 6-digit code we emailed to ${maskEmail(signup.email)}. It expires in 10 minutes.`}
      onBack={() => go(SCREENS.DETAILS)} backLabel="Edit details">
      <form className="vxAuth__form" onSubmit={verify} noValidate>
        <AuthNotice tone="info">{info}</AuthNotice>
        <AuthNotice tone="error">{error}</AuthNotice>
        <OtpInput value={otp} onChange={(value) => { setOtp(value); setError(""); }} invalid={Boolean(error)} autoFocus label="Email verification code" />
        <AuthButton type="submit" busy={busy}>Verify &amp; create account</AuthButton>
        <ResendRow seconds={countdown.seconds} busy={busy} onResend={resend} />
      </form>
    </AuthShell>
  );
}
