import { NextRequest } from "next/server";
import {
  AuthUser,
  normalizeEmail,
  validateRegisterInput,
} from "@/lib/auth";
import {
  BACKEND_API_URL,
  checkLoginRateLimit,
  getClientIp,
  noStoreJson,
  recordFailedLogin,
  setAuthCookies,
  verifySameOrigin,
} from "@/lib/server-auth";

interface RegisterPayload {
  email?: unknown;
  password?: unknown;
  confirmPassword?: unknown;
  tenantName?: unknown;
  rememberMe?: unknown;
}

interface BackendAuthResponse {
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
          message: "Cross-origin registration requests are not allowed.",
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

  let body: RegisterPayload;
  try {
    body = (await request.json()) as RegisterPayload;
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
  const confirmPassword =
    typeof body.confirmPassword === "string" ? body.confirmPassword : password;
  const tenantName = typeof body.tenantName === "string" ? body.tenantName : "";
  const rememberMe = Boolean(body.rememberMe);

  const validationErrors = validateRegisterInput(
    email,
    password,
    confirmPassword,
    tenantName
  );
  if (Object.keys(validationErrors).length > 0) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Please review the highlighted registration fields.",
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
          message: `Too many attempts. Try again in ${rateLimit.retryAfterSeconds} seconds.`,
        },
      },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  let backendResponse: Response;
  try {
    backendResponse = await fetch(`${BACKEND_API_URL}/api/v1/auth/register`, {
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
        ...(tenantName.trim() ? { tenant_name: tenantName.trim() } : {}),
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
            "Registration service is currently unreachable. Please try again shortly.",
        },
      },
      { status: 503 }
    );
  }

  let backendData: BackendAuthResponse | null = null;
  try {
    backendData = (await backendResponse.json()) as BackendAuthResponse;
  } catch {
    backendData = null;
  }

  if (backendResponse.status === 409) {
    recordFailedLogin(clientIp, normalizedEmail);
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            backendData?.error?.message ||
            "An account with this email already exists.",
          fields: {
            email: "An account with this email already exists.",
          },
        },
      },
      { status: 409 }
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
            "Please check your registration details and try again.",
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
            "Registration service is temporarily unavailable. Please try again later.",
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
          message:
            "Received an invalid response from the registration service.",
        },
      },
      { status: 502 }
    );
  }

  const response = noStoreJson(
    {
      success: true,
      message: backendData.message || "Registration successful",
      data: {
        user: {
          id: user.id,
          email: user.email,
          tenant_id: user.tenant_id,
        },
      },
    },
    { status: 201 }
  );

  setAuthCookies(response, accessToken, user, rememberMe);
  return response;
}
