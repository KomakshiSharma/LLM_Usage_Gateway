import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  BACKEND_API_URL,
  clearAuthCookies,
  noStoreJson,
  verifySameOrigin,
} from "@/lib/server-auth";

const ALLOWED_GET_PATTERNS = [
  /^analytics\/overview$/,
  /^usage$/,
  /^usage\/[A-Za-z0-9_-]+$/,
  /^tenants$/,
  /^quotas$/,
  /^billing$/,
  /^billing\/invoices$/,
  /^api-keys$/,
];

const ALLOWED_POST_PATTERNS = [/^api-keys$/];
const ALLOWED_PATCH_PATTERNS = [/^quotas$/];
const ALLOWED_DELETE_PATTERNS = [/^api-keys\/[A-Za-z0-9_-]+$/];

function isAllowedPath(method: string, joinedPath: string): boolean {
  if (method === "GET") {
    return ALLOWED_GET_PATTERNS.some((re) => re.test(joinedPath));
  }
  if (method === "POST") {
    return ALLOWED_POST_PATTERNS.some((re) => re.test(joinedPath));
  }
  if (method === "PATCH") {
    return ALLOWED_PATCH_PATTERNS.some((re) => re.test(joinedPath));
  }
  if (method === "DELETE") {
    return ALLOWED_DELETE_PATTERNS.some((re) => re.test(joinedPath));
  }
  return false;
}

async function forwardGatewayRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  const joinedPath = path.join("/");

  if (!isAllowedPath(request.method, joinedPath)) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "NOT_FOUND",
          message: "Unsupported gateway endpoint.",
        },
      },
      { status: 404 }
    );
  }

  if (request.method !== "GET" && !verifySameOrigin(request)) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Cross-origin requests are not allowed.",
        },
      },
      { status: 403 }
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required.",
        },
      },
      { status: 401 }
    );
  }

  let bodyText: string | undefined;
  if (request.method === "POST" || request.method === "PATCH") {
    try {
      bodyText = await request.text();
    } catch {
      bodyText = undefined;
    }
  }

  let backendResponse: Response;
  try {
    backendResponse = await fetch(
      `${BACKEND_API_URL}/api/v1/${joinedPath}${request.nextUrl.search}`,
      {
        method: request.method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(bodyText !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(bodyText !== undefined ? { body: bodyText } : {}),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }
    );
  } catch {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "GATEWAY_UNAVAILABLE",
          message: "Backend gateway is currently unreachable.",
        },
      },
      { status: 503 }
    );
  }

  let payload: unknown;
  try {
    payload = await backendResponse.json();
  } catch {
    payload = {
      success: false,
      error: {
        code: "GATEWAY_ERROR",
        message: "Received an invalid response from the backend gateway.",
      },
    };
  }

  const response = noStoreJson(payload, { status: backendResponse.status });
  if (backendResponse.status === 401) {
    clearAuthCookies(response);
  }
  return response;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return forwardGatewayRequest(request, context);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return forwardGatewayRequest(request, context);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return forwardGatewayRequest(request, context);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return forwardGatewayRequest(request, context);
}
