import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  AuthUser,
  SESSION_COOKIE_NAME,
  USER_COOKIE_NAME,
} from "@/lib/auth";

export const BACKEND_API_URL = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS_PER_ACCOUNT = 5;
const MAX_ATTEMPTS_PER_IP = 15;
const REMEMBER_ME_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

interface AttemptRecord {
  timestamps: number[];
}

const attemptStore = new Map<string, AttemptRecord>();

function pruneTimestamps(timestamps: number[], now: number): number[] {
  return timestamps.filter((ts) => now - ts < WINDOW_MS);
}

function getRetryAfterSeconds(timestamps: number[], now: number): number {
  if (timestamps.length === 0) {
    return 0;
  }
  const oldest = timestamps[0];
  return Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
}

export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

export function checkLoginRateLimit(
  ip: string,
  email: string
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const ipKey = `ip:${ip}`;
  const accountKey = `acct:${ip}:${email}`;

  const ipTimestamps = pruneTimestamps(
    attemptStore.get(ipKey)?.timestamps ?? [],
    now
  );
  const acctTimestamps = pruneTimestamps(
    attemptStore.get(accountKey)?.timestamps ?? [],
    now
  );

  attemptStore.set(ipKey, { timestamps: ipTimestamps });
  attemptStore.set(accountKey, { timestamps: acctTimestamps });

  if (acctTimestamps.length >= MAX_ATTEMPTS_PER_ACCOUNT) {
    return {
      allowed: false,
      retryAfterSeconds: getRetryAfterSeconds(acctTimestamps, now),
    };
  }

  if (ipTimestamps.length >= MAX_ATTEMPTS_PER_IP) {
    return {
      allowed: false,
      retryAfterSeconds: getRetryAfterSeconds(ipTimestamps, now),
    };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLogin(ip: string, email: string): void {
  const now = Date.now();
  for (const key of [`ip:${ip}`, `acct:${ip}:${email}`]) {
    const existing = pruneTimestamps(
      attemptStore.get(key)?.timestamps ?? [],
      now
    );
    existing.push(now);
    attemptStore.set(key, { timestamps: existing });
  }
}

export function clearLoginRateLimit(ip: string, email: string): void {
  attemptStore.delete(`acct:${ip}:${email}`);
}

export function verifySameOrigin(request: NextRequest): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const host =
    request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }

  return true;
}

export function noStoreJson<T>(
  body: T,
  init?: ResponseInit
): NextResponse<T> {
  const response = NextResponse.json(body, init);
  response.headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, private"
  );
  response.headers.set("Pragma", "no-cache");
  return response;
}

export function setAuthCookies(
  response: NextResponse,
  accessToken: string,
  user: AuthUser,
  rememberMe: boolean
): void {
  const cookieBase = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    ...(rememberMe ? { maxAge: REMEMBER_ME_MAX_AGE_SECONDS } : {}),
  };

  response.cookies.set(SESSION_COOKIE_NAME, accessToken, cookieBase);
  response.cookies.set(
    USER_COOKIE_NAME,
    JSON.stringify({
      id: user.id,
      email: user.email,
      tenant_id: user.tenant_id,
    }),
    cookieBase
  );
}

export function clearAuthCookies(response: NextResponse): void {
  const clearOptions = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  };

  response.cookies.set(SESSION_COOKIE_NAME, "", clearOptions);
  response.cookies.set(USER_COOKIE_NAME, "", clearOptions);
}

export async function getVerifiedSessionUser(): Promise<{
  token: string | null;
  user: AuthUser | null;
}> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
  if (!token) {
    return { token: null, user: null };
  }

  try {
    const res = await fetch(`${BACKEND_API_URL}/api/v1/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (res.ok) {
      const payload = (await res.json()) as {
        success?: boolean;
        data?: AuthUser;
      };
      if (payload.success && payload.data?.id && payload.data?.email) {
        return { token, user: payload.data };
      }
    }
    if (res.status === 401 || res.status === 403) {
      return { token: null, user: null };
    }
  } catch {
    const rawUser = cookieStore.get(USER_COOKIE_NAME)?.value;
    if (rawUser) {
      try {
        const parsed = JSON.parse(rawUser) as Partial<AuthUser>;
        if (parsed.id && parsed.email && parsed.tenant_id) {
          return {
            token,
            user: {
              id: parsed.id,
              email: parsed.email,
              tenant_id: parsed.tenant_id,
            },
          };
        }
      } catch {
        return { token: null, user: null };
      }
    }
  }

  return { token: null, user: null };
}
