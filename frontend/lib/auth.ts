export const SESSION_COOKIE_NAME = "llm_gateway_session";
export const USER_COOKIE_NAME = "llm_gateway_user";
export const DEFAULT_POST_LOGIN_PATH = "/dashboard";

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const TENANT_NAME_MAX_LENGTH = 120;

export interface AuthUser {
  id: string;
  email: string;
  tenant_id: string;
}

export interface ValidationErrors {
  email?: string;
  password?: string;
}

export interface RegisterValidationErrors extends ValidationErrors {
  confirmPassword?: string;
  tenantName?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateEmail(email: string): string | undefined {
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return "Email address is required.";
  }
  if (normalized.length > EMAIL_MAX_LENGTH) {
    return `Email address must be ${EMAIL_MAX_LENGTH} characters or fewer.`;
  }
  if (!EMAIL_REGEX.test(normalized)) {
    return "Enter a valid email address.";
  }
  return undefined;
}

export function validatePassword(password: string): string | undefined {
  if (!password) {
    return "Password is required.";
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  }
  return undefined;
}

export function validateRegistrationPassword(
  password: string
): string | undefined {
  const baseError = validatePassword(password);
  if (baseError) {
    return baseError;
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  return undefined;
}

export function validateTenantName(tenantName: string): string | undefined {
  const trimmed = tenantName.trim();
  if (trimmed.length > TENANT_NAME_MAX_LENGTH) {
    return `Workspace name must be ${TENANT_NAME_MAX_LENGTH} characters or fewer.`;
  }
  return undefined;
}

export function validateLoginInput(
  email: string,
  password: string
): ValidationErrors {
  const errors: ValidationErrors = {};
  const emailError = validateEmail(email);
  const passwordError = validatePassword(password);

  if (emailError) {
    errors.email = emailError;
  }
  if (passwordError) {
    errors.password = passwordError;
  }

  return errors;
}

export function validateRegisterInput(
  email: string,
  password: string,
  confirmPassword: string,
  tenantName: string
): RegisterValidationErrors {
  const errors: RegisterValidationErrors = {};
  const emailError = validateEmail(email);
  const passwordError = validateRegistrationPassword(password);
  const tenantError = validateTenantName(tenantName);

  if (emailError) {
    errors.email = emailError;
  }
  if (passwordError) {
    errors.password = passwordError;
  }
  if (confirmPassword !== password) {
    errors.confirmPassword = "Passwords do not match.";
  }
  if (tenantError) {
    errors.tenantName = tenantError;
  }

  return errors;
}

/**
 * Prevents open-redirect vulnerabilities by allowing only relative app paths
 * (single leading slash, no protocol/host/backslash/control characters, no /login loop).
 */
export function sanitizeRedirectPath(
  rawPath: string | null | undefined,
  fallback: string = DEFAULT_POST_LOGIN_PATH
): string {
  if (!rawPath) {
    return fallback;
  }

  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") {
      return fallback;
    }
    if (parsed.pathname === "/login" || parsed.pathname === "/register") {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
