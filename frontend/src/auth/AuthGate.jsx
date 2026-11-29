import { useCallback, useState } from "react";
import AuthProvider from "./AuthProvider.jsx";
import AuthShell from "./AuthShell.jsx";
import { useAuth } from "./authContext.js";
import { SCREENS } from "./authLogic.js";
import WelcomeScreen from "./WelcomeScreen.jsx";
import LoginScreen from "./LoginScreen.jsx";
import PhoneStep from "./PhoneStep.jsx";
import DetailsStep from "./DetailsStep.jsx";
import EmailOtpStep from "./EmailOtpStep.jsx";
import { ForgotEmailScreen, ForgotResetScreen } from "./ForgotScreens.jsx";
import "./auth.css";

function AuthExperience() {
  const { status, notice, clearNotice } = useAuth();
  const [screen, setScreen] = useState(SCREENS.WELCOME);
  // Values carried between screens (never the password, never an OTP).
  const [data, setData] = useState({ email: "", flash: "", notice: "", signup: {}, reset: {} });

  const go = useCallback((next, extra = {}) => {
    clearNotice();
    setData((prev) => ({ ...prev, flash: "", notice: "", ...extra }));
    setScreen(next);
  }, [clearNotice]);

  if (status === "checking") {
    return (
      <AuthShell screen="checking" hero title="Checking your session" subtitle="One moment…">
        <div className="vxAuth__loading" role="status" aria-label="Checking your session"><span className="vxAuth__spinner" aria-hidden="true" /></div>
      </AuthShell>
    );
  }

  switch (screen) {
    case SCREENS.LOGIN:
      return <LoginScreen key="login" go={go} email={data.email} flash={data.flash} />;
    case SCREENS.PHONE:
      return <PhoneStep key="phone" go={go} signup={{ notice: data.notice }}
        onVerified={({ phone, phoneToken }) => { setData((prev) => ({ ...prev, signup: { ...prev.signup, phone, phoneToken } })); setScreen(SCREENS.DETAILS); }} />;
    case SCREENS.DETAILS:
      return <DetailsStep key="details" go={go} signup={data.signup} notice={data.notice}
        onStarted={({ name, email, result }) => { setData((prev) => ({ ...prev, signup: { ...prev.signup, name, email, startResult: result } })); setScreen(SCREENS.EMAIL_OTP); }} />;
    case SCREENS.EMAIL_OTP:
      return <EmailOtpStep key="email-otp" go={go} signup={data.signup} />;
    case SCREENS.FORGOT:
      return <ForgotEmailScreen key="forgot" go={go} email={data.email}
        onSent={({ email, result }) => { setData((prev) => ({ ...prev, reset: { email, result } })); setScreen(SCREENS.RESET); }} />;
    case SCREENS.RESET:
      return <ForgotResetScreen key="reset" go={go} reset={data.reset} />;
    default:
      return <WelcomeScreen key="welcome" go={go} notice={notice} />;
  }
}

function Gate({ splash, splashNode, children }) {
  const { status } = useAuth();
  // The terminal is mounted ONLY for a verified session. Everyone else (including while the session
  // is still being checked) gets the solid Auth Gate, so no dashboard can flash or bleed through.
  // While the splash plays, the gate is already in place beneath it (inert, so it cannot take focus
  // or key presses); when the splash fades out it reveals the gate directly, not a dashboard.
  return (
    <>
      {status === "authenticated" ? children : (
        <div className="vxAuthLayer" inert={splash || undefined}><AuthExperience /></div>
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
