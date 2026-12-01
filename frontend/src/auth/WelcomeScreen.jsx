import AuthShell from "./AuthShell.jsx";
import { AuthButton, AuthNotice } from "./AuthUi.jsx";
import { SCREENS } from "./authLogic.js";

/** Entry card shown after the splash: Open an account / Sign in to Veltrix. */
export default function WelcomeScreen({ go, notice }) {
  return (
    <AuthShell screen={SCREENS.WELCOME} hero title="Welcome to Veltrix"
      subtitle="Advanced charts, indicators, forecasts and a paper-trading wallet in one dark terminal."
      footer={<p>Veltrix uses delayed market data and virtual money. It is not a broker.</p>}>
      <AuthNotice tone="info">{notice}</AuthNotice>
      <div className="vxAuth__stack">
        <AuthButton onClick={() => go(SCREENS.DETAILS)}>Open an account</AuthButton>
        <AuthButton variant="ghost" onClick={() => go(SCREENS.LOGIN)}>Sign in to Veltrix</AuthButton>
      </div>
    </AuthShell>
  );
}
