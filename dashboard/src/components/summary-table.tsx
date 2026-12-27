"use client";

import { useEffect, useState } from "react";
import { formatAmount } from "@/lib/format";
import { SUMMARY_ROWS, type CardDetail, type CardResult, type SummaryRow } from "@/lib/types";

// One table across the companies (SS, 19/12/2026): a line per figure
// (Profit & loss, Sales, …), a column pair per company: Current (this month)
// and YTD. Balances (cash & bank, customer balances …) are as at today and
// span both. Figures come from the cards already loaded below; each card says
// which line it fills (summary_row, set in Settings → Report cards).

export type SummaryCard = { id: string; project: string; title: string; summary_row: SummaryRow | null; href?: string };
type Company = { key: string; name: string; header: string; accent: string };

const FLOW: SummaryRow[] = ["pnl", "sales", "expenses"];
const YTD = /\b(ytd|year\s*t\.?\s*d|year to date|this year)\b/i;
// "Last month" only on wide screens (SS, 25/12/2026): from 1680px wide the table, with the sidebar, still fits;
// on phones and small laptops the column is hidden and the table stays as before.
const WIDE = "(min-width: 1680px)";

/** True while the window is at least 1680px wide. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(WIDE);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
const LAST = /\b(last month|previous month|prev\.? month|last mo)\b/i;
const CURRENT = /\b(current|this month|net \(this month\))\b/i;

// Written exactly as the card writes it: its unit, its style (lakh / crore for Rs, full figures otherwise) and Dr / Cr.
const fmt = (v: number | null | undefined, d?: CardDetail, suffix?: string) =>
  v == null ? "—" : formatAmount(v, d?.style ?? "full", d?.unit, suffix);

/** This month and year-to-date figures of a card, read from its columns, then its rows. */
function figures(r: CardResult | undefined) {
  const d = r?.detail;
  const cols = d?.columns ?? [];
  const rows = d?.rows ?? [];
  const pick = (re: RegExp) => cols.find((c) => re.test(c.label)) ?? rows.find((x) => re.test(x.label));
  // This month: the card's "Current" column if it has columns, else its big figure (cards show this month big).
  const cur = cols.find((c) => CURRENT.test(c.label));
  const ytd = pick(YTD);
  // Last month: the card's "Last month" column, else the figure the card compares with (last month's).
  const last = pick(LAST);
  return {
    last: last ? last.value : r?.previous ?? null,
    lastTone: last?.tone,
    lastSuffix: last ? last.suffix : d?.suffix,
    current: cur?.value ?? r?.value ?? null,
    currentTone: cur?.tone ?? d?.tone,
    currentSuffix: cur ? cur.suffix : d?.suffix,
    ytd: ytd?.value ?? null,
    ytdTone: ytd?.tone,
    ytdSuffix: ytd?.suffix,
  };
}

// (SS, 27/12/2026) every figure under Current (this month's, and the balances spanning it) green and bold;
// last month and YTD black. A figure below zero (a loss) stays red.
const currentCls = (v: number | null | undefined) => `font-bold ${v != null && v < 0 ? "text-down" : "text-up"}`;
const plainCls = (t?: "up" | "down") => (t === "down" ? "text-down" : "text-fg");

// (SS, 27/12/2026) Cash & bank also shows each bank and cash account under the total, where the card sends them
// (its `accounts`, else its rows).
const SPLIT = new Set(["SSA:cash_bank", "VISTA:cash_bank", "MBL:cash_bank", "RMI:cash_bank"]);
// (SS, 27/12/2026) highest balance first; a "Total" line the card sends (VISTA) goes last, after a line, stronger.
const TOTAL = /^\s*(grand\s+)?total\b/i;
const accountsOf = (d?: CardDetail) => {
  const all = d?.accounts ?? d?.rows ?? [];
  const lines = all.filter((x) => !TOTAL.test(x.label)).sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return [...lines, ...all.filter((x) => TOTAL.test(x.label)).map((x) => ({ ...x, total: true }))];
};

// (SS, 27/12/2026) Cash & bank, Profit & loss, Sales, then the balances, and Expenses as the very last line.
const ROW_ORDER: SummaryRow[] = ["cash_bank", "pnl", "sales", "receivables", "liabilities", "orders", "stock", "expenses"];
const rowRank = (k: SummaryRow) => (ROW_ORDER.indexOf(k) + 1 || ROW_ORDER.length + 1);

/** A light shade of the company's colour over its whole block of columns; a touch deeper on striped lines. */
const shade = (c: Company, striped = false) => ({ background: `color-mix(in srgb, ${c.accent} ${striped ? 11 : 6}%, var(--surface))` });

export function SummaryTable({
  companies,
  cards,
  results,
}: {
  companies: Company[];
  cards: SummaryCard[];
  results: Record<string, CardResult | undefined>;
}) {
  const wide = useWide();
  const span = wide ? 3 : 2;
  const used = companies.filter((c) => cards.some((k) => k.project === c.key && k.summary_row));
  const lines = SUMMARY_ROWS.filter((row) => cards.some((k) => k.summary_row === row.key)).sort((a, b) => rowRank(a.key) - rowRank(b.key));
  if (!used.length || !lines.length) return null;

  // (SS, 25/12/2026) thin light lines between every column and row, so each figure sits in its own cell
  const edge = (i: number) => (i < used.length - 1 ? "border-r border-r-white/40" : "");

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-sm">
      <table className="w-full border-separate border-spacing-0 text-xs leading-tight sm:text-[13px]">
        <thead>
          <tr>
            <th rowSpan={2} className="sticky left-0 z-10 border-b border-r border-line bg-surface-2 px-2.5 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wide text-muted">
              All companies
            </th>
            {used.map((c, i) => (
              <th
                key={c.key}
                colSpan={span}
                className={`px-2 py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-white ${edge(i)}`}
                style={{ background: c.header }}
              >
                {c.name}
              </th>
            ))}
          </tr>
          <tr>
            {used.map((c) => (
              <SubHeads key={c.key} wide={wide} style={shade(c, true)} />
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((row, n) => {
            const flow = FLOW.includes(row.key);
            // calm (SS, 24/12/2026): no colour per line, a light stripe on every other line, and a firmer line
            // where this month's figures end and today's balances begin
            const zebra = n % 2 ? "bg-surface-2" : "bg-surface";
            const striped = n % 2 === 1;
            const firstBalance = n > 0 && flow !== FLOW.includes(lines[n - 1].key);
            const top = firstBalance ? "border-t-2 border-t-line" : "";
            const cell = `whitespace-nowrap border-b border-r border-line last:border-r-0 px-1.5 py-1 text-center tabular-nums sm:px-2 ${top}`;
            return (
              <tr key={row.key}>
                <th className={`sticky left-0 z-10 whitespace-nowrap border-b border-r border-line px-2.5 py-1 text-left font-medium ${zebra} ${top}`}>
                  <span className="block">{row.label}</span>
                  <span className="block text-[10px] font-normal leading-none text-muted">{row.hint}</span>
                </th>
                {used.map((c) => {
                  const bg = shade(c, striped);
                  const list = cards.filter((k) => k.project === c.key && k.summary_row === row.key);
                  if (!list.length) {
                    return (
                      <td key={c.key} colSpan={span} className={`${cell} text-muted`} style={bg}>
                        ·
                      </td>
                    );
                  }
                  if (!flow) {
                    return (
                      <td key={c.key} colSpan={span} className={cell} style={bg}>
                        {list.map((k) => {
                          const r = results[k.id];
                          return (
                            <Cell key={k.id} href={k.href} title={k.title} label={list.length > 1 ? k.title : undefined}>
                              <span className={currentCls(r?.value)}>{r?.error ? "—" : fmt(r?.value, r?.detail, r?.detail?.suffix)}</span>
                              {!r?.error && SPLIT.has(`${c.key}:${row.key}`) && accountsOf(r?.detail).length > 0 && (
                                <span className="mt-0.5 block space-y-px text-[11px] leading-tight">
                                  {accountsOf(r?.detail).map((x, j) =>
                                    "total" in x ? (
                                      <span key={j} className="-mx-1 mt-1 flex justify-between gap-2 rounded-sm border-t-2 border-fg/40 bg-fg/10 px-1 py-0.5 font-bold text-fg">
                                        <span className="truncate">{x.label}</span>
                                        <span className={x.value != null && x.value < 0 ? "text-down" : ""}>{fmt(x.value, r!.detail, x.suffix)}</span>
                                      </span>
                                    ) : (
                                      <span key={j} className="flex justify-between gap-2">
                                        <span className="truncate text-muted">{x.label}</span>
                                        <span className={plainCls(x.value != null && x.value < 0 ? "down" : undefined)}>{fmt(x.value, r!.detail, x.suffix)}</span>
                                      </span>
                                    ),
                                  )}
                                </span>
                              )}
                            </Cell>
                          );
                        })}
                      </td>
                    );
                  }
                  const k = list[0];
                  const r = results[k.id];
                  const f = figures(r);
                  return [
                    wide && <td key={`${c.key}-l`} className={cell} style={bg}>
                      <Cell href={k.href} title={`${k.title} — last month`}>
                        <span className={plainCls(f.lastTone)}>{r?.error ? "—" : fmt(f.last, r?.detail, f.lastSuffix)}</span>
                      </Cell>
                    </td>,
                    <td key={`${c.key}-c`} className={cell} style={bg}>
                      <Cell href={k.href} title={`${k.title} — this month`}>
                        <span className={currentCls(f.current)}>{r?.error ? "—" : fmt(f.current, r?.detail, f.currentSuffix)}</span>
                      </Cell>
                    </td>,
                    <td key={`${c.key}-y`} className={cell} style={bg}>
                      <Cell href={k.href} title={`${k.title} — year to date`}>
                        <span className={plainCls(f.ytdTone)}>{r?.error ? "—" : fmt(f.ytd, r?.detail, f.ytdSuffix)}</span>
                      </Cell>
                    </td>,
                  ];
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SubHeads({ wide, style }: { wide: boolean; style: React.CSSProperties }) {
  return (
    <>
      {wide && (
        <th style={style} className="border-b border-r border-line px-2 py-0.5 text-center text-[10px] font-medium uppercase tracking-wide text-muted">
          Last month
        </th>
      )}
      <th style={style} className="border-b border-r border-line px-2 py-0.5 text-center text-[10px] font-semibold uppercase tracking-wide text-fg">
        Current
      </th>
      <th style={style} className="border-b border-r border-line px-2 py-0.5 text-center text-[10px] font-medium uppercase tracking-wide text-muted last:border-r-0">
        YTD
      </th>
    </>
  );
}

function Cell({ href, title, label, children }: { href?: string; title: string; label?: string; children: React.ReactNode }) {
  const body = (
    <>
      {label && <span className="block truncate text-[10px] text-muted">{label}</span>}
      {children}
    </>
  );
  return href ? (
    <a href={href} target={href.startsWith("web+") ? undefined : "_blank"} rel="noopener noreferrer" title={title} className="block rounded hover:underline">
      {body}
    </a>
  ) : (
    <span className="block" title={title}>
      {body}
    </span>
  );
}
