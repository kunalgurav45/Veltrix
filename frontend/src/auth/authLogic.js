// Pure helpers for the Veltrix auth flow: validation, formatting and error text.
// No React / DOM here so everything is unit-testable with `node --test`.

export const OTP_LENGTH = 6;

export const SCREENS = Object.freeze({
  WELCOME: "welcome",
  LOGIN: "login",
  DETAILS: "signup-details",
  EMAIL_OTP: "signup-email-otp",
  FORGOT: "forgot-email",
  FORGOT_SENT: "forgot-sent",
  RESET: "new-password", // only reachable through the e-mailed link (see parseResetHash)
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
  503: "We couldn't send the email right now. Please try again shortly.",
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
 * It only applies when the API says no real e-mail provider delivered the code (`delivery: "console"`).
 * The code itself is shown only if the API chose to echo it (dev mode), never otherwise.
 * The UI also hides the helper entirely in production builds.
 */
export function devHelp(result, { unregisteredNote = false } = {}) {
  if (!result || result.delivery !== "console") return null;
  const code = /^\d{6}$/.test(String(result.dev_otp ?? "")) ? String(result.dev_otp) : "";
  const note = unregisteredNote ? " If this email has no account, no code is generated." : "";
  return {
    code,
    text: code
      ? `Local dev: no email provider is configured, so the API returned the code for you.${note}`
      : `Local dev: no email provider is configured. Find the code in the terminal running the API (set VELTRIX_ENV=development to show it here).${note}`,
  };
}

// ---- password-reset link ---------------------------------------------------------------------------
// The API e-mails  <app url>/#reset-password?token=...&email=...  The token sits in the URL fragment so
// it is never sent to any server; the gate reads it once and removes it from the address bar.

export const RESET_ROUTE = "reset-password";

/**
 * Parse a location hash. Returns null when it is not a reset link at all, `{ email, token }` for a
 * well-formed one, and `{ email: "", token: "", invalid: true }` for a reset link that is damaged
 * (so the person sees "this link is invalid" instead of a silent Welcome card).
 */
export function parseResetHash(hash) {
  const raw = String(hash ?? "").replace(/^#/, "");
  const cut = raw.indexOf("?");
  const route = cut === -1 ? raw : raw.slice(0, cut);
  if (route !== RESET_ROUTE) return null;
  const params = new URLSearchParams(cut === -1 ? "" : raw.slice(cut + 1));
  const token = String(params.get("token") ?? "").trim();
  const email = normalizeEmail(params.get("email"));
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token) || validateEmail(email)) return { email: "", token: "", invalid: true };
  return { email, token };
}

/** Same as parseResetHash but for a full URL (the dev helper receives the whole link). */
export function parseResetLink(link) {
  try { return parseResetHash(new URL(String(link)).hash); } catch { return null; }
}

/** Dev helper for a forgot-password result: `{ link, text }` when the API echoed the link, else a console hint. */
export function devLinkHelp(result) {
  if (!result || result.delivery !== "console") return null;
  const link = parseResetLink(result.dev_reset_link) && !parseResetLink(result.dev_reset_link).invalid ? String(result.dev_reset_link) : "";
  return {
    link,
    text: link
      ? "Local dev: no email provider is configured, so the API returned the reset link for you. If this email has no account, no link is generated."
      : "Local dev: no email provider is configured. Find the reset link in the terminal running the API (set VELTRIX_ENV=development to show it here).",
  };
}
