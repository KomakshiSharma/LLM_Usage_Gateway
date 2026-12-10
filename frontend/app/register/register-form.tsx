"use client";

import {
  FormEvent,
  KeyboardEvent,
  useMemo,
  useState,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  RegisterValidationErrors,
  TENANT_NAME_MAX_LENGTH,
  normalizeEmail,
  sanitizeRedirectPath,
  validateEmail,
  validateRegisterInput,
  validateRegistrationPassword,
  validateTenantName,
} from "@/lib/auth";
import styles from "../login/login.module.css";

interface RegisterApiResponse {
  success?: boolean;
  message?: string;
  error?: {
    code?: string;
    message?: string;
    fields?: RegisterValidationErrors;
  };
}

export function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const redirectTarget = useMemo(
    () =>
      sanitizeRedirectPath(
        searchParams.get("next") ?? searchParams.get("redirect")
      ),
    [searchParams]
  );

  const [email, setEmail] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const [touched, setTouched] = useState({
    email: false,
    tenantName: false,
    password: false,
    confirmPassword: false,
  });
  const [fieldErrors, setFieldErrors] = useState<RegisterValidationErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const passwordChecks = useMemo(
    () => ({
      minLength: password.length >= PASSWORD_MIN_LENGTH,
      hasLetter: /[A-Za-z]/.test(password),
      hasNumber: /\d/.test(password),
      matches: Boolean(password) && confirmPassword === password,
    }),
    [password, confirmPassword]
  );

  function handleCapsLockCheck(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(event.getModifierState("CapsLock"));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    setTouched({
      email: true,
      tenantName: true,
      password: true,
      confirmPassword: true,
    });

    const errors = validateRegisterInput(
      email,
      password,
      confirmPassword,
      tenantName
    );
    setFieldErrors(errors);
    setFormError(null);

    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({
          email: normalizeEmail(email),
          password,
          confirmPassword,
          tenantName: tenantName.trim(),
          rememberMe,
        }),
      });

      let payload: RegisterApiResponse | null = null;
      try {
        payload = (await response.json()) as RegisterApiResponse;
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.success) {
        if (payload?.error?.fields) {
          setFieldErrors(payload.error.fields);
        }
        setFormError(
          payload?.error?.message ||
            "Unable to create your account right now. Please try again."
        );
        return;
      }

      setPassword("");
      setConfirmPassword("");
      router.replace(redirectTarget);
      router.refresh();
    } catch {
      setFormError(
        "Network error while contacting the server. Check your connection and try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className={styles.card}>
      <header className={styles.header}>
        <div className={styles.brandRow}>
          <span className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
            </span>
            LLM Usage Gateway
          </span>
          <span className={styles.envBadge}>New Tenant</span>
        </div>

        <h1 className={styles.title}>Create your account</h1>
        <p className={styles.subtitle}>
          Provision a tenant workspace to manage LLM API keys, quotas, and usage billing.
        </p>
      </header>

      {formError && (
        <div className={styles.alertError} role="alert" aria-live="assertive">
          <svg
            className={styles.alertIcon}
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="m15 9-6 6" />
            <path d="m9 9 6 6" />
          </svg>
          <span>{formError}</span>
        </div>
      )}

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-email">
            Work email
          </label>
          <input
            id="register-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={EMAIL_MAX_LENGTH}
            required
            disabled={isSubmitting}
            value={email}
            onChange={(e) => {
              const val = e.target.value;
              setEmail(val);
              setFormError(null);
              if (touched.email) {
                setFieldErrors((prev) => ({ ...prev, email: validateEmail(val) }));
              }
            }}
            onBlur={() => {
              setTouched((prev) => ({ ...prev, email: true }));
              setFieldErrors((prev) => ({ ...prev, email: validateEmail(email) }));
            }}
            placeholder="you@company.com"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={
              fieldErrors.email ? "register-email-error" : undefined
            }
            className={`${styles.input} ${
              fieldErrors.email ? styles.inputError : ""
            }`}
          />
          {fieldErrors.email && (
            <p id="register-email-error" className={styles.fieldError}>
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-tenant">
            Workspace / organization name (optional)
          </label>
          <input
            id="register-tenant"
            name="tenantName"
            type="text"
            autoComplete="organization"
            maxLength={TENANT_NAME_MAX_LENGTH}
            disabled={isSubmitting}
            value={tenantName}
            onChange={(e) => {
              const val = e.target.value;
              setTenantName(val);
              setFormError(null);
              if (touched.tenantName) {
                setFieldErrors((prev) => ({
                  ...prev,
                  tenantName: validateTenantName(val),
                }));
              }
            }}
            onBlur={() => {
              setTouched((prev) => ({ ...prev, tenantName: true }));
              setFieldErrors((prev) => ({
                ...prev,
                tenantName: validateTenantName(tenantName),
              }));
            }}
            placeholder="Acme AI Engineering"
            aria-invalid={Boolean(fieldErrors.tenantName)}
            aria-describedby={
              fieldErrors.tenantName ? "register-tenant-error" : undefined
            }
            className={`${styles.input} ${
              fieldErrors.tenantName ? styles.inputError : ""
            }`}
          />
          {fieldErrors.tenantName && (
            <p id="register-tenant-error" className={styles.fieldError}>
              {fieldErrors.tenantName}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-password">
            Password
          </label>
          <div className={styles.inputWrapper}>
            <input
              id="register-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX_LENGTH}
              required
              disabled={isSubmitting}
              value={password}
              onChange={(e) => {
                const val = e.target.value;
                setPassword(val);
                setFormError(null);
                if (touched.password) {
                  setFieldErrors((prev) => ({
                    ...prev,
                    password: validateRegistrationPassword(val),
                  }));
                }
                if (touched.confirmPassword) {
                  setFieldErrors((prev) => ({
                    ...prev,
                    confirmPassword:
                      confirmPassword !== val ? "Passwords do not match." : undefined,
                  }));
                }
              }}
              onKeyDown={handleCapsLockCheck}
              onKeyUp={handleCapsLockCheck}
              onBlur={() => {
                setCapsLockOn(false);
                setTouched((prev) => ({ ...prev, password: true }));
                setFieldErrors((prev) => ({
                  ...prev,
                  password: validateRegistrationPassword(password),
                }));
              }}
              placeholder="At least 8 characters"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                fieldErrors.password ? "register-password-error" : undefined
              }
              className={`${styles.input} ${styles.inputWithAddon} ${
                fieldErrors.password ? styles.inputError : ""
              }`}
            />
            <button
              type="button"
              className={styles.toggleButton}
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              disabled={isSubmitting}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
          {fieldErrors.password && (
            <p id="register-password-error" className={styles.fieldError}>
              {fieldErrors.password}
            </p>
          )}

          {capsLockOn && (
            <div className={styles.capsWarning} role="status">
              <span>Caps Lock is on</span>
            </div>
          )}

          <ul className={styles.requirementsList} aria-label="Password requirements">
            <li className={styles.requirementItem}>
              <span
                className={`${styles.requirementDot} ${
                  passwordChecks.minLength ? styles.requirementDotMet : ""
                }`}
                aria-hidden="true"
              />
              <span>8+ characters</span>
            </li>
            <li className={styles.requirementItem}>
              <span
                className={`${styles.requirementDot} ${
                  passwordChecks.hasLetter ? styles.requirementDotMet : ""
                }`}
                aria-hidden="true"
              />
              <span>At least 1 letter</span>
            </li>
            <li className={styles.requirementItem}>
              <span
                className={`${styles.requirementDot} ${
                  passwordChecks.hasNumber ? styles.requirementDotMet : ""
                }`}
                aria-hidden="true"
              />
              <span>At least 1 number</span>
            </li>
            <li className={styles.requirementItem}>
              <span
                className={`${styles.requirementDot} ${
                  passwordChecks.matches ? styles.requirementDotMet : ""
                }`}
                aria-hidden="true"
              />
              <span>Passwords match</span>
            </li>
          </ul>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor="register-confirm-password">
            Confirm password
          </label>
          <input
            id="register-confirm-password"
            name="confirmPassword"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            maxLength={PASSWORD_MAX_LENGTH}
            required
            disabled={isSubmitting}
            value={confirmPassword}
            onChange={(e) => {
              const val = e.target.value;
              setConfirmPassword(val);
              setFormError(null);
              if (touched.confirmPassword) {
                setFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword:
                    val !== password ? "Passwords do not match." : undefined,
                }));
              }
            }}
            onBlur={() => {
              setTouched((prev) => ({ ...prev, confirmPassword: true }));
              setFieldErrors((prev) => ({
                ...prev,
                confirmPassword:
                  confirmPassword !== password
                    ? "Passwords do not match."
                    : undefined,
              }));
            }}
            placeholder="Re-enter your password"
            aria-invalid={Boolean(fieldErrors.confirmPassword)}
            aria-describedby={
              fieldErrors.confirmPassword
                ? "register-confirm-password-error"
                : undefined
            }
            className={`${styles.input} ${
              fieldErrors.confirmPassword ? styles.inputError : ""
            }`}
          />
          {fieldErrors.confirmPassword && (
            <p id="register-confirm-password-error" className={styles.fieldError}>
              {fieldErrors.confirmPassword}
            </p>
          )}
        </div>

        <label className={styles.checkboxRow}>
          <input
            type="checkbox"
            className={styles.checkbox}
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            disabled={isSubmitting}
          />
          <span>Keep me signed in on this device for 7 days</span>
        </label>

        <button
          type="submit"
          className={styles.submitButton}
          disabled={isSubmitting}
          aria-busy={isSubmitting}
        >
          {isSubmitting && <span className={styles.spinner} aria-hidden="true" />}
          {isSubmitting ? "Creating account..." : "Create account"}
        </button>
      </form>

      <footer className={styles.footer}>
        <div className={styles.securityNote}>
          <span>
            Passwords are hashed with scrypt · Sessions stored in HTTP-only cookies
          </span>
        </div>

        <div className={styles.footerLinks}>
          <span>
            Already registered?{" "}
            <Link
              href={
                redirectTarget !== "/"
                  ? `/login?next=${encodeURIComponent(redirectTarget)}`
                  : "/login"
              }
              className={styles.footerLink}
            >
              Sign in
            </Link>
          </span>
          <Link href="/" className={styles.footerLink}>
            Home
          </Link>
        </div>
      </footer>
    </div>
  );
}
