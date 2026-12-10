import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import {
  BACKEND_API_URL,
  clearAuthCookies,
  noStoreJson,
  verifySameOrigin,
} from "@/lib/server-auth";

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Cross-origin logout requests are not allowed.",
        },
      },
      { status: 403 }
    );
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (token) {
    try {
      await fetch(`${BACKEND_API_URL}/api/v1/auth/logout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Clear local session cookies even if backend revocation is unreachable
    }
  }

  const response = noStoreJson({
    success: true,
    message: "Signed out successfully.",
  });
  clearAuthCookies(response);
  return response;
}
