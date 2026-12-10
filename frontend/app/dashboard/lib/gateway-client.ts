"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";

export interface AnalyticsOverview {
  total_requests: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  total_cost: number;
  monthly_quota: number;
  remaining_quota: number;
  currency: string;
}

export interface QuotaInfo {
  monthly_budget: number;
  used_amount: number;
  remaining_quota: number;
  rate_limit_rpm: number;
  currency: string;
  updated_at: string;
}

export interface BillingSummary {
  tenant_id: string;
  current_period_spend: number;
  monthly_budget: number;
  remaining_credit: number;
  total_requests: number;
  currency: string;
  period_start: string;
  period_end: string;
}

export interface InvoiceItem {
  id: string;
  period: string;
  amount: number;
  currency: string;
  status: string;
  issued_at: string;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface UsageItem {
  id: string;
  tenant_id: string;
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

export interface TenantInfo {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string | null;
}

interface ApiEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: {
    code?: string;
    message?: string;
  };
}

export function formatMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(4)}`;
}

export function formatDate(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
}

export function useGatewayFetch() {
  const router = useRouter();

  return useCallback(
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
}
