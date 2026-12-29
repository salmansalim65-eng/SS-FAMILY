import { SidebarLayout } from "@/components/app-sidebar";
import { CalendarEmbed } from "@/components/calendar-embed";
import { CalendarEvents } from "@/components/calendar-events";
import { FollowUps } from "@/components/follow-ups";
import { Header } from "@/components/header";
import { Notes } from "@/components/notes";
import { Reports, type CardMeta, type ProjectApp } from "@/components/reports";
import { SsTasks } from "@/components/ss-tasks";
import { getApps, getCards, getNotes, getSettings } from "@/lib/data";
import { SSTASKS_URL } from "@/lib/sstasks";
import { requireOwner } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// The projects part shows these first, in this order (SS, 25/12/2026); the rest follow the icon order.
const PROJECT_ORDER = ["VISTA", "RMI", "MBL", "SSA"];

export default async function Home({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  // ?screen=day or ?screen=projects shows half the dashboard, for two monitors.
  const requested = (await searchParams).screen;
  const screen = requested === "day" || requested === "projects" ? requested : "all";

  const { supabase } = await requireOwner();
  const [apps, cards, settings, notes] = await Promise.all([
    getApps(supabase, { activeOnly: true }),
    getCards(supabase, { activeOnly: true }),
    getSettings(supabase),
    getNotes(supabase),
  ]);

  const projects = apps.filter((a) => a.category === "project");
  const personal = apps.filter((a) => a.category === "personal");
  // Cards name their project by key ("SS_FAMILY"); match icons by the same rule.
  const projectKey = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const color = Object.fromEntries(apps.map((a) => [projectKey(a.name), a.color]));
  const appByKey: Record<string, ProjectApp> = Object.fromEntries(
    apps.map((a) => [projectKey(a.name), { name: a.name, icon: a.icon, color: a.color, url: a.url }]),
  );
  const cardMeta: CardMeta[] = cards.map(({ id, project, title, link, format, higher_is_better, summary_row }) => ({
    id,
    project,
    title,
    link,
    format,
    higher_is_better,
    summary_row: summary_row ?? null,
  }));

  return (
    <SidebarLayout groups={[projects, personal]}>
      <main className="w-full space-y-6 px-4 pb-10 sm:px-6">
        <Header screen={screen} />

        {screen !== "projects" && <SessionShortcuts />}

        {/* The day at a glance: this week's schedule, to-do and notes side by side. */}
        {screen !== "projects" && (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <CalendarEvents
              slim
              fallback={settings.google_calendar_embed_url ? <CalendarEmbed src={settings.google_calendar_embed_url} /> : null}
            />
            {/* Tasks matter most: twice as wide; under the calendar and notes on tablets. */}
            <div className="min-w-0 md:order-last md:col-span-2 xl:order-none">
              {/* Whom to ask about a task today, above the tasks. */}
              <FollowUps />
              <SsTasks appUrl={SSTASKS_URL} />
            </div>
            <div className="min-w-0 space-y-4">
              <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
                <Notes initial={notes} column />
              </div>
            </div>
          </div>
        )}

        {screen !== "day" && (
          <Reports
            cards={cardMeta}
            currency={settings.currency}
            color={color}
            apps={appByKey}
            order={[...new Set([...PROJECT_ORDER, ...[...projects, ...personal].map((a) => projectKey(a.name))])]}
          />
        )}
      </main>
    </SidebarLayout>
  );
}

function SessionShortcuts() {
  const button =
    "flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-3 py-2 text-center text-sm font-semibold text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

  return (
    <nav
      aria-label="میٹنگ، کلاس اور لیکچر"
      lang="ur"
      dir="rtl"
      className="grid grid-cols-3 gap-2 sm:flex sm:justify-start sm:gap-3"
    >
      <a
        href="https://erp.rolemodel.pk/meetings"
        target="_blank"
        rel="noopener noreferrer"
        className={`${button} hover:bg-surface-2`}
      >
        میٹنگ شروع کریں
      </a>
      <a
        href="https://ssa-delta-one.vercel.app/class-notes"
        target="_blank"
        rel="noopener noreferrer"
        className={`${button} hover:bg-surface-2`}
      >
        کلاس سنیں
      </a>
      <div className="flex flex-col items-stretch">
        <button type="button" disabled className={`${button} cursor-not-allowed opacity-60`}>
          لیکچر دیں
        </button>
        <span className="mt-1 text-center text-xs text-muted">ابھی فعال نہیں</span>
      </div>
    </nav>
  );
}
