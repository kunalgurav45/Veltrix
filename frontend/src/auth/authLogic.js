// Pure helpers for the Veltrix auth flow: validation, formatting and error text.
// No React / DOM here so everything is unit-testable with `node --test`.

export const OTP_LENGTH = 6;
export const DEFAULT_DIAL_CODE = "+91";

export const SCREENS = Object.freeze({
  WELCOME: "welcome",
  LOGIN: "login",
  PHONE: "signup-phone",
  DETAILS: "signup-details",
  EMAIL_OTP: "signup-email-otp",
  FORGOT: "forgot-email",
  RESET: "forgot-reset",
});

const EMAIL_PATTERN = /^[^@\s]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,}$/;

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function validateEmail(value) {
  const email = normalizeEmail(value);
  if (!email) return "Enter your email address.";
  if (email.length > 254 || email.includes("..") || !EMAIL_PATTERN.test(email)) return "Enter a valid email address.";
  return "";
}

export function validateName(value) {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!name) return "Enter your full name.";
  if (name.length < 2) return "Name must be at least 2 characters.";
  if (name.length > 60) return "Name must be 60 characters or fewer.";
  return "";
}

/** "+91" / "91" / " + 91 " -> "+91"; anything that is not 1-4 digits falls back to "". */
export function normalizeDialCode(value) {
  const digits = String(value ?? "").replace(/\D/g, "").slice(0, 4);
  return digits ? `+${digits}` : "";
}

/** Combine dial code + local number into E.164. Returns { ok, e164, error }. */
export function buildMobile(dialCode, number) {
  const dial = normalizeDialCode(dialCode);
  const local = String(number ?? "").replace(/[\s\-().]/g, "");
  if (!dial) return { ok: false, e164: "", error: "Enter a country code, e.g. +91." };
  if (!local) return { ok: false, e164: "", error: "Enter your mobile number." };
  if (!/^\d+$/.test(local)) return { ok: false, e164: "", error: "Mobile number can only contain digits." };
  if (dial === "+91" && !/^[6-9]\d{9}$/.test(local)) {
    return { ok: false, e164: "", error: "Enter a valid 10-digit Indian mobile number." };
  }
  const e164 = `${dial}${local}`;
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) return { ok: false, e164: "", error: "Enter a valid mobile number." };
  return { ok: true, e164, error: "" };
}

export function passwordChecks(password) {
  const value = String(password ?? "");
  return [
    { key: "length", label: "8+ characters", ok: value.length >= 8 },
    { key: "letter", label: "A letter", ok: /[A-Za-z]/.test(value) },
    { key: "number", label: "A number", ok: /\d/.test(value) },
  ];
}

/** 0 (empty) .. 4 (strong): length bonus on top of the three required checks. */
export function passwordStrength(password) {
  const value = String(password ?? "");
  if (!value) return 0;
  const required = passwordChecks(value).filter((check) => check.ok).length;
  if (required < 3) return Math.min(1, required);
  let score = 2;
  if (value.length >= 12) score += 1;
  if (/[^A-Za-z0-9]/.test(value) && /[A-Z]/.test(value)) score += 1;
  return Math.min(4, score);
}

export const STRENGTH_LABELS = ["", "Weak", "Fair", "Good", "Strong"];

export function validatePassword(password, email = "") {
  const value = String(password ?? "");
  if (!value) return "Enter a password.";
  if (value.length < 8) return "Password must be at least 8 characters.";
  if (value.length > 128) return "Password must be 128 characters or fewer.";
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return "Password must include at least one letter and one number.";
  if (email && value.trim().toLowerCase() === normalizeEmail(email)) return "Password cannot be the same as your email.";
  return "";
}

export function sanitizeOtp(value) {
  return String(value ?? "").replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function validateOtp(value) {
  const code = sanitizeOtp(value);
  if (code.length === 0) return "Enter the 6-digit code.";
  if (code.length < OTP_LENGTH) return `The code has ${OTP_LENGTH} digits.`;
  return "";
}

export function maskEmail(email) {
  const [local = "", domain = ""] = normalizeEmail(email).split("@");
  if (!domain) return email;
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}${"•".repeat(Math.max(1, local.length - head.length))}@${domain}`;
}

export function maskMobile(e164) {
  const value = String(e164 ?? "");
  return value.length > 6 ? `${value.slice(0, 3)} ${"•".repeat(value.length - 7)}${value.slice(-4)}` : value;
}

/** 27 -> "0:27", 125 -> "2:05". */
export function formatCountdown(seconds) {
  const total = Math.max(0, Math.ceil(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function initialsOf(name) {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "V";
  return (parts[0][0] + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase();
}

export function firstName(name) {
  return String(name ?? "").trim().split(/\s+/)[0] || "trader";
}

const STATUS_FALLBACK = {
  400: "Please check the details you entered.",
  401: "Incorrect email or password.",
  403: "You don't have access to do that.",
  409: "An account with this email already exists. Sign in instead.",
  429: "Too many attempts. Please wait a moment and try again.",
  503: "We couldn't send the code right now. Please try again shortly.",
};

/** Friendly message for a failed API call; never leaks raw server internals. */
export function authErrorMessage(error) {
  if (!error) return "Something went wrong. Please try again.";
  if (error.code === "network") return error.message;
  if (error.message && error.status && error.status < 500) return error.message;
  if (error.message && error.status === 503) return error.message;
  return STATUS_FALLBACK[error.status] || "Something went wrong. Please try again.";
}

/**
 * Describe the local-development OTP helper for a send result, or null when it does not apply.
 * It only applies when the API says no real provider delivered the code (`delivery: "console"`).
 * The code itself is shown only if the API chose to echo it (dev mode), never otherwise.
 * `channel` is "sms" or "email". The UI also hides the helper entirely in production builds.
 */
export function devHelp(result, channel = "email", { unregisteredNote = false } = {}) {
  if (!result || result.delivery !== "console") return null;
  const via = channel === "sms" ? "SMS" : "email";
  const code = /^\d{6}$/.test(String(result.dev_otp ?? "")) ? String(result.dev_otp) : "";
  const note = unregisteredNote ? " If this email has no account, no code is generated." : "";
  return {
    code,
    text: code
      ? `Local dev: no ${via} provider is configured, so the API returned the code for you.${note}`
      : `Local dev: no ${via} provider is configured. Find the code in the terminal running the API (set VELTRIX_ENV=development to show it here).${note}`,
  };
}
