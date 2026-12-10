"use client";

import {
  FormEvent,
  KeyboardEvent,
  useEffect,
  useMemo,
  useState,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  ValidationErrors,
  normalizeEmail,
  sanitizeRedirectPath,
  validateEmail,
  validateLoginInput,
  validatePassword,
} from "@/lib/auth";
import styles from "./login.module.css";

interface LoginApiResponse {
  success?: boolean;
  message?: string;
  error?: {
    code?: string;
    message?: string;
    fields?: ValidationErrors;
  };
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const redirectTarget = useMemo(
    () =>
      sanitizeRedirectPath(
        searchParams.get("next") ?? searchParams.get("redirect")
      ),
    [searchParams]
  );

  const statusNotice = useMemo(() => {
    const reason = searchParams.get("reason");
    if (reason === "session_expired") {
      return "Your session expired. Sign in again to continue.";
    }
    if (searchParams.get("logged_out") === "1") {
      return "You have been signed out securely.";
    }
    return null;
  }, [searchParams]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [showRecoveryHint, setShowRecoveryHint] = useState(false);

  const [touched, setTouched] = useState<{ email: boolean; password: boolean }>(
    { email: false, password: false }
  );
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  function handleEmailChange(value: string) {
    setEmail(value);
    setFormError(null);
    if (touched.email) {
      setFieldErrors((prev) => ({
        ...prev,
        email: validateEmail(value),
      }));
    }
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    setFormError(null);
    if (touched.password) {
      setFieldErrors((prev) => ({
        ...prev,
        password: validatePassword(value),
      }));
    }
  }

  function handleCapsLockCheck(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(event.getModifierState("CapsLock"));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || cooldownSeconds > 0) {
      return;
    }

    setTouched({ email: true, password: true });
    const errors = validateLoginInput(email, password);
    setFieldErrors(errors);
    setFormError(null);

    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        credentials: "same-origin",
        body: JSON.stringify({
          email: normalizeEmail(email),
          password,
          rememberMe,
        }),
      });

      let payload: LoginApiResponse | null = null;
      try {
        payload = (await response.json()) as LoginApiResponse;
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.success) {
        if (response.status === 429) {
          const retryHeader = Number.parseInt(
            response.headers.get("Retry-After") || "60",
            10
          );
          const waitSeconds =
            Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 60;
          setCooldownSeconds(waitSeconds);
        }

        if (payload?.error?.fields) {
          setFieldErrors(payload.error.fields);
        }

        setFormError(
          payload?.error?.message ||
            "Unable to sign in right now. Please try again."
        );
        return;
      }

      setPassword("");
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

  const isDisabled = isSubmitting || cooldownSeconds > 0;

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
          <span className={styles.envBadge}>Portal Auth</span>
        </div>

        <h1 className={styles.title}>Sign in to your account</h1>
        <p className={styles.subtitle}>
          Manage tenant API keys, rate limits, usage quotas, and billing.
        </p>
      </header>

      {statusNotice && !formError && (
        <div className={styles.alertInfo} role="status" aria-live="polite">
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
            <path d="M12 16v-4" />
            <path d="M12 8h.01" />
          </svg>
          <span>{statusNotice}</span>
        </div>
      )}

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
          <label className={styles.label} htmlFor="login-email">
            Work email
          </label>
          <input
            id="login-email"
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
            onChange={(e) => handleEmailChange(e.target.value)}
            onBlur={() => {
              setTouched((prev) => ({ ...prev, email: true }));
              setFieldErrors((prev) => ({
                ...prev,
                email: validateEmail(email),
              }));
            }}
            placeholder="you@company.com"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={
              fieldErrors.email ? "login-email-error" : undefined
            }
            className={`${styles.input} ${
              fieldErrors.email ? styles.inputError : ""
            }`}
          />
          {fieldErrors.email && (
            <p id="login-email-error" className={styles.fieldError}>
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <div className={styles.labelRow}>
            <label className={styles.label} htmlFor="login-password">
              Password
            </label>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setShowRecoveryHint((prev) => !prev)}
              aria-expanded={showRecoveryHint}
            >
              Forgot password?
            </button>
          </div>

          <div className={styles.inputWrapper}>
            <input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              maxLength={PASSWORD_MAX_LENGTH}
              required
              disabled={isSubmitting}
              value={password}
              onChange={(e) => handlePasswordChange(e.target.value)}
              onKeyDown={handleCapsLockCheck}
              onKeyUp={handleCapsLockCheck}
              onBlur={() => {
                setCapsLockOn(false);
                setTouched((prev) => ({ ...prev, password: true }));
                setFieldErrors((prev) => ({
                  ...prev,
                  password: validatePassword(password),
                }));
              }}
              placeholder="Enter your password"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={
                fieldErrors.password ? "login-password-error" : undefined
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
              {showPassword ? (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                  <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                  <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                  <line x1="2" x2="22" y1="2" y2="22" />
                </svg>
              ) : (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>

          {fieldErrors.password && (
            <p id="login-password-error" className={styles.fieldError}>
              {fieldErrors.password}
            </p>
          )}

          {capsLockOn && (
            <div className={styles.capsWarning} role="status">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
                <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              </svg>
              <span>Caps Lock is on</span>
            </div>
          )}

          {showRecoveryHint && (
            <div className={styles.recoveryPanel}>
              Password resets are issued through your tenant administrator or
              the upcoming recovery endpoint. Contact your workspace owner if
              you are locked out.
            </div>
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
          disabled={isDisabled}
          aria-busy={isSubmitting}
        >
          {isSubmitting && <span className={styles.spinner} aria-hidden="true" />}
          {isSubmitting
            ? "Signing in..."
            : cooldownSeconds > 0
              ? `Try again in ${cooldownSeconds}s`
              : "Sign in"}
        </button>
      </form>

      <footer className={styles.footer}>
        <div className={styles.securityNote}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>
            HTTP-only session cookies · Same-origin CSRF check · Rate-limited
          </span>
        </div>

        <div className={styles.footerLinks}>
          <span>
            New to the gateway?{" "}
            <Link
              href={
                redirectTarget !== "/"
                  ? `/register?next=${encodeURIComponent(redirectTarget)}`
                  : "/register"
              }
              className={styles.footerLink}
            >
              Create an account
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
