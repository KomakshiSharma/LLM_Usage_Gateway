import type { Metadata } from "next";
import { Suspense } from "react";
import { RegisterForm } from "./register-form";
import styles from "../login/login.module.css";

export const metadata: Metadata = {
  title: "Create Account | LLM Usage Gateway",
  description:
    "Create an LLM Usage Gateway account and tenant workspace to manage API keys, quotas, and usage billing.",
};

function RegisterCardSkeleton() {
  return (
    <div
      className={styles.card}
      aria-busy="true"
      aria-label="Loading registration form"
    >
      <div className={styles.header}>
        <span className={styles.brand}>LLM Usage Gateway</span>
        <h1 className={styles.title}>Create your account</h1>
        <p className={styles.subtitle}>Loading registration form...</p>
      </div>
      <div className={styles.skeletonLine} />
      <div className={styles.skeletonLine} />
      <div className={styles.skeletonLine} />
    </div>
  );
}

export default function RegisterPage() {
  return (
    <main className={styles.shell}>
      <Suspense fallback={<RegisterCardSkeleton />}>
        <RegisterForm />
      </Suspense>
    </main>
  );
}
