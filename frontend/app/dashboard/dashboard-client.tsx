"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthUser } from "@/lib/auth";
import styles from "./dashboard.module.css";

interface AnalyticsOverview {
  total_requests: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  total_cost: number;
  monthly_quota: number;
  remaining_quota: number;
  currency: string;
}

interface QuotaInfo {
  monthly_budget: number;
  used_amount: number;
  remaining_quota: number;
  rate_limit_rpm: number;
  currency: string;
  updated_at: string;
}

interface BillingSummary {
  tenant_id: string;
  current_period_spend: number;
  monthly_budget: number;
  remaining_credit: number;
  total_requests: number;
  currency: string;
  period_start: string;
  period_end: string;
}

interface InvoiceItem {
  id: string;
  period: string;
  amount: number;
  currency: string;
  status: string;
  issued_at: string;
}

interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

interface UsageItem {
  id: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost: number;
  currency: string;
  status: string;
  created_at: string;
}

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: {
    code?: string;
    message?: string;
  };
}

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(4)}`;
}

function formatDate(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
}

export function DashboardClient({ user }: { user: AuthUser }) {
  const router = useRouter();

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [usage, setUsage] = useState<UsageItem[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newKeyName, setNewKeyName] = useState("");
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const fetchGateway = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(`/api/gateway/${path}`, {
        credentials: "same-origin",
        ...init,
      });

      if (res.status === 401) {
        router.replace("/login?reason=session_expired");
        router.refresh();
        throw new Error("Session expired.");
      }

      const json = (await res.json()) as ApiEnvelope<T>;
      if (!res.ok || !json.success || json.data === undefined) {
        throw new Error(json.error?.message || "Gateway request failed.");
      }
      return json.data;
    },
    [router]
  );

  const fetchAllGatewayData = useCallback(async () => {
    const [ov, qt, bl, inv, keys, usg] = await Promise.all([
      fetchGateway<AnalyticsOverview>("analytics/overview"),
      fetchGateway<QuotaInfo>("quotas"),
      fetchGateway<BillingSummary>("billing"),
      fetchGateway<InvoiceItem[]>("billing/invoices"),
      fetchGateway<ApiKeyItem[]>("api-keys"),
      fetchGateway<UsageItem[]>("usage"),
    ]);
    return { ov, qt, bl, inv, keys, usg };
  }, [fetchGateway]);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const { ov, qt, bl, inv, keys, usg } = await fetchAllGatewayData();
      setOverview(ov);
      setQuota(qt);
      setBilling(bl);
      setInvoices(inv);
      setApiKeys(keys);
      setUsage(usg);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load dashboard data."
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchAllGatewayData]);

  useEffect(() => {
    let active = true;
    fetchAllGatewayData()
      .then(({ ov, qt, bl, inv, keys, usg }) => {
        if (!active) return;
        setOverview(ov);
        setQuota(qt);
        setBilling(bl);
        setInvoices(inv);
        setApiKeys(keys);
        setUsage(usg);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load dashboard data."
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAllGatewayData]);

  async function handleCreateKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = newKeyName.trim();
    if (!cleaned || isCreatingKey) {
      return;
    }

    setIsCreatingKey(true);
    setError(null);
    setCopiedSecret(false);

    try {
      const created = await fetchGateway<ApiKeyItem & { api_key: string }>(
        "api-keys",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: cleaned }),
        }
      );
      setRevealedSecret(created.api_key);
      setNewKeyName("");
      setApiKeys((prev) => [created, ...prev]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not generate API key."
      );
    } finally {
      setIsCreatingKey(false);
    }
  }

  async function handleRevokeKey(keyId: string) {
    if (revokingId) {
      return;
    }
    setRevokingId(keyId);
    setError(null);
    try {
      const updated = await fetchGateway<ApiKeyItem>(`api-keys/${keyId}`, {
        method: "DELETE",
      });
      setApiKeys((prev) =>
        prev.map((item) => (item.id === keyId ? updated : item))
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not revoke API key."
      );
    } finally {
      setRevokingId(null);
    }
  }

  async function handleCopySecret() {
    if (!revealedSecret) {
      return;
    }
    try {
      await navigator.clipboard.writeText(revealedSecret);
      setCopiedSecret(true);
    } catch {
      setCopiedSecret(false);
    }
  }

  async function handleSignOut() {
    if (isSigningOut) {
      return;
    }
    setIsSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      router.replace("/login?logged_out=1");
      router.refresh();
    }
  }

  const currency = overview?.currency || quota?.currency || "USD";

  return (
    <main className={styles.shell}>
      <div className={styles.container}>
        <header className={styles.topbar}>
          <div className={styles.brandGroup}>
            <span className={styles.brandMark} aria-hidden="true">
              <svg
                width="20"
                height="20"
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
            <div>
              <h1 className={styles.brandTitle}>LLM Usage Gateway Dashboard</h1>
              <div className={styles.brandMeta}>
                <span>{user.email}</span>
                <span className={styles.codePill}>{user.tenant_id}</span>
              </div>
            </div>
          </div>

          <div className={styles.topbarActions}>
            <Link href="/" className={styles.secondaryButton}>
              Home
            </Link>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void loadDashboard()}
              disabled={isLoading}
            >
              {isLoading ? "Refreshing..." : "Refresh"}
            </button>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => void handleSignOut()}
              disabled={isSigningOut}
            >
              {isSigningOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </header>

        {error && (
          <div className={styles.alertError} role="alert">
            {error}
          </div>
        )}

        {revealedSecret && (
          <div className={styles.secretBanner} role="status">
            <strong>
              New API key generated — copy it now. For security, it will not be
              shown again.
            </strong>
            <div className={styles.secretRow}>
              <code className={styles.secretCode}>{revealedSecret}</code>
              <div className={styles.topbarActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => void handleCopySecret()}
                >
                  {copiedSecret ? "Copied" : "Copy key"}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setRevealedSecret(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        <section className={styles.statsGrid} aria-label="Usage overview">
          <article className={styles.statCard}>
            <span className={styles.statLabel}>Total Requests</span>
            <strong className={styles.statValue}>
              {overview ? overview.total_requests.toLocaleString() : "—"}
            </strong>
            <span className={styles.statHint}>Gateway calls recorded</span>
          </article>

          <article className={styles.statCard}>
            <span className={styles.statLabel}>Total Tokens</span>
            <strong className={styles.statValue}>
              {overview ? overview.total_tokens.toLocaleString() : "—"}
            </strong>
            <span className={styles.statHint}>
              {overview
                ? `${overview.total_input_tokens.toLocaleString()} in / ${overview.total_output_tokens.toLocaleString()} out`
                : "Input & output tokens"}
            </span>
          </article>

          <article className={styles.statCard}>
            <span className={styles.statLabel}>Total Cost</span>
            <strong className={styles.statValue}>
              {overview ? formatMoney(overview.total_cost, currency) : "—"}
            </strong>
            <span className={styles.statHint}>Current billing period</span>
          </article>

          <article className={styles.statCard}>
            <span className={styles.statLabel}>Remaining Quota</span>
            <strong className={styles.statValue}>
              {overview ? formatMoney(overview.remaining_quota, currency) : "—"}
            </strong>
            <span className={styles.statHint}>
              {overview
                ? `of ${formatMoney(overview.monthly_quota, currency)} monthly limit`
                : "Monthly budget"}
            </span>
          </article>
        </section>

        <div className={styles.twoCol}>
          <section className={styles.panel} aria-label="Tenant API keys">
            <div className={styles.panelHeader}>
              <div>
                <h2 className={styles.panelTitle}>Gateway API Keys</h2>
                <p className={styles.panelSubtitle}>
                  Generate tenant keys for <code>/v1/chat/completions</code>{" "}
                  requests. Keys are hashed on the backend.
                </p>
              </div>
            </div>

            <form className={styles.inlineForm} onSubmit={handleCreateKey}>
              <input
                type="text"
                className={styles.input}
                placeholder="Key label (e.g. Production App)"
                maxLength={100}
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                disabled={isCreatingKey}
                aria-label="API key name"
                required
              />
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={isCreatingKey || !newKeyName.trim()}
              >
                {isCreatingKey ? "Generating..." : "Generate API key"}
              </button>
            </form>

            {apiKeys.length === 0 ? (
              <div className={styles.emptyState}>
                No API keys yet. Create your first gateway API key above.
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Prefix</th>
                      <th>Status</th>
                      <th>Created</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apiKeys.map((key) => (
                      <tr key={key.id}>
                        <td>
                          <strong>{key.name}</strong>
                        </td>
                        <td>
                          <code className={styles.codePill}>
                            {key.key_prefix}
                          </code>
                        </td>
                        <td>
                          <span
                            className={
                              key.is_active
                                ? styles.statusBadgeActive
                                : styles.statusBadgeRevoked
                            }
                          >
                            {key.is_active ? "Active" : "Revoked"}
                          </span>
                        </td>
                        <td>{formatDate(key.created_at)}</td>
                        <td>
                          {key.is_active ? (
                            <button
                              type="button"
                              className={styles.dangerButton}
                              disabled={revokingId === key.id}
                              onClick={() => void handleRevokeKey(key.id)}
                            >
                              {revokingId === key.id ? "Revoking..." : "Revoke"}
                            </button>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className={styles.panel} aria-label="Quotas and billing">
            <div>
              <h2 className={styles.panelTitle}>Quota &amp; Billing</h2>
              <p className={styles.panelSubtitle}>
                Live tenant budget, rate limit, and invoice status from
                PostgreSQL.
              </p>
            </div>

            <div className={styles.kvList}>
              <div className={styles.kvCard}>
                <span className={styles.kvLabel}>Monthly Budget</span>
                <span className={styles.kvValue}>
                  {quota ? formatMoney(quota.monthly_budget, currency) : "—"}
                </span>
              </div>
              <div className={styles.kvCard}>
                <span className={styles.kvLabel}>Rate Limit</span>
                <span className={styles.kvValue}>
                  {quota ? `${quota.rate_limit_rpm} req/min` : "—"}
                </span>
              </div>
              <div className={styles.kvCard}>
                <span className={styles.kvLabel}>Period Spend</span>
                <span className={styles.kvValue}>
                  {billing
                    ? formatMoney(billing.current_period_spend, currency)
                    : "—"}
                </span>
              </div>
              <div className={styles.kvCard}>
                <span className={styles.kvLabel}>Remaining Credit</span>
                <span className={styles.kvValue}>
                  {billing
                    ? formatMoney(billing.remaining_credit, currency)
                    : "—"}
                </span>
              </div>
            </div>

            <div>
              <h3 className={styles.panelSubtitle}>
                <strong>Invoices</strong>
              </h3>
              {invoices.length === 0 ? (
                <div className={styles.emptyState}>No invoices issued yet.</div>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Period</th>
                        <th>Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr key={inv.id}>
                          <td>
                            <code className={styles.codePill}>{inv.id}</code>
                          </td>
                          <td>{inv.period}</td>
                          <td>
                            {inv.currency} {inv.amount.toFixed(2)}
                          </td>
                          <td>
                            <span className={styles.statusBadgeActive}>
                              {inv.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>

        <section className={styles.panel} aria-label="Recent usage history">
          <div className={styles.panelHeader}>
            <div>
              <h2 className={styles.panelTitle}>Usage History</h2>
              <p className={styles.panelSubtitle}>
                Recent LLM gateway requests billed to your tenant.
              </p>
            </div>
          </div>

          {usage.length === 0 ? (
            <div className={styles.emptyState}>
              No LLM requests recorded yet for this tenant. Once requests flow
              through <code>POST /v1/chat/completions</code>, token counts and
              costs will appear here.
            </div>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Model</th>
                    <th>Input</th>
                    <th>Output</th>
                    <th>Cost</th>
                    <th>Status</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.map((item) => (
                    <tr key={item.id}>
                      <td>{item.provider}</td>
                      <td>
                        <code className={styles.codePill}>{item.model}</code>
                      </td>
                      <td>{item.input_tokens.toLocaleString()}</td>
                      <td>{item.output_tokens.toLocaleString()}</td>
                      <td>{formatMoney(item.cost, item.currency)}</td>
                      <td>
                        <span className={styles.statusBadgeActive}>
                          {item.status}
                        </span>
                      </td>
                      <td>{formatDate(item.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
