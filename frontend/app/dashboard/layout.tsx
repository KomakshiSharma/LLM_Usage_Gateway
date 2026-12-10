import type { Metadata } from "next";
import { ReactNode, Suspense } from "react";
import { redirect } from "next/navigation";
import { getVerifiedSessionUser } from "@/lib/server-auth";
import { DashboardShell } from "./dashboard-shell";
import styles from "./dashboard.module.css";

export const metadata: Metadata = {
  title: "Dashboard | LLM Usage Gateway",
  description:
    "Monitor LLM usage, costs, quotas, billing, and API keys for your tenant workspace.",
};

async function DashboardAuthGate({ children }: { children: ReactNode }) {
  const { user } = await getVerifiedSessionUser();
  if (!user) {
    redirect("/login?next=/dashboard");
  }
  return <DashboardShell user={user}>{children}</DashboardShell>;
}

function DashboardLayoutSkeleton() {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar} aria-busy="true">
        <div className={styles.brandGroup}>
          <span className={styles.brandMark} aria-hidden="true" />
          <div>
            <div className={styles.brandTitle}>LLM Usage Gateway</div>
            <div className={styles.brandSubtitle}>Loading session...</div>
          </div>
        </div>
      </aside>
      <div className={styles.mainColumn}>
        <header className={styles.topbar}>
          <h1 className={styles.pageHeading}>Dashboard</h1>
        </header>
        <main className={styles.content}>
          <div className={styles.panel}>
            <p className={styles.panelSubtitle}>Loading workspace session...</p>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<DashboardLayoutSkeleton />}>
      <DashboardAuthGate>{children}</DashboardAuthGate>
    </Suspense>
  );
}
