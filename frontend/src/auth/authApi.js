// Thin client for the Veltrix /auth API. Pure (the fetch implementation is injected),
// so it can be tested in Node without a browser or a running server.

export class AuthApiError extends Error {
  constructor(message, { status = 0, code = "", retryAfter = 0 } = {}) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function detailMessage(detail) {
  if (typeof detail === "string") return detail;
  // FastAPI validation errors (422) arrive as a list of { msg } objects.
  if (Array.isArray(detail) && detail.length) return "Please check the details you entered.";
  return "";
}

export function createAuthApi({ base, fetchImpl } = {}) {
  const root = String(base ?? "").replace(/\/$/, "");
  const doFetch = fetchImpl || ((...args) => fetch(...args));

  async function call(method, path, body) {
    let response;
    try {
      response = await doFetch(`${root}/auth${path}`, {
        method,
        credentials: "include", // the session lives in an HttpOnly cookie
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new AuthApiError("Can't reach the Veltrix server. Check your connection and try again.", { code: "network" });
    }
    let data = null;
    try { data = await response.json(); } catch { /* empty or non-JSON body */ }
    if (!response.ok) {
      throw new AuthApiError(detailMessage(data?.detail), {
        status: response.status, code: data?.code || "", retryAfter: Number(data?.retry_after) || 0,
      });
    }
    return data ?? {};
  }

  return {
    session: () => call("GET", "/session"),
    logout: () => call("POST", "/logout"),
    login: (email, password) => call("POST", "/login", { email, password }),
    sendPhoneOtp: (phone) => call("POST", "/signup/phone/send", { phone }),
    verifyPhoneOtp: (phone, otp) => call("POST", "/signup/phone/verify", { phone, otp }),
    startSignup: ({ phoneToken, name, email, password }) =>
      call("POST", "/signup/start", { phone_token: phoneToken, name, email, password }),
    resendSignupOtp: (email) => call("POST", "/signup/resend", { email }),
    verifySignup: (email, otp) => call("POST", "/signup/verify", { email, otp }),
    forgotPassword: (email) => call("POST", "/password/forgot", { email }),
    resetPassword: (email, otp, newPassword) => call("POST", "/password/reset", { email, otp, new_password: newPassword }),
  };
}
