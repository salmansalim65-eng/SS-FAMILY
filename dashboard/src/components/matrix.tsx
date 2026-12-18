"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MATRIX_COMPANIES, MATRIX_HEADS, type MatrixAmount, type MatrixColumn } from "@/lib/matrix-heads";
import { onDashboardRefresh } from "@/lib/refresh-event";
import { Section } from "./section";

const AUTO_REFRESH_MS = 5 * 60 * 1000;

/** Each company's column in the colour of its own project cards. */
const COMPANY_COLOR: Record<string, string> = {
  VISTA: "#175c49",
  MBL: "#0b80c8",
  SSA: "#1f7a2c",
  RMI: "#9c7a3c",
};

/** A tinted chip per currency, so Rs, US$, AED and SAR are told apart at a glance. */
const CURRENCY_COLOR: Record<string, string> = {
  Rs: "#15803d",
  "US$": "#2563eb",
  USD: "#2563eb",
  AED: "#d97706",
  SAR: "#7c3aed",
};

const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

function amountText(a: MatrixAmount) {
  // Rupees in lakh/crore grouping, the rest in thousands.
  return Math.round(a.value).toLocaleString(a.unit === "Rs" ? "en-IN" : "en-US");
}

function Amount({ a }: { a: MatrixAmount }) {
  const c = CURRENCY_COLOR[a.unit] ?? "#64748b";
  return (
    <div className="flex items-center justify-end gap-1.5 leading-6">
      {a.note && <span className="text-[11px] text-muted">{a.note}</span>}
      <span
        className="rounded-full px-1.5 text-[10.5px] font-bold tracking-wide"
        style={{ background: `color-mix(in srgb, ${c} 18%, transparent)` }}
      >
        {a.unit}
      </span>
      <span className={a.value < 0 ? "text-down" : undefined}>{amountText(a)}</span>
    </div>
  );
}

export function Matrix() {
  const [columns, setColumns] = useState<MatrixColumn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const res = await fetch("/api/matrix", { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setColumns(body.columns as MatrixColumn[]);
      setUpdatedAt(body.updatedAt ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, AUTO_REFRESH_MS);
    const off = onDashboardRefresh(refresh);
    return () => {
      clearInterval(t);
      off();
    };
  }, [refresh]);

  // The first row of a head (P&L this month) opens a group with a heavier line.
  const groupStart = (i: number) => i > 0 && MATRIX_HEADS[i - 1].label !== MATRIX_HEADS[i].label;
  const byCompany = Object.fromEntries((columns ?? []).map((c) => [c.company, c]));

  return (
    <Section
      title="Group matrix"
      action={
        <div className="flex items-center gap-2 text-sm text-muted">
          {updatedAt && <span>Updated {timeFmt.format(new Date(updatedAt))}</span>}
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-1.5 text-sm text-fg hover:bg-surface-2 disabled:opacity-60"
          >
            {loading ? "Loading…" : "↻ Refresh"}
          </button>
        </div>
      }
    >
      {error && <p className="text-sm text-down">Couldn&apos;t load the matrix: {error}</p>}
      <div className="overflow-x-auto rounded-2xl border-2 border-line bg-surface shadow-sm">
        <table className="w-full border-separate border-spacing-0 text-sm tabular-nums">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-slate-700 px-3 py-2.5 text-left font-semibold text-white">Head</th>
              {MATRIX_COMPANIES.map((co) => {
                const col = byCompany[co];
                return (
                  <th
                    key={co}
                    className="border-l border-white/30 px-3 py-2.5 text-center font-semibold tracking-wide text-white"
                    style={{ background: COMPANY_COLOR[co] ?? "#475569" }}
                    title={col?.error ?? undefined}
                  >
                    {co}
                    {col?.error && <span className="block text-[11px] font-normal opacity-90">not loaded</span>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {MATRIX_HEADS.map((h, i) => (
              <tr key={h.key}>
                <td
                  className={`sticky left-0 z-10 whitespace-nowrap px-3 py-2 font-semibold ${i % 2 ? "bg-surface-2" : "bg-surface"} ${
                    groupStart(i) ? "border-t-2 border-fg/25" : "border-t border-line"
                  }`}
                >
                  {(groupStart(i) || !h.period) && <span>{h.label}</span>}
                  {h.period && (
                    <span
                      className="ml-2 inline-block rounded-full px-2 text-[11px] font-semibold"
                      style={{
                        background: `color-mix(in srgb, ${h.period === "This month" ? "#0ea5e9" : "#64748b"} 20%, transparent)`,
                      }}
                    >
                      {h.period}
                    </span>
                  )}
                </td>
                {MATRIX_COMPANIES.map((co) => {
                  const list = byCompany[co]?.cells?.[h.key] ?? [];
                  const tint = COMPANY_COLOR[co] ?? "#475569";
                  return (
                    <td
                      key={co}
                      className={`whitespace-nowrap border-l border-line px-3 py-2 text-right ${
                        groupStart(i) ? "border-t-2 border-t-fg/25" : "border-t"
                      }`}
                      style={{ background: `color-mix(in srgb, ${tint} ${i % 2 ? 11 : 6}%, var(--surface))` }}
                    >
                      {list.length ? (
                        list.map((a, j) => <Amount key={j} a={a} />)
                      ) : (
                        <div className="text-center text-muted">{columns ? "—" : "…"}</div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Each company in its own currency. P&amp;L, Sale, Donation and Exp show this month and the financial year to
        date; the rest are balances today. A dash means the company doesn&apos;t keep that head.
      </p>
    </Section>
  );
}
