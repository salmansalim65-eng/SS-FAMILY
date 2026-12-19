"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatAmount, formatValue, trend } from "@/lib/format";
import type { CardFormat, CardResult, SummaryRow } from "@/lib/types";
import { SummaryTable } from "./summary-table";
import { AppGlyph } from "./app-icon";
import { Section } from "./section";
import { onDashboardRefresh } from "@/lib/refresh-event";

const AUTO_REFRESH_MS = 5 * 60 * 1000;

export type CardMeta = {
  id: string;
  project: string;
  title: string;
  link: string | null;
  format: CardFormat;
  higher_is_better: boolean;
  summary_row?: SummaryRow | null;
};

/** The icon a project's cards are grouped under, matched by project key. */
// Projects whose installed app opens "web+…:" links (their manifest's
// protocol_handlers → /open). With "Open in apps" on, cards use these links so
// Windows opens the app instead of a browser tab. Remembered per browser.
const APP_PROTOCOL: Record<string, string> = { MBL: "web+mblerp", RMI: "web+rmierp" };
const IN_APP_KEY = "dashboard.openInApps";

export type ProjectApp = { name: string; icon: string | null; color: string; url: string };

type ProjectState = { loading: boolean; error: string | null; results: Record<string, CardResult> };

/**
 * Each project's cards dressed like its own dashboard: SSA's green and
 * VISTA's teal header bands with centred capitals, RMI's gold band, MBL's
 * blue. Projects not listed keep the plain card.
 */
type Theme = { header: string; accent: string; caps?: boolean };
const THEMES: Record<string, Theme> = {
  SSA: { header: "#1f7a2c", accent: "#1f7a2c", caps: true },
  VISTA: { header: "#175c49", accent: "#175c49", caps: true },
  RMI: { header: "linear-gradient(90deg, #8f6c2f, #ad8c4e)", accent: "#9c7a3c" },
  MBL: { header: "linear-gradient(90deg, #0b6fb3, #1b95d8)", accent: "#0b80c8" },
};

// "Updated 11:50 AM" in this device's own time.
const timeFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

export function Reports({
  cards,
  currency,
  color,
  order,
  apps = {},
}: {
  cards: CardMeta[];
  currency: string;
  color: Record<string, string>;
  apps?: Record<string, ProjectApp>;
  /** Project keys in icon order; projects not listed go last. */
  order: string[];
}) {
  const rank = (p: string) => (order.indexOf(p) + 1 || order.length + 1);
  const projects = [...new Set(cards.map((c) => c.project))].sort((a, b) => rank(a) - rank(b));
  const [state, setState] = useState<Record<string, ProjectState>>({});
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    try {
      setInApp(localStorage.getItem(IN_APP_KEY) === "1");
    } catch {}
  }, []);
  const toggleInApp = () =>
    setInApp((v) => {
      try {
        localStorage.setItem(IN_APP_KEY, v ? "0" : "1");
      } catch {}
      return !v;
    });
  /** The project's own link for a page when "Open in apps" is on, else the page itself. */
  const appLink = (project: string, href: string | undefined) => {
    const proto = APP_PROTOCOL[project];
    if (!inApp || !proto || !href) return href;
    try {
      const u = new URL(href);
      return `${proto}:${encodeURIComponent(u.pathname + u.search + u.hash)}`;
    } catch {
      return href;
    }
  };
  const projectsKey = projects.join(",");
  const busy = useRef(false);

  const loadProject = useCallback(async (project: string) => {
    setState((s) => ({ ...s, [project]: { results: s[project]?.results ?? {}, error: null, loading: true } }));
    try {
      const res = await fetch(`/api/cards?project=${encodeURIComponent(project)}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      const results: Record<string, CardResult> = {};
      for (const r of body.results as CardResult[]) results[r.id] = r;
      setState((s) => ({ ...s, [project]: { results, error: null, loading: false } }));
    } catch (e) {
      const error = e instanceof Error ? e.message : "Failed to load";
      setState((s) => ({ ...s, [project]: { results: s[project]?.results ?? {}, error, loading: false } }));
    }
  }, []);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    // Each project loads on its own, so a slow or broken one doesn't hold up the rest.
    await Promise.allSettled(projectsKey.split(",").filter(Boolean).map(loadProject));
    busy.current = false;
  }, [projectsKey, loadProject]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, AUTO_REFRESH_MS);
    const off = onDashboardRefresh(refresh);
    return () => {
      clearInterval(t);
      off();
    };
  }, [refresh]);

  const anyLoading = projects.some((p) => state[p]?.loading);

  return (
    <Section
      title="Projects"
      action={
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleInApp}
          aria-pressed={inApp}
          title="Open MBL and RMI cards in their installed apps on this computer (the app asks once to allow it)"
          className={`rounded-full border px-3 py-1.5 text-sm ${inApp ? "border-accent bg-accent text-white" : "border-line bg-surface hover:bg-surface-2"}`}
        >
          {inApp ? "✓ " : ""}Open in apps
        </button>
        <button
          type="button"
          onClick={refresh}
          disabled={anyLoading}
          className="flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-1.5 text-sm hover:bg-surface-2 disabled:opacity-60"
        >
          <span aria-hidden className={anyLoading ? "animate-spin" : ""}>↻</span>
          {anyLoading ? "Refreshing" : "Refresh"}
        </button>
        </div>
      }
    >
      {projects.length === 0 && <p className="text-sm text-muted">No report cards yet — add some in Settings.</p>}
      <div className="space-y-4">
        <SummaryTable
          companies={projects.map((p) => ({
            key: p,
            name: apps[p]?.name ?? p,
            header: THEMES[p]?.header ?? color[p] ?? "var(--accent)",
            accent: THEMES[p]?.accent ?? color[p] ?? "var(--accent)",
          }))}
          cards={cards.map((c) => ({
            id: c.id,
            project: c.project,
            title: c.title,
            summary_row: c.summary_row ?? null,
            href: appLink(c.project, cardHref(c.link, apps[c.project]?.url)),
          }))}
          results={Object.fromEntries(projects.flatMap((p) => Object.entries(state[p]?.results ?? {})))}
        />
        {projects.map((project) => {
          const ps = state[project];
          const app = apps[project];
          const theme = THEMES[project];
          const accent = theme?.accent ?? color[project] ?? "var(--accent)";
          return (
            <div
              key={project}
              className="space-y-2.5 rounded-2xl border border-line p-2.5 sm:p-3"
              style={{
                borderTop: `3px solid ${accent}`,
                background: `color-mix(in srgb, ${accent} 6%, var(--surface-2))`,
              }}
            >
              <h3 className="flex items-center gap-2.5 text-sm font-semibold">
                {app ? <AppGlyph app={app} size="xs" /> : <span className="size-2.5 rounded-full" style={{ background: accent }} />}
                <span className="truncate">{app?.name ?? project}</span>
                {ps?.loading && <span aria-hidden className="animate-spin text-xs text-muted">↻</span>}
                {updatedAt(ps) && <span className="text-[11px] font-normal text-muted">Updated {updatedAt(ps)}</span>}
                {app && (
                  <a
                    href={appLink(project, app.url)}
                    target={APP_PROTOCOL[project] && inApp ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    className="ml-auto text-xs font-normal text-muted hover:text-fg">
                    Open ↗
                  </a>
                )}
              </h3>
              {/* Small cards, as many to a row as fit (six on a laptop), so a project takes one or two rows. */}
              <div className="grid grid-cols-2 gap-2 sm:[grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))]">
                {cards
                  .filter((c) => c.project === project)
                  .map((card) => (
                    <KpiCard
                      key={card.id}
                      href={appLink(project, cardHref(card.link, app?.url))}
                      theme={theme}
                      card={card}
                      currency={currency}
                      result={ps?.results[card.id]}
                      loading={!ps || (ps.loading && !ps.results[card.id])}
                      projectError={ps?.error ?? null}
                    />
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function updatedAt(ps: ProjectState | undefined) {
  const first = ps && Object.values(ps.results)[0];
  return first ? timeFmt.format(new Date(first.updatedAt)) : null;
}

/** A card's link as a full URL: paths are joined to the project's app URL. */
function cardHref(link: string | null, appUrl?: string) {
  if (!link) return undefined;
  if (/^https?:\/\//.test(link)) return link;
  if (!appUrl || !/^https?:\/\//.test(appUrl)) return undefined;
  try {
    return new URL(link, appUrl).toString();
  } catch {
    return undefined;
  }
}

function KpiCard({
  href,
  theme,
  card,
  result,
  loading,
  projectError,
  currency,
}: {
  href?: string;
  theme?: Theme;
  card: CardMeta;
  result?: CardResult;
  loading: boolean;
  projectError: string | null;
  currency: string;
}) {
  const error = result?.error ?? (result ? null : projectError);
  const change = result ? trend(result.value, result.previous) : null;
  const detail = result?.detail;
  const display =
    result?.value == null
      ? "—"
      : detail?.unit || detail?.style || detail?.suffix
        ? formatAmount(result.value, detail.style, detail.unit, detail.suffix)
        : formatValue(result.value, card.format, currency);
  const amount = (v: number | null, suffix?: string, unit?: string) =>
    v == null ? "—" : formatAmount(v, detail?.style, unit ?? detail?.unit, suffix);
  const good = change == null ? null : change === 0 ? null : change > 0 === card.higher_is_better;

  return (
    <article
      className={`relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-surface shadow-sm ${theme ? "" : "border-line p-2.5 sm:p-3"} ${
        href ? "transition hover:-translate-y-0.5 hover:shadow-md" : ""
      }`}
      style={theme ? { borderColor: `color-mix(in srgb, ${theme.accent} 35%, var(--line))` } : undefined}
      title={card.title}
    >
      {theme ? (
        <h4
          className={`line-clamp-1 px-2.5 py-1.5 text-[11px] font-semibold leading-tight text-white ${
            theme.caps ? "text-center uppercase tracking-wide" : ""
          }`}
          style={{ background: theme.header }}
        >
          {card.title}
        </h4>
      ) : (
        <div className="flex items-start justify-between gap-2">
          <h4 className="line-clamp-2 text-xs font-medium leading-tight text-muted">{card.title}</h4>
          {result?.isSample && (
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">Sample</span>
          )}
        </div>
      )}
      <div className={theme ? "flex flex-1 flex-col p-2.5" : "contents"}>

      {loading ? (
        <div className="mt-2 space-y-2" aria-label="Loading">
          <div className="h-6 w-2/3 animate-pulse rounded-lg bg-surface-2" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-surface-2" />
        </div>
      ) : error ? (
        <div className="mt-2 rounded-lg bg-danger-soft px-2 py-1.5 text-xs text-danger" role="alert">
          <p className="font-medium">Couldn’t load</p>
          <p className="mt-0.5 line-clamp-3 break-words opacity-90">{error}</p>
        </div>
      ) : (
        <>
          {detail?.columns && (
            // This month's figure in full and bold, as on the other cards; the columns sit under it.
            <p
              className={`mt-1 truncate font-semibold tabular-nums tracking-tight ${display.length > 14 ? "text-base" : "text-lg sm:text-xl"} ${
                detail.tone === "up" ? "text-up" : detail.tone === "down" ? "text-down" : ""
              }`}
            >
              {display}
            </p>
          )}
          {detail?.columns ? (
            // Side by side, as on the projects' own dashboards: Last month | Current | Year TD.
            <div
              className="-mx-1 mt-2 grid divide-x divide-line border-t border-line pt-1.5 text-center"
              style={{ gridTemplateColumns: `repeat(${detail.columns.length}, minmax(0, 1fr))` }}
            >
              {detail.columns.map((c, i) => (
                <div key={i} className="min-w-0 px-1">
                  <p
                    className={`truncate text-sm font-medium tabular-nums tracking-tight ${
                      c.tone === "up" ? "text-up" : c.tone === "down" ? "text-down" : ""
                    }`}
                  >
                    {c.value == null ? "—" : formatAmount(c.value, "compact", undefined, c.suffix)}
                  </p>
                  <p className="truncate text-[9px] font-medium uppercase tracking-wide text-muted">{c.label}</p>
                </div>
              ))}
            </div>
          ) : (
          <p
            className={`mt-1 truncate font-semibold tabular-nums tracking-tight ${display.length > 14 ? "text-base" : "text-lg sm:text-xl"} ${
              detail?.tone === "up" ? "text-up" : detail?.tone === "down" ? "text-down" : ""
            }`}
          >
            {display}
          </p>
          )}
          {detail?.rows && detail.rows.length > 0 && (
            <dl className="mt-1.5 space-y-0.5 text-[11px] leading-snug">
              {detail.rows.map((r, i) => (
                <div key={i} className="flex items-baseline justify-between gap-2">
                  <dt className="truncate text-muted">{r.label}</dt>
                  <dd
                    className={`shrink-0 tabular-nums ${r.tone === "up" ? "text-up" : r.tone === "down" ? "text-down" : ""}`}
                  >
                    {r.plain ? (r.value == null ? "—" : formatAmount(r.value, "full", undefined, r.suffix)) : amount(r.value, r.suffix, r.unit)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {detail?.progress != null && (
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-2" aria-label={`${Math.round(detail.progress)}%`}>
              <div className="h-full rounded-full bg-accent" style={{ width: `${detail.progress}%`, background: theme?.accent }} />
            </div>
          )}
          {detail?.note && !theme && <p className="mt-1 truncate text-[10px] text-muted">{detail.note}</p>}
          {change != null && !detail?.columns && (
            <p className="mt-1 text-[11px]">
              <span className={good == null ? "text-muted" : good ? "text-up" : "text-down"}>
                {change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change).toFixed(1)}%
                <span className="text-muted"> vs last month</span>
              </span>
            </p>
          )}
        </>
      )}
      </div>
      {theme && detail?.note && !loading && !error && (
        <p
          className="truncate px-2.5 py-1 text-[10px] font-medium text-muted"
          style={{ background: `color-mix(in srgb, ${theme.accent} 10%, var(--surface))` }}
        >
          {detail.note}
        </p>
      )}
      {href && (
        // Covers the whole card, so a click anywhere opens the report in the project's app.
        <a
          href={href}
          target={href.startsWith("web+") ? undefined : "_blank"}
          rel="noopener noreferrer"
          className="absolute inset-0 rounded-xl" aria-label={`Open ${card.title} report`} />
      )}
    </article>
  );
}
