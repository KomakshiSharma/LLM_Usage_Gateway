import { Suspense } from "react";
import Link from "next/link";
import { getVerifiedSessionUser } from "@/lib/server-auth";
import { SignOutButton } from "./components/sign-out-button";
import styles from "./page.module.css";

async function GatewayWorkspace() {
  const { user } = await getVerifiedSessionUser();

  if (user) {
    return (
      <section className={styles.sessionPanel} aria-label="Authenticated workspace">
        <div className={styles.sessionHeader}>
          <div>
            <span className={styles.statusPill}>Authenticated Session</span>
            <h2 className={styles.sessionTitle}>Welcome, {user.email}</h2>
          </div>
          <div className={styles.ctas}>
            <Link className={styles.primary} href="/dashboard">
              Open Dashboard
            </Link>
            <SignOutButton />
          </div>
        </div>

        <dl className={styles.metaGrid}>
          <div className={styles.metaItem}>
            <dt>User ID</dt>
            <dd className={styles.code}>{user.id}</dd>
          </div>
          <div className={styles.metaItem}>
            <dt>Tenant ID</dt>
            <dd className={styles.code}>{user.tenant_id}</dd>
          </div>
          <div className={styles.metaItem}>
            <dt>Session Storage</dt>
            <dd>HTTP-only cookie + Redis revocation</dd>
          </div>
        </dl>
      </section>
    );
  }

  return (
    <div className={styles.ctas}>
      <Link className={styles.primary} href="/login">
        Sign in to Gateway
      </Link>
      <Link className={styles.secondary} href="/register">
        Create account
      </Link>
    </div>
  );
}

export default function Home() {
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <div className={styles.intro}>
          <span className={styles.eyebrow}>LLM Usage Gateway</span>
          <h1>Usage-based billing &amp; cost control for LLM apps.</h1>
          <p>
            Manage tenant authentication, token usage tracking, rate limits,
            quotas, and provider routing from one secure gateway.
          </p>
        </div>

        <Suspense
          fallback={
            <div className={styles.ctas}>
              <Link className={styles.primary} href="/login">
                Sign in to Gateway
              </Link>
            </div>
          }
        >
          <GatewayWorkspace />
        </Suspense>
      </main>
    </div>
  );
}
