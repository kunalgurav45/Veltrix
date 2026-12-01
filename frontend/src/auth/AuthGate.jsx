import { useCallback, useEffect, useState } from "react";
import AuthProvider from "./AuthProvider.jsx";
import AuthShell from "./AuthShell.jsx";
import { useAuth } from "./authContext.js";
import { SCREENS, parseResetHash } from "./authLogic.js";
import WelcomeScreen from "./WelcomeScreen.jsx";
import LoginScreen from "./LoginScreen.jsx";
import DetailsStep from "./DetailsStep.jsx";
import EmailOtpStep from "./EmailOtpStep.jsx";
import { ForgotEmailScreen, ForgotSentScreen, NewPasswordScreen } from "./ForgotScreens.jsx";
import "./auth.css";

/**
 * The auth flow after the splash:
 *   Welcome card -> Open an account (details -> 6-digit email code) | Sign in (email + password)
 *   Sign in -> Forgot password (email) -> "check your email" -> link opens New Password -> Sign in
 * `resetLink` is the parsed e-mailed link. While one is open the New Password screen takes over (it is
 * derived from the link, not from `screen`), and any navigation away from it clears the link.
 */
function AuthExperience({ resetLink, onOpenResetLink, onClearResetLink }) {
  const { status, notice, clearNotice, endSession } = useAuth();
  const [screen, setScreen] = useState(SCREENS.WELCOME);
  // Values carried between screens (never the password, never an OTP).
  const [data, setData] = useState({ email: "", flash: "", notice: "", signup: {}, sent: {} });

  const go = useCallback((next, extra = {}) => {
    clearNotice();
    onClearResetLink();
    setData((prev) => ({ ...prev, flash: "", notice: "", ...extra }));
    setScreen(next);
  }, [clearNotice, onClearResetLink]);

  if (status === "checking") {
    return (
      <AuthShell screen="checking" hero title="Checking your session" subtitle="One moment…">
        <div className="vxAuth__loading" role="status" aria-label="Checking your session"><span className="vxAuth__spinner" aria-hidden="true" /></div>
      </AuthShell>
    );
  }

  if (resetLink) {
    return <NewPasswordScreen key={resetLink.token || "invalid"} go={go} reset={resetLink}
      onDone={() => { if (status === "authenticated") endSession(); }} />;
  }

  switch (screen) {
    case SCREENS.LOGIN:
      return <LoginScreen key="login" go={go} email={data.email} flash={data.flash} />;
    case SCREENS.DETAILS:
      return <DetailsStep key="details" go={go} signup={data.signup} notice={data.notice}
        onStarted={({ name, email, result }) => { setData((prev) => ({ ...prev, signup: { ...prev.signup, name, email, startResult: result } })); setScreen(SCREENS.EMAIL_OTP); }} />;
    case SCREENS.EMAIL_OTP:
      return <EmailOtpStep key="email-otp" go={go} signup={data.signup} />;
    case SCREENS.FORGOT:
      return <ForgotEmailScreen key="forgot" go={go} email={data.email}
        onSent={({ email, result }) => { setData((prev) => ({ ...prev, sent: { email, result } })); setScreen(SCREENS.FORGOT_SENT); }} />;
    case SCREENS.FORGOT_SENT:
      return <ForgotSentScreen key="forgot-sent" go={go} sent={data.sent} onOpenLink={onOpenResetLink} />;
    default:
      return <WelcomeScreen key="welcome" go={go} notice={notice} />;
  }
}

function Gate({ splash, splashNode, children }) {
  const { status } = useAuth();
  // A reset link in the address bar (#reset-password?token=...&email=...) opens the New Password screen.
  const [resetLink, setResetLink] = useState(() => parseResetHash(window.location.hash));
  const clearResetLink = useCallback(() => setResetLink(null), []);

  useEffect(() => {
    // Keep the token out of the address bar / history once it has been read. Also react to a link pasted
    // into a tab that is already open (the hash changes without a reload).
    const strip = () => {
      if (parseResetHash(window.location.hash)) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    const onHash = () => { const parsed = parseResetHash(window.location.hash); if (parsed) { setResetLink(parsed); strip(); } };
    strip();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // The terminal is mounted ONLY for a verified session with no reset in progress. Everyone else (including
  // while the session is still being checked) gets the solid Auth Gate, so no dashboard can flash or bleed
  // through. While the splash plays, the gate is already in place beneath it (inert, so it cannot take focus
  // or key presses); when the splash fades out it reveals the gate directly, not a dashboard.
  return (
    <>
      {status === "authenticated" && !resetLink ? children : (
        <div className="vxAuthLayer" inert={splash || undefined}>
          <AuthExperience resetLink={resetLink} onOpenResetLink={setResetLink} onClearResetLink={clearResetLink} />
        </div>
      )}
      {splash && splashNode}
    </>
  );
}

/** Splash -> Auth Gate -> Terminal. Wrap the terminal; pass the splash flag and the splash element. */
export default function AuthGate({ splash = false, splashNode = null, children }) {
  return (
    <AuthProvider>
      <Gate splash={splash} splashNode={splashNode}>{children}</Gate>
    </AuthProvider>
  );
}
