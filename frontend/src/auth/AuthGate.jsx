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

function Gate({ splash, children }) {
  const { status } = useAuth();
  // The splash always runs first (and its terminal sits behind it, as before). Once it is
  // gone, only a verified session may see the terminal; everyone else gets the Auth Gate.
  if (splash || status === "authenticated") return <>{children}</>;
  return <AuthExperience />;
}

/** Splash -> Auth Gate -> Terminal. Wrap the terminal and pass the splash flag. */
export default function AuthGate({ splash = false, children }) {
  return (
    <AuthProvider>
      <Gate splash={splash}>{children}</Gate>
    </AuthProvider>
  );
}
