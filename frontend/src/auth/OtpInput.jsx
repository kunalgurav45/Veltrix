import { useEffect, useRef } from "react";
import { OTP_LENGTH, sanitizeOtp } from "./authLogic.js";

/** Six single-digit boxes with paste / autofill, backspace and arrow-key support. `value` is a digits-only string. */
export default function OtpInput({ value, onChange, label = "Verification code", invalid = false, disabled = false, autoFocus = false }) {
  const refs = useRef([]);
  const pendingFocus = useRef(null);
  const focusAt = (index) => refs.current[Math.max(0, Math.min(OTP_LENGTH - 1, index))]?.focus();

  // Move focus only after React has committed the new value; focusing inside the change handler
  // would fire onFocus against the previous (stale) value.
  useEffect(() => {
    if (pendingFocus.current === null) return;
    focusAt(pendingFocus.current);
    pendingFocus.current = null;
  });

  function commit(next, focusIndex) {
    if (next === value) { focusAt(focusIndex); return; }
    pendingFocus.current = focusIndex;
    onChange(next);
  }

  function handleChange(index, raw) {
    const clean = sanitizeOtp(raw);
    if (!clean) { commit(value.slice(0, index) + value.slice(index + 1), index); return; }
    const multi = clean.length > 1; // paste or one-time-code autofill
    commit(sanitizeOtp(value.slice(0, index) + clean + value.slice(multi ? index + clean.length : index + 1)), index + clean.length);
  }

  function handleKeyDown(index, event) {
    if (event.key === "Backspace" && !value[index]) { event.preventDefault(); commit(value.slice(0, Math.max(0, index - 1)), index - 1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); focusAt(index - 1); }
    else if (event.key === "ArrowRight") { event.preventDefault(); focusAt(index + 1); }
  }

  return (
    <div className={`vxAuth__otp${invalid ? " is-invalid" : ""}`} role="group" aria-label={label}>
      {Array.from({ length: OTP_LENGTH }, (_, index) => (
        <input key={index} ref={(node) => { refs.current[index] = node; }} className="vxAuth__otpBox"
          type="text" inputMode="numeric" pattern="[0-9]*" autoComplete={index === 0 ? "one-time-code" : "off"}
          aria-label={`${label}, digit ${index + 1} of ${OTP_LENGTH}`} aria-invalid={invalid || undefined}
          autoFocus={autoFocus && index === 0} disabled={disabled} value={value[index] ?? ""}
          onChange={(event) => handleChange(index, event.target.value)} onKeyDown={(event) => handleKeyDown(index, event)}
          onFocus={(event) => event.target.select()} />
      ))}
    </div>
  );
}
