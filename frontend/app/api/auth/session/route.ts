import { cookies } from "next/headers";
import {
  AuthUser,
  SESSION_COOKIE_NAME,
  USER_COOKIE_NAME,
} from "@/lib/auth";
import {
  BACKEND_API_URL,
  clearAuthCookies,
  noStoreJson,
} from "@/lib/server-auth";

interface BackendMeResponse {
  success?: boolean;
  data?: AuthUser;
}

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const rawUser = cookieStore.get(USER_COOKIE_NAME)?.value;

  if (!token) {
    return noStoreJson({
      success: true,
      data: {
        authenticated: false,
        user: null,
      },
    });
  }

  try {
    const backendResponse = await fetch(`${BACKEND_API_URL}/api/v1/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (backendResponse.status === 401 || backendResponse.status === 403) {
      const response = noStoreJson({
        success: true,
        data: {
          authenticated: false,
          user: null,
        },
      });
      clearAuthCookies(response);
      return response;
    }

    if (backendResponse.ok) {
      const payload = (await backendResponse.json()) as BackendMeResponse;
      if (payload.success && payload.data?.id && payload.data?.email) {
        return noStoreJson({
          success: true,
          data: {
            authenticated: true,
            user: {
              id: payload.data.id,
              email: payload.data.email,
              tenant_id: payload.data.tenant_id,
            },
          },
        });
      }
    }
  } catch {
    // Fall back to cookie user metadata if backend is temporarily unreachable
  }

  let user: AuthUser | null = null;
  if (rawUser) {
    try {
      const parsed = JSON.parse(rawUser) as Partial<AuthUser>;
      if (parsed.id && parsed.email && parsed.tenant_id) {
        user = {
          id: parsed.id,
          email: parsed.email,
          tenant_id: parsed.tenant_id,
        };
      }
    } catch {
      user = null;
    }
  }

  return noStoreJson({
    success: true,
    data: {
      authenticated: user !== null,
      user,
    },
  });
}
