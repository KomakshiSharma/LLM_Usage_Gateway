import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "./login-form";
import styles from "./login.module.css";

export const metadata: Metadata = {
  title: "Sign In | LLM Usage Gateway",
  description:
    "Secure sign-in for the LLM Usage Gateway dashboard to manage tenants, quotas, API keys, and billing.",
};

function LoginCardSkeleton() {
  return (
    <div className={styles.card} aria-busy="true" aria-label="Loading login form">
      <div className={styles.header}>
        <span className={styles.brand}>LLM Usage Gateway</span>
        <h1 className={styles.title}>Sign in to your account</h1>
        <p className={styles.subtitle}>Loading authentication controls...</p>
      </div>
      <div className={styles.skeletonLine} />
      <div className={styles.skeletonLine} />
      <div className={styles.skeletonLine} />
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className={styles.shell}>
      <Suspense fallback={<LoginCardSkeleton />}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
