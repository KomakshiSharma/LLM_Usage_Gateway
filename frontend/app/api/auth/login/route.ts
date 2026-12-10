import { NextRequest } from "next/server";
import {
  AuthUser,
  normalizeEmail,
  validateLoginInput,
} from "@/lib/auth";
import {
  BACKEND_API_URL,
  checkLoginRateLimit,
  clearLoginRateLimit,
  getClientIp,
  noStoreJson,
  recordFailedLogin,
  setAuthCookies,
  verifySameOrigin,
} from "@/lib/server-auth";

interface LoginPayload {
  email?: unknown;
  password?: unknown;
  rememberMe?: unknown;
}

interface BackendLoginResponse {
  success?: boolean;
  message?: string;
  data?: {
    access_token?: string;
    token_type?: string;
    user?: AuthUser;
  };
  error?: {
    code?: string;
    message?: string;
  };
}

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Cross-origin authentication requests are not allowed.",
        },
      },
      { status: 403 }
    );
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Content-Type must be application/json.",
        },
      },
      { status: 415 }
    );
  }

  let body: LoginPayload;
  try {
    body = (await request.json()) as LoginPayload;
  } catch {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload.",
        },
      },
      { status: 400 }
    );
  }

  const email = typeof body.email === "string" ? body.email : "";
  const password = typeof body.password === "string" ? body.password : "";
  const rememberMe = Boolean(body.rememberMe);

  const validationErrors = validateLoginInput(email, password);
  if (Object.keys(validationErrors).length > 0) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please provide a valid email address and password.",
          fields: validationErrors,
        },
      },
      { status: 400 }
    );
  }

  const normalizedEmail = normalizeEmail(email);
  const clientIp = getClientIp(request);
  const rateLimit = checkLoginRateLimit(clientIp, normalizedEmail);

  if (!rateLimit.allowed) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: `Too many failed login attempts. Try again in ${rateLimit.retryAfterSeconds} seconds.`,
        },
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds),
        },
      }
    );
  }

  let backendResponse: Response;
  try {
    backendResponse = await fetch(`${BACKEND_API_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(clientIp !== "unknown" ? { "X-Forwarded-For": clientIp } : {}),
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
        remember_me: rememberMe,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "AUTH_SERVICE_UNAVAILABLE",
          message:
            "Authentication service is currently unreachable. Please try again shortly.",
        },
      },
      { status: 503 }
    );
  }

  let backendData: BackendLoginResponse | null = null;
  try {
    backendData = (await backendResponse.json()) as BackendLoginResponse;
  } catch {
    backendData = null;
  }

  if (backendResponse.status === 401 || backendResponse.status === 403) {
    recordFailedLogin(clientIp, normalizedEmail);
    return noStoreJson(
      {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid email or password.",
        },
      },
      { status: 401 }
    );
  }

  if (backendResponse.status === 429) {
    const retryAfter = backendResponse.headers.get("Retry-After") || "60";
    return noStoreJson(
      {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message:
            backendData?.error?.message ||
            "Too many login attempts. Please wait before trying again.",
        },
      },
      {
        status: 429,
        headers: { "Retry-After": retryAfter },
      }
    );
  }

  if (backendResponse.status === 400 || backendResponse.status === 422) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            backendData?.error?.message ||
            "Please check your email and password and try again.",
        },
      },
      { status: 400 }
    );
  }

  if (!backendResponse.ok) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "AUTH_SERVICE_UNAVAILABLE",
          message:
            "Authentication service is not available yet. Please try again later.",
        },
      },
      { status: 503 }
    );
  }

  const accessToken = backendData?.data?.access_token;
  const user = backendData?.data?.user;

  if (!backendData?.success || !accessToken || !user?.id || !user?.email) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "AUTH_SERVICE_UNAVAILABLE",
          message: "Received an invalid response from the authentication service.",
        },
      },
      { status: 502 }
    );
  }

  clearLoginRateLimit(clientIp, normalizedEmail);

  const response = noStoreJson(
    {
      success: true,
      message: backendData.message || "Login successful",
      data: {
        user: {
          id: user.id,
          email: user.email,
          tenant_id: user.tenant_id,
        },
      },
    },
    { status: 200 }
  );

  setAuthCookies(response, accessToken, user, rememberMe);
  return response;
}
