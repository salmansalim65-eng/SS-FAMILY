"use client";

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
  return {
    current: cur?.value ?? r?.value ?? null,
    currentTone: cur?.tone ?? d?.tone,
    currentSuffix: cur ? cur.suffix : d?.suffix,
    ytd: ytd?.value ?? null,
    ytdTone: ytd?.tone,
    ytdSuffix: ytd?.suffix,
  };
}

const toneCls = (t?: "up" | "down") => (t === "up" ? "text-up" : t === "down" ? "text-down" : "");

export function SummaryTable({
  companies,
  cards,
  results,
}: {
  companies: Company[];
  cards: SummaryCard[];
  results: Record<string, CardResult | undefined>;
}) {
  const used = companies.filter((c) => cards.some((k) => k.project === c.key && k.summary_row));
  const lines = SUMMARY_ROWS.filter((row) => cards.some((k) => k.summary_row === row.key));
  if (!used.length || !lines.length) return null;

  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-sm">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <thead>
          <tr>
            <th rowSpan={2} className="sticky left-0 z-10 border-b border-r border-line bg-surface-2 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted">
              All companies
            </th>
            {used.map((c) => (
              <th
                key={c.key}
                colSpan={2}
                className="border-b border-r border-white/30 px-3 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-white last:border-r-0"
                style={{ background: c.header }}
              >
                {c.name}
              </th>
            ))}
          </tr>
          <tr>
            {used.map((c) => (
              <SubHeads key={c.key} accent={c.accent} />
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((row, i) => {
            const flow = FLOW.includes(row.key);
            return (
              <tr key={row.key} className={i % 2 ? "bg-surface-2/60" : "bg-surface"}>
                <th className={`sticky left-0 z-10 border-b border-r border-line px-3 py-2 text-left align-top font-medium ${i % 2 ? "bg-surface-2" : "bg-surface"}`}>
                  <span className="block">{row.label}</span>
                  <span className="block text-[10px] font-normal text-muted">{row.hint}</span>
                </th>
                {used.map((c) => {
                  const list = cards.filter((k) => k.project === c.key && k.summary_row === row.key);
                  if (!list.length) {
                    return (
                      <td key={c.key} colSpan={2} className="border-b border-r border-line px-3 py-2 text-center text-muted last:border-r-0">
                        ·
                      </td>
                    );
                  }
                  if (!flow) {
                    return (
                      <td key={c.key} colSpan={2} className="border-b border-r border-line px-3 py-2 text-center align-top tabular-nums last:border-r-0">
                        {list.map((k) => {
                          const r = results[k.id];
                          return (
                            <Cell key={k.id} href={k.href} title={k.title} label={list.length > 1 ? k.title : undefined}>
                              <span className={`font-semibold ${toneCls(r?.detail?.tone)}`}>{r?.error ? "—" : fmt(r?.value, r?.detail, r?.detail?.suffix)}</span>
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
                    <td key={`${c.key}-c`} className="border-b border-r border-line px-2 py-2 text-center align-top tabular-nums" style={{ background: `color-mix(in srgb, ${c.accent} 7%, transparent)` }}>
                      <Cell href={k.href} title={`${k.title} — this month`}>
                        <span className={`font-semibold ${toneCls(f.currentTone)}`}>{r?.error ? "—" : fmt(f.current, r?.detail, f.currentSuffix)}</span>
                      </Cell>
                    </td>,
                    <td key={`${c.key}-y`} className="border-b border-r border-line px-2 py-2 text-center align-top tabular-nums last:border-r-0">
                      <Cell href={k.href} title={`${k.title} — year to date`}>
                        <span className={toneCls(f.ytdTone)}>{r?.error ? "—" : fmt(f.ytd, r?.detail, f.ytdSuffix)}</span>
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

function SubHeads({ accent }: { accent: string }) {
  return (
    <>
      <th className="border-b border-r border-line px-2 py-1 text-center text-[10px] font-semibold uppercase tracking-wide" style={{ color: accent, background: `color-mix(in srgb, ${accent} 12%, var(--surface))` }}>
        Current
      </th>
      <th className="border-b border-r border-line px-2 py-1 text-center text-[10px] font-semibold uppercase tracking-wide text-muted last:border-r-0" style={{ background: `color-mix(in srgb, ${accent} 6%, var(--surface))` }}>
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
