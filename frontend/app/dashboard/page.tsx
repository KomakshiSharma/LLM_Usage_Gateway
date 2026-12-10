import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getVerifiedSessionUser } from "@/lib/server-auth";
import { DashboardClient } from "./dashboard-client";
import styles from "./dashboard.module.css";

export const metadata: Metadata = {
  title: "Dashboard | LLM Usage Gateway",
  description:
    "Monitor LLM usage, costs, quotas, billing, and API keys for your tenant workspace.",
};

async function DashboardGate() {
  const { user } = await getVerifiedSessionUser();
  if (!user) {
    redirect("/login?next=/dashboard");
  }
  return <DashboardClient user={user} />;
}

function DashboardSkeleton() {
  return (
    <main className={styles.shell}>
      <div className={styles.container}>
        <div className={styles.panel} aria-busy="true">
          <h1 className={styles.brandTitle}>LLM Usage Gateway Dashboard</h1>
          <p className={styles.panelSubtitle}>Loading workspace session...</p>
        </div>
      </div>
    </main>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardGate />
    </Suspense>
  );
}
