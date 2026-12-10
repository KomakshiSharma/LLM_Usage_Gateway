"use client";

import { useEffect, useState } from "react";
import { BarChart } from "@/components/charts/BarChart";
import styles from "../dashboard.module.css";
import { formatDate, formatMoney, useGatewayFetch, type UsageItem } from "../lib/gateway-client";

export default function UsagePage() {
  const fetchGateway = useGatewayFetch();
  const [rows, setRows] = useState<UsageItem[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchGateway<UsageItem[]>("usage")
      .then(setRows)
      .catch((e: Error) => setError(e.message));
  }, [fetchGateway]);

  if (error) return <div className={styles.alertError} role="alert">{error}</div>;
  if (!rows) return <p className={styles.panelSubtitle}>Loading usage…</p>;
  if (rows.length === 0)
    return <div className={styles.emptyState}>No requests yet. Send one through /v1/chat/completions.</div>;

  const tokens = rows.reduce((sum, r) => sum + r.total_tokens, 0);
  const cost = rows.reduce((sum, r) => sum + r.cost, 0);
  const cards = [
    ["Recent requests", rows.length.toLocaleString()],
    ["Tokens", tokens.toLocaleString()],
    ["Cost", formatMoney(cost, rows[0].currency)],
  ];

  return (
    <>
      <section className={styles.statsGrid}>
        {cards.map(([name, value]) => (
          <article key={name} className={styles.statCard}>
            <span className={styles.statLabel}>{name}</span>
            <strong className={styles.statValue}>{value}</strong>
          </article>
        ))}
      </section>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Tokens per request, oldest to newest</h2>
        <BarChart label="Tokens per request" data={[...rows].reverse().map((r) => ({ name: r.model, value: r.total_tokens }))} />
      </section>
      <section className={styles.panel}>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr><th>Time</th><th>Model</th><th>Input</th><th>Output</th><th>Cost</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{formatDate(r.created_at)}</td>
                  <td>{r.model}</td>
                  <td>{r.input_tokens.toLocaleString()}</td>
                  <td>{r.output_tokens.toLocaleString()}</td>
                  <td>{formatMoney(r.cost, r.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
