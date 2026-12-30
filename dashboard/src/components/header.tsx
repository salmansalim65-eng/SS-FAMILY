"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { signOut } from "@/app/login/actions";
import { TZ_CHOICES, zoneLabel } from "@/lib/time";
import { setZonePreference, useZone, zonePreference } from "@/lib/user-zone";
import { useRouter } from "next/navigation";
import { requestDashboardRefresh } from "@/lib/refresh-event";
import { SidebarToggle } from "./app-sidebar";
import { InboxBell } from "./inbox";
import { SplitScreens, type Screen } from "./split-screens";
import { ThemeToggle } from "./theme-toggle";

/** The clock's formats in a zone. */
function clockFormats(tz: string) {
  return {
    date: new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    time: new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", second: "2-digit" }),
    shortDate: new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }),
    shortTime: new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }),
  };
}

const roundBtn =
  "flex size-9 items-center justify-center rounded-full border border-line bg-surface text-base hover:bg-surface-2";

/**
 * A thin coloured strip across the top: the sidebar's ☰ switch and the
 * title, the date and clock (in the chosen time zone), and the refresh / theme / settings /
 * sign-out buttons.
 */
const STRIP_KEY = "dashboard.stripTheme";
const STRIPS = [
  { key: "ocean", name: "Ocean", bg: "linear-gradient(90deg,#0f766e,#0891b2,#2563eb)" },
  { key: "classic", name: "Classic", bg: "linear-gradient(90deg,#4f46e5,#7c3aed,#0284c7)" },
  { key: "sunset", name: "Sunset", bg: "linear-gradient(90deg,#f97316,#ec4899,#8b5cf6)" },
  { key: "emerald", name: "Emerald", bg: "linear-gradient(90deg,#047857,#10b981,#84cc16)" },
  { key: "midnight", name: "Midnight", bg: "linear-gradient(90deg,#0f172a,#1e3a8a,#4338ca)" },
  { key: "gold", name: "Royal Gold", bg: "linear-gradient(90deg,#78350f,#b45309,#f59e0b)" },
  { key: "berry", name: "Berry", bg: "linear-gradient(90deg,#be185d,#9333ea,#4f46e5)" },
  { key: "aurora", name: "Aurora", bg: "linear-gradient(90deg,#16a34a,#06b6d4,#8b5cf6)" },
  { key: "coral", name: "Coral", bg: "linear-gradient(90deg,#dc2626,#f97316,#f59e0b)" },
  { key: "mint", name: "Mint", bg: "linear-gradient(90deg,#0d9488,#14b8a6,#22d3ee)" },
  { key: "graphite", name: "Graphite", bg: "linear-gradient(90deg,#1f2937,#374151,#4b5563)" },
] as const;

export function Header({
  showSettings = true,
  screen = "all",
  showSessionShortcuts = false,
  children,
}: {
  showSettings?: boolean;
  screen?: Screen;
  showSessionShortcuts?: boolean;
  children?: React.ReactNode;
}) {
  const [now, setNow] = useState<Date | null>(null);
  // The clock (and the calendar and tasks) follow the zone chosen here: Auto = this device's.
  const zone = useZone();
  const fmt = useMemo(() => clockFormats(zone), [zone]);
  const [zoneMenu, setZoneMenu] = useState(false);
  const [pref, setPref] = useState("auto");
  useEffect(() => setPref(zonePreference()), [zone]);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // The strip's colours: Ocean by default, others from 🎨, remembered in this browser.
  const [strip, setStrip] = useState<(typeof STRIPS)[number]>(STRIPS[0]);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    try {
      const saved = STRIPS.find((x) => x.key === localStorage.getItem(STRIP_KEY));
      if (saved) setStrip(saved);
    } catch {}
  }, []);
  function pickStrip(x: (typeof STRIPS)[number]) {
    setStrip(x);
    setPicking(false);
    try {
      localStorage.setItem(STRIP_KEY, x.key);
    } catch {}
  }

  const router = useRouter();
  const [spinning, setSpinning] = useState(false);
  // Reloads the panels in place and the server-rendered parts (icons, cards' setup).
  function refreshAll() {
    setSpinning(true);
    requestDashboardRefresh();
    router.refresh();
    setTimeout(() => setSpinning(false), 1200);
  }

  const controls = (
    <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
      <InboxBell />
      <button type="button" onClick={refreshAll} aria-label="Refresh dashboard" title="Refresh everything" className={roundBtn}>
        <span aria-hidden className={spinning ? "animate-spin" : ""}>
          ↻
        </span>
      </button>
      <div className="hidden items-center gap-1.5 lg:flex">
        <SplitScreens screen={screen} />
      </div>
      <ThemeToggle />
      {showSettings && (
        <Link href="/settings" aria-label="Settings" className={roundBtn}>
          ⚙︎
        </Link>
      )}
      <form action={signOut}>
        <button
          aria-label="Sign out"
          title="Sign out"
          className="flex h-9 min-w-9 items-center justify-center whitespace-nowrap rounded-full border border-line bg-surface text-sm hover:bg-surface-2 sm:px-3"
        >
          <span aria-hidden className="sm:hidden">
            ⏻
          </span>
          <span className="hidden sm:inline">Sign out</span>
        </button>
      </form>
    </div>
  );

  return (
    <header className="sticky top-0 z-30 -mx-4 bg-bg/80 px-4 pb-2 pt-2 backdrop-blur sm:-mx-6 sm:px-6">
      {/* A thin coloured strip; the shared buttons are re-tinted to sit on it. */}
      <div style={{ backgroundImage: strip.bg }} className="flex flex-col gap-1.5 rounded-2xl px-2 py-1 text-white shadow-sm sm:px-3 2xl:flex-row 2xl:items-center [&_a]:border-white/25 [&_a]:bg-white/15 [&_a:hover]:bg-white/25 [&_button]:border-white/25 [&_button]:bg-white/15 [&_button]:text-white [&_button:hover]:bg-white/25">
        <div className="relative flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <SidebarToggle />
          <div className="min-w-0 flex-1">
            {children ?? <p className="truncate text-sm font-semibold">SS Dashboard</p>}
          </div>
          <p className="shrink-0 truncate text-xs text-white/85 sm:text-sm" suppressHydrationWarning>
            {now ? (
              <>
                <span className="hidden md:inline">{fmt.date.format(now)}</span>
                <span className="hidden sm:inline md:hidden">{fmt.shortDate.format(now)}</span>
                <span className="mx-1.5 hidden text-white/50 sm:inline">·</span>
                <span className="font-semibold tabular-nums text-white">
                  <span className="hidden md:inline">{fmt.time.format(now)}</span>
                  <span className="md:hidden">{fmt.shortTime.format(now)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setZoneMenu((v) => !v)}
                  title="Time zone — click to change"
                  className="ml-1 hidden rounded px-1 text-[10px] text-white/80 underline decoration-dotted underline-offset-2 sm:inline !border-0 !bg-transparent hover:!bg-white/20"
                >
                  {zoneLabel(zone)}
                </button>
              </>
            ) : (
              "\u00a0"
            )}
          </p>
          {zoneMenu && (
            <div className="absolute right-2 top-full z-50 mt-1 w-72 rounded-xl border border-line bg-surface p-2 text-sm text-fg shadow-xl [&_button]:!border-0 [&_button]:!bg-transparent [&_button]:!text-fg [&_button:hover]:!bg-surface-2">
              <p className="px-2 pb-1 text-xs text-muted">Time zone for the clock, calendar and tasks (this browser)</p>
              {TZ_CHOICES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setZonePreference(c.id);
                    setPref(c.id);
                    setZoneMenu(false);
                    requestDashboardRefresh();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left"
                >
                  <span>{c.label}</span>
                  {pref === c.id && <span aria-hidden>✓</span>}
                </button>
              ))}
              <p className="px-2 pt-1 text-[11px] text-muted">Now showing: {zone}</p>
            </div>
          )}
          <span aria-hidden className="hidden h-6 w-px bg-white/30 sm:block" />
          <button
            type="button"
            onClick={() => setPicking((x) => !x)}
            aria-label="Strip colours"
            aria-expanded={picking}
            title="Strip colours"
            className="flex size-8 shrink-0 items-center justify-center rounded-full border text-sm"
          >
            🎨
          </button>
          {controls}
          {picking && (
            <div className="absolute right-2 top-full z-40 mt-2 w-72 rounded-2xl border border-line bg-surface p-3 text-fg shadow-xl" role="dialog" aria-label="Strip colours">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Strip colour</p>
              <div className="grid grid-cols-2 gap-2">
                {STRIPS.map((x) => (
                  <span
                    key={x.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => pickStrip(x)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && pickStrip(x)}
                    className={`cursor-pointer rounded-xl p-1 text-left text-xs ${strip.key === x.key ? "ring-2 ring-accent" : "hover:bg-surface-2"}`}
                  >
                    <span className="block h-6 rounded-lg" style={{ backgroundImage: x.bg }} />
                    <span className="mt-1 block px-0.5 font-medium">{x.name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
        {showSessionShortcuts && <SessionShortcuts />}
      </div>
    </header>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4 shrink-0">
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6" />
    </svg>
  );
}

function SessionShortcuts() {
  const button = "flex min-h-9 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:text-sm";

  return (
    <nav aria-label="Session shortcuts" className="grid shrink-0 grid-cols-2 gap-1.5 sm:flex 2xl:ms-2">
      <a href="https://erp.rolemodel.pk/meetings" target="_blank" rel="noopener noreferrer" className={button}>
        <MicIcon /> Meeting
      </a>
      <a href="https://ssa-delta-one.vercel.app/class-notes" target="_blank" rel="noopener noreferrer" className={button}>
        <MicIcon /> Class
      </a>
      <a href="https://ssa-delta-one.vercel.app/lectures" target="_blank" rel="noopener noreferrer" className={button}>
        <MicIcon /> Lecture
      </a>
      {/* (SS, 30/12/2026) RMI's confidential Counselling screen; only the people its owner added can open it */}
      <a href="https://erp.rolemodel.pk/counselling?start=1" target="_blank" rel="noopener noreferrer" className={button}>
        <MicIcon /> Counselling
      </a>
    </nav>
  );
}
