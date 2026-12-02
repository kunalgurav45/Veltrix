import { useState } from "react";
import AuthShell from "./AuthShell.jsx";
import { AuthButton, AuthField, AuthNotice } from "./AuthUi.jsx";
import { SCREENS, authErrorMessage, normalizeEmail, validateEmail } from "./authLogic.js";
import { useAuth } from "./authContext.js";

/** Email + password sign-in with inline validation and server error messages. */
export default function LoginScreen({ go, email: initialEmail = "", flash = "" }) {
  const { api, signedIn } = useAuth();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const next = { email: validateEmail(email), password: password ? "" : "Enter your password." };
    setErrors(next);
    setFailure("");
    if (next.email || next.password) return;
    setBusy(true);
    try {
      const data = await api.login(normalizeEmail(email), password);
      signedIn(data.user);
    } catch (error) {
      setFailure(authErrorMessage(error));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <AuthShell screen={SCREENS.LOGIN} title="Sign in" subtitle="Welcome back. Enter your email and password to open the terminal."
      onBack={() => go(SCREENS.WELCOME)}
      footer={<p>New to Veltrix? <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.DETAILS)}>Open an account</button></p>}>
      <form className="vxAuth__form" onSubmit={submit} noValidate autoComplete="off">
        <AuthNotice tone="success">{flash}</AuthNotice>
        <AuthNotice tone="error">{failure}</AuthNotice>
        <AuthField label="Email" type="email" name="email" autoComplete="off" inputMode="email" placeholder="you@example.com"
          value={email} onChange={(event) => setEmail(event.target.value)} error={errors.email} autoFocus={!initialEmail} />
        <AuthField label="Password" name="password" type="password" revealable autoComplete="new-password" placeholder="Your password"
          value={password} onChange={(event) => setPassword(event.target.value)} error={errors.password} autoFocus={Boolean(initialEmail)} />
        <div className="vxAuth__row">
          <button type="button" className="vxAuth__link" onClick={() => go(SCREENS.FORGOT, { email })}>Forgot password?</button>
        </div>
        <AuthButton type="submit" busy={busy}>Sign in</AuthButton>
      </form>
    </AuthShell>
  );
}
