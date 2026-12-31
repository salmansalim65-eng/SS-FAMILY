"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ProjectBoard } from "@/components/project-board";
import { AssignByEmail, InviteLink, type Msg } from "@/components/invite";
import { EmailInput } from "@/components/known-emails";
import { TaskPanel } from "@/components/task-panel";
import { cancelInvite, addSsProject, addSsTask, assignTask, editSsTask, projectMembers, removeProject, removeTask, setProjectMember, shareProject, tickSsTask } from "@/app/sstasks/actions";
import { FOLLOW_UP_EVENT, OPEN_TASK_EVENT } from "@/lib/follow-ups";
import { onDashboardRefresh } from "@/lib/refresh-event";
import { addDays, zoneLabel, zoneToday } from "@/lib/time";
import { useZone } from "@/lib/user-zone";
import type { CalendarEvent } from "@/lib/types";
import { shortDate } from "@/lib/short-date";

// Task Hub on the dashboard, Planner-style: the open tasks given to SS and
// the ones SS gave to others, as a list or a board, grouped by project,
// progress, due date or priority under coloured headings that fold.
// Drag a task to another group to move it (project, column, due date or
// priority); ⋯ on a task changes the same things; tick marks it done; a
// click opens it in Task Hub; "+ Task" adds one. Filters narrow the view.
// View, grouping, tab and folded groups are remembered in this browser.

const REFRESH_MS = 3 * 60 * 1000;
const PREFS_KEY = "dashboard.ssTasksPrefs";

type Priority = "urgent" | "important" | "medium" | "low";
type Task = {
  id: string;
  title: string;
  due: string | null;
  time?: string | null; // HH:MM on the due date
  priority: Priority | null;
  project_id: string;
  project: string;
  color: string | null;
  workspace: string;
  mine: boolean;
  by_me: boolean;
  assignees: string[];
  checks: number;
  checked: number;
  bucket: string | null;
  assignee_ids?: string[];
};
type Person = { id: string; name: string };
type Project = { id: string; name: string; color: string | null; workspace: string; people?: Person[] };
type Tab = "all" | "mine" | "by_me";
type View = "list" | "board" | "calendar";
type GroupBy = "project" | "progress" | "due" | "priority" | "assignee";
type Workspace = { id: string; name: string; color: string | null };
type Filter = "late" | "today" | "week" | "high";
type Prefs = { tab: Tab; view: View; viewChosen?: boolean; groupBy: GroupBy; byMeGroupBy: GroupBy; folded: string[]; lastProject: string | null };
type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; tasks: Task[]; projects: Project[]; workspaces: Workspace[] };
type Group = { key: string; label: string; sub?: string; color: string; tasks: Task[]; droppable: boolean };
type Patch = { due?: string | null; time?: string | null; priority?: string | null; project?: string; bucket?: string };

const DEFAULT_PREFS: Prefs = { tab: "all", view: "board", groupBy: "project", byMeGroupBy: "assignee", folded: [], lastProject: null };
const GRAY = "#94a3b8";

const PRIORITIES: { key: Priority; label: string; color: string; chip: string }[] = [
  { key: "urgent", label: "Urgent", color: "#dc2626", chip: "bg-red-600 text-white" },
  { key: "important", label: "Important", color: "#f97316", chip: "bg-orange-500 text-white" },
  { key: "medium", label: "Medium", color: "#0ea5e9", chip: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200" },
  { key: "low", label: "Low", color: "#94a3b8", chip: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
];
const DUE_GROUPS = [
  { key: "late", label: "Late", color: "#dc2626" },
  { key: "today", label: "Today", color: "#f59e0b" },
  { key: "week", label: "Next 7 days", color: "#0ea5e9" },
  { key: "later", label: "Later", color: "#8b5cf6" },
  { key: "none", label: "No date", color: GRAY },
] as const;
const PROGRESS = [
  { key: "to do", label: "To do", color: "#64748b" },
  { key: "in progress", label: "In progress", color: "#f59e0b" },
];
const FILTERS: { key: Filter; label: string }[] = [
  { key: "late", label: "⚠ Late" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "high", label: "Urgent & important" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = ({ y, m, d }: { y: number; m: number; d: number }) => `${y}-${pad(m)}-${pad(d)}`;
const dueFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const tint = (hex: string, pct: number) => `color-mix(in srgb, ${hex} ${pct}%, transparent)`;
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const shift = (s: string, days: number) => iso(new Date(utc(s).getTime() + days * 86_400_000));
const monthFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "15:30" → "3:30 pm" (or "3 PM" for hour labels). */
function clock12(hhmm: string, label = false) {
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  const h12 = h % 12 || 12;
  if (label) return `${h12} ${h < 12 ? "AM" : "PM"}`;
  return `${h12}${m === "00" ? "" : `:${m}`} ${h < 12 ? "am" : "pm"}`;
}
/** Dark or light text, whichever reads better on a calendar colour. */
function textOn(hex: string | null) {
  const m = hex?.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#fff";
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.65 ? "#1f2937" : "#fff";
}

function readPrefs(): Prefs {
  try {
    // The panel always opens on "All"; the other choices are remembered.
    const p = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}"), tab: "all" as Tab };
    // Board (columns) unless List or Calendar was picked by hand on this browser.
    if (!p.viewChosen) p.view = "board";
    return Array.isArray(p.folded) ? p : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

function dueGroup(due: string | null, today: string, week: string) {
  if (!due) return "none";
  if (due < today) return "late";
  if (due === today) return "today";
  if (due <= week) return "week";
  return "later";
}

/**
 * Soonest first; tasks with no date next; tasks dated in a later year last, so a date two years away
 * (a passport renewal) does not sit at the top of its group.
 */
function byDueFrom(today: string) {
  const nextYear = `${Number(today.slice(0, 4)) + 1}-01-01`;
  const rank = (t: Task) => (!t.due ? 1 : t.due >= nextYear ? 2 : 0);
  return (a: Task, b: Task) => rank(a) - rank(b) || (a.due ?? "").localeCompare(b.due ?? "") || a.title.localeCompare(b.title);
}

export function SsTasks({ appUrl }: { appUrl: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  // "By me" has its own grouping, by person (who has how many of the tasks SS gave out) unless changed.
  const groupBy: GroupBy = prefs.tab === "by_me" ? prefs.byMeGroupBy : prefs.groupBy;
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [panel, setPanel] = useState<"project" | "share" | null>(null);
  const [fresh, setFresh] = useState<string[]>([]); // projects made from this panel, shown even while empty
  // Full screen: opening the board fills the screen; ✕ or Esc goes back to the panel.
  const [full, setFull] = useState(false);
  // Calendar view: month or week, the day it is anchored on, and per-day "+N more" / "+ add".
  const [calMode, setCalMode] = useState<"month" | "week">("month");
  const [calAnchor, setCalAnchor] = useState<string | null>(null);
  const [moreDay, setMoreDay] = useState<string | null>(null);
  const [addDay, setAddDay] = useState<string | null>(null);
  const [addSlot, setAddSlot] = useState<{ day: string; time: string } | null>(null); // week view: "+ task" at an hour
  const [appts, setAppts] = useState<CalendarEvent[]>([]); // Google Calendar appointments shown in the calendar view
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [menu, setMenu] = useState<{ id: string; rect: DOMRect } | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null); // the task panel
  const [membersOf, setMembersOf] = useState<string | null>(null); // the project members panel
  const [boardOf, setBoardOf] = useState<string | null>(null); // a project's Planner board
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Set<Filter>>(new Set());

  const load = useCallback(async (now = false) => {
    try {
      const res = await fetch(now ? "/api/sstasks?sync=now" : "/api/sstasks", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not load Task Hub");
      setState({ status: "ready", tasks: body.tasks, projects: body.projects ?? [], workspaces: body.workspaces ?? [] });
      // Google Tasks sync: keep showing the last problem until a pass runs clean.
      const sync = body.sync as { ran?: boolean; error?: string; errors?: string[] } | null;
      if (sync?.error) setSyncError(sync.error);
      else if (sync?.ran) setSyncError(sync.errors?.[0] ?? null);
      // after a change here (a tick, a delete, a new title) the follow-ups may differ
      if (now) window.dispatchEvent(new Event(FOLLOW_UP_EVENT));
    } catch (e) {
      setState((s) => (s.status === "ready" ? s : { status: "error", message: e instanceof Error ? e.message : "Could not load" }));
    }
  }, []);

  // A task clicked in "Aaj ke Follow-ups" opens its panel here.
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id === "string") setOpenTask(id);
    };
    window.addEventListener(OPEN_TASK_EVENT, open);
    return () => window.removeEventListener(OPEN_TASK_EVENT, open);
  }, []);

  useEffect(() => {
    setPrefs(readPrefs());
    load();
    const t = setInterval(() => load(), REFRESH_MS);
    const off = onDashboardRefresh(() => load(true));
    const onFocus = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      clearInterval(t);
      off();
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [load]);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("[aria-label='Task options'][role=dialog]") && setFull(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [full]);

  function setPref(patch: Partial<Prefs>) {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  const zone = useZone(); // "today", the week grid's hours and appointments follow the chosen zone
  const today = zoneToday(zone);
  const todayS = ymd(today);
  const tomorrowS = ymd(addDays(today, 1));
  const weekS = ymd(addDays(today, 7));
  const nextWeekS = ymd(addDays(today, 7));
  const laterS = ymd(addDays(today, 8));
  const tasks = useMemo(() => (state.status === "ready" ? state.tasks : []), [state]);
  const projects = useMemo(() => (state.status === "ready" ? state.projects : []), [state]);

  // The calendar view also shows Google Calendar appointments for the dates on screen.
  const calRange = useMemo(() => {
    const anchor = calAnchor ?? todayS;
    const startOf = (d: string) => shift(d, -utc(d).getUTCDay());
    const start = calMode === "month" ? startOf(`${anchor.slice(0, 8)}01`) : startOf(anchor);
    return { start, days: calMode === "month" ? 42 : 7 };
  }, [calAnchor, calMode, todayS]);
  useEffect(() => {
    if (prefs.view !== "calendar") return;
    let alive = true;
    const parts: [string, number][] = calRange.days > 31 ? [[calRange.start, 31], [shift(calRange.start, 31), calRange.days - 31]] : [[calRange.start, calRange.days]];
    Promise.all(
      parts.map(([from, days]) =>
        fetch(`/api/calendar?from=${from}&days=${days}&tz=${encodeURIComponent(zone)}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { events: [] }))
          .then((j: { events?: CalendarEvent[] }) => j.events ?? [])
          .catch(() => [] as CalendarEvent[]),
      ),
    ).then((lists) => {
      if (!alive) return;
      const seen = new Set<string>();
      setAppts(lists.flat().filter((e) => (seen.has(e.id + e.start) ? false : (seen.add(e.id + e.start), true))));
    });
    return () => {
      alive = false;
    };
  }, [prefs.view, calRange, zone]);
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const workspaces = state.status === "ready" ? state.workspaces : [];
  // Everyone SS can give tasks to, by id, from the projects' people.
  const peopleById = useMemo(() => {
    const m = new Map<string, Person>();
    for (const p of projects) for (const x of p.people ?? []) m.set(x.id, x);
    return m;
  }, [projects]);
  const mine = tasks.filter((t) => t.mine);
  const byMe = tasks.filter((t) => t.by_me && !t.mine);
  const lateCount = (list: Task[]) => list.filter((t) => t.due && t.due < todayS).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (prefs.tab === "all" ? tasks : prefs.tab === "mine" ? mine : byMe).filter((t) => {
      if (needle && !`${t.title} ${t.project} ${t.workspace}`.toLowerCase().includes(needle)) return false;
      if (filters.has("late") && !(t.due && t.due < todayS)) return false;
      if (filters.has("today") && t.due !== todayS) return false;
      if (filters.has("week") && !(t.due && t.due >= todayS && t.due <= weekS)) return false;
      if (filters.has("high") && t.priority !== "urgent" && t.priority !== "important") return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, prefs.tab, q, filters, todayS, weekS]);

  // A read-only grouping of the filtered tasks. Never changes project or bucket assignments.
  const prioritySections = useMemo(() => {
    type Section = { id: string; project: string; workspace: string; color: string; buckets: Map<string, Task[]> };
    const sections = new Map<string, Section>();
    for (const t of shown) {
      const section = sections.get(t.project_id) ?? {
        id: t.project_id, project: t.project, workspace: t.workspace, color: t.color || GRAY, buckets: new Map<string, Task[]>(),
      };
      const bucket = t.bucket?.trim() || "To do";
      const items = section.buckets.get(bucket) ?? [];
      items.push(t);
      section.buckets.set(bucket, items);
      sections.set(t.project_id, section);
    }
    const byDate = (a: Task, b: Task) =>
      (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") ||
      Number(b.priority === "urgent") - Number(a.priority === "urgent") || a.title.localeCompare(b.title);
    return [...sections.values()]
      .sort((a, b) => a.workspace.localeCompare(b.workspace) || a.project.localeCompare(b.project))
      .map((p) => ({
        ...p,
        buckets: [...p.buckets].sort(([a], [b]) => a.localeCompare(b))
          .map(([name, tasks]) => ({ name, tasks: [...tasks].sort(byDate) })),
      }));
  }, [shown]);

  const groups: Group[] = useMemo(() => {
    const byDue = byDueFrom(todayS);
    if (groupBy === "due") {
      return DUE_GROUPS.map((g) => ({
        key: g.key,
        label: g.label,
        color: g.color,
        droppable: g.key !== "late",
        tasks: shown.filter((t) => dueGroup(t.due, todayS, weekS) === g.key).sort(byDue),
      })).filter((g) => g.tasks.length || g.droppable);
    }
    if (groupBy === "priority") {
      return [...PRIORITIES.map((p) => ({ key: p.key, label: p.label, color: p.color })), { key: "none", label: "No priority", color: GRAY }].map((g) => ({
        ...g,
        droppable: true,
        tasks: shown.filter((t) => (t.priority ?? "none") === g.key).sort(byDue),
      }));
    }
    if (groupBy === "assignee") {
      const map = new Map<string, Group>();
      const none: Group = { key: "none", label: "Unassigned", color: GRAY, tasks: [], droppable: false };
      const palette = ["#6366f1", "#0ea5e9", "#22c55e", "#f59e0b", "#ec4899", "#14b8a6", "#f97316", "#8b5cf6"];
      for (const t of shown) {
        const ids = t.assignee_ids ?? [];
        if (!ids.length) none.tasks.push(t);
        for (const id of ids) {
          const g = map.get(id) ?? { key: id, label: peopleById.get(id)?.name ?? "Someone", color: palette[map.size % palette.length], tasks: [], droppable: true };
          g.tasks.push(t);
          map.set(id, g);
        }
      }
      return [...[...map.values()].sort((a, b) => a.label.localeCompare(b.label)), ...(none.tasks.length ? [none] : [])].map((g) => ({ ...g, tasks: g.tasks.sort(byDue) }));
    }
    if (groupBy === "progress") {
      const names = [...new Set([...PROGRESS.map((p) => p.key), ...shown.map((t) => (t.bucket ?? "To do").toLowerCase())])];
      return names.map((n) => {
        const known = PROGRESS.find((p) => p.key === n);
        const label = known?.label ?? shown.find((t) => (t.bucket ?? "").toLowerCase() === n)?.bucket ?? n;
        return { key: n, label, color: known?.color ?? "#8b5cf6", droppable: true, tasks: shown.filter((t) => (t.bucket ?? "To do").toLowerCase() === n).sort(byDue) };
      });
    }
    const map = new Map<string, Group>();
    for (const t of shown) {
      const g = map.get(t.project_id) ?? { key: t.project_id, label: t.project, sub: t.workspace, color: t.color || GRAY, tasks: [], droppable: true };
      g.tasks.push(t);
      map.set(t.project_id, g);
    }
    // Empty projects too (a new team project, or one just made here), so tasks can be added to them —
    // but not the many emptied Personal lists, and not while searching or filtering.
    if (prefs.tab !== "by_me" && !q.trim() && filters.size === 0) {
      for (const p of projects) {
        if (map.has(p.id) || (p.workspace === "Personal" && !fresh.includes(p.id))) continue;
        map.set(p.id, { key: p.id, label: p.name, sub: p.workspace, color: p.color || GRAY, tasks: [], droppable: true });
      }
    }
    // Projects with late work first, then by workspace and name.
    return [...map.values()]
      .map((g) => ({ ...g, tasks: g.tasks.sort(byDue) }))
      .sort(
        (a, b) =>
          Number(lateCount(b.tasks) > 0) - Number(lateCount(a.tasks) > 0) || (a.sub ?? "").localeCompare(b.sub ?? "") || a.label.localeCompare(b.label),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, groupBy, prefs.tab, q, filters, projects, fresh, todayS, weekS, peopleById]);

  // List and board fold separately, so collapsing the list never shrinks the board.
  const foldKey = (g: string) => `${prefs.view}:${groupBy}:${g}`;
  const isFolded = (g: string) => prefs.folded.includes(foldKey(g));
  const toggleFold = (g: string) => setPref({ folded: isFolded(g) ? prefs.folded.filter((k) => k !== foldKey(g)) : [...prefs.folded, foldKey(g)] });
  const allFolded = groups.length > 0 && groups.every((g) => isFolded(g.key));
  const foldAll = () => {
    const keys = groups.map((g) => foldKey(g.key));
    setPref({ folded: allFolded ? prefs.folded.filter((k) => !keys.includes(k)) : [...new Set([...prefs.folded, ...keys])] });
  };

  function mark(id: string, on: boolean) {
    setBusy((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  async function tick(task: Task) {
    setError(null);
    mark(task.id, true);
    const res = await tickSsTask(task.id, true);
    if (res.ok) {
      setState((s) => (s.status === "ready" ? { ...s, tasks: s.tasks.filter((x) => x.id !== task.id) } : s));
      load(true); // ticks it in Google Tasks too
    } else setError(res.error);
    mark(task.id, false);
  }

  /** Changes a task at once on screen, then in Task Hub; reloads either way. */
  async function deleteTask(task: Task): Promise<boolean> {
    if (!confirm(`Delete "${task.title}"? This cannot be undone.`)) return false;
    setMenu(null);
    setError(null);
    setState((s) => (s.status === "ready" ? { ...s, tasks: s.tasks.filter((t) => t.id !== task.id) } : s));
    const res = await removeTask(task.id);
    if (!res.ok) setError(res.error);
    load(true);
    return res.ok;
  }

  async function deleteProject(g: Group) {
    const n = g.tasks.length;
    const typed = prompt(
      `Delete the project "${g.label}"${g.sub ? ` (${g.sub})` : ""} for good?\n\nIt and all its tasks are deleted for everyone${n ? ` (${n} open task${n === 1 ? "" : "s"} here)` : ""}. This cannot be undone.\n\nPress OK to delete (the name is filled in for you):`,
      g.label,
    );
    if (typed === null) return;
    if (typed.trim() !== g.label.trim()) return setError("The name didn't match, so nothing was deleted.");
    setError(null);
    const res = await removeProject(g.key);
    if (!res.ok) setError(res.error);
    load(true);
  }

  /** 👥 n on a project's header: who is in it; owners add / remove people there. */
  const membersBtn = (g: Group) => {
    if (groupBy !== "project") return null;
    const n = projects.find((p) => p.id === g.key)?.people?.length ?? 0;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setMembersOf(g.key);
        }}
        title={`Members of ${g.label}`}
        aria-label={`Members of ${g.label}`}
        className="flex items-center gap-0.5 rounded px-1 text-xs text-muted hover:bg-surface/80 hover:text-fg"
      >
        👥<span>{n}</span>
      </button>
    );
  };

  const delProjectBtn = (g: Group) =>
    groupBy === "project" ? (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          deleteProject(g);
        }}
        title={`Delete project ${g.label}`}
        aria-label={`Delete project ${g.label}`}
        className="rounded px-1 text-xs text-muted hover:bg-surface/80 hover:text-danger"
      >
        🗑
      </button>
    ) : null;

  async function edit(task: Task, patch: Patch) {
    setError(null);
    const p = patch.project ? projects.find((x) => x.id === patch.project) : undefined;
    setState((s) =>
      s.status === "ready"
        ? {
            ...s,
            tasks: s.tasks.map((t) =>
              t.id !== task.id
                ? t
                : {
                    ...t,
                    ...(patch.due !== undefined ? { due: patch.due } : {}),
                    ...(patch.time !== undefined ? { time: patch.time } : {}),
                    ...(patch.priority !== undefined ? { priority: (patch.priority || null) as Priority | null } : {}),
                    ...(patch.bucket !== undefined ? { bucket: patch.bucket } : {}),
                    ...(p ? { project_id: p.id, project: p.name, color: p.color, workspace: p.workspace, bucket: "To do" } : {}),
                  },
            ),
          }
        : s,
    );
    mark(task.id, true);
    const res = await editSsTask(task.id, patch);
    mark(task.id, false);
    if (!res.ok) setError(res.error);
    load(true);
  }

  /** "+ Add task" inside a group: the new task takes that group's project, column, due date or priority. */
  async function quickAdd(g: Group, title: string): Promise<string | null> {
    const fallback = projects.some((p) => p.id === prefs.lastProject) ? prefs.lastProject! : projects[0]?.id;
    const project = groupBy === "project" ? g.key : fallback;
    if (!project) return "No project to add to.";
    const due = groupBy === "due" ? (g.key === "today" ? todayS : g.key === "week" ? tomorrowS : g.key === "later" ? laterS : null) : null;
    const priority = groupBy === "priority" && g.key !== "none" ? g.key : null;
    const res = await addSsTask(project, title, due, priority);
    if (!res.ok) return res.error;
    if (groupBy === "progress" && g.key !== "to do") await editSsTask(res.id, { bucket: g.label });
    if (groupBy === "assignee" && g.key !== "none") {
      const a = await assignTask(res.id, g.key, true);
      if (!a.ok) setError(a.error);
    }
    if (prefs.tab === "by_me") setPref({ tab: "all" });
    load(true);
    return null;
  }
  const canAdd = (g: Group) => projects.length > 0 && g.droppable;

  /** Gives the task to someone, or takes it back; shows at once, then reloads. */
  async function assign(task: Task, person: Person, on: boolean) {
    setError(null);
    setState((s) =>
      s.status === "ready"
        ? {
            ...s,
            tasks: s.tasks.map((t) =>
              t.id !== task.id
                ? t
                : {
                    ...t,
                    assignee_ids: on ? [...(t.assignee_ids ?? []), person.id] : (t.assignee_ids ?? []).filter((x) => x !== person.id),
                    assignees: on ? [...t.assignees, person.name] : t.assignees.filter((x) => x !== person.name),
                  },
            ),
          }
        : s,
    );
    mark(task.id, true);
    const res = await assignTask(task.id, person.id, on);
    mark(task.id, false);
    if (!res.ok) setError(res.error);
    load(true);
  }

  /** What dropping a task on a group changes, for the current grouping. */
  function dropPatch(g: Group): Patch | null {
    if (!g.droppable) return null;
    if (groupBy === "project") return { project: g.key };
    if (groupBy === "priority") return { priority: g.key === "none" ? null : g.key };
    if (groupBy === "progress") return { bucket: g.label };
    return { due: g.key === "today" ? todayS : g.key === "week" ? tomorrowS : g.key === "later" ? laterS : null };
  }
  const dropProps = (g: Group) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragId || !g.droppable) return;
      e.preventDefault();
      setOver(g.key);
    },
    onDragLeave: () => setOver((o) => (o === g.key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(null);
      const t = tasks.find((x) => x.id === dragId);
      setDragId(null);
      if (t && groupBy === "assignee") {
        if (g.key !== "none" && !(t.assignee_ids ?? []).includes(g.key)) assign(t, { id: g.key, name: g.label }, true);
        return;
      }
      const patch = dropPatch(g);
      if (t && patch && !g.tasks.some((x) => x.id === t.id)) edit(t, patch);
    },
  });
  const dragProps = (t: Task) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", t.id);
      setDragId(t.id);
      setMenu(null);
    },
    onDragEnd: () => {
      setDragId(null);
      setOver(null);
    },
  });

  function dueChip(due: string | null) {
    if (!due) return null;
    const g = dueGroup(due, todayS, weekS);
    const text = due === todayS ? "Today" : due === tomorrowS ? "Tomorrow" : shortDate(due, todayS);
    const cls =
      g === "late"
        ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200"
        : g === "today"
          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
          : g === "week"
            ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"
            : "bg-surface-2 text-muted";
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium ${cls}`}>
        {g === "late" ? "⚠" : "📅"} {text}
      </span>
    );
  }

  function chips(t: Task, compact = false) {
    const p = PRIORITIES.find((x) => x.key === t.priority);
    return (
      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted">
        {groupBy !== "project" && (
          <span className="inline-flex max-w-[10rem] items-center gap-1 truncate rounded-full px-2 py-0.5" style={{ backgroundColor: tint(t.color || GRAY, 18) }} title={`${t.workspace} · ${t.project}`}>
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: t.color || GRAY }} />
            <span className="truncate">{t.project}</span>
          </span>
        )}
        {dueChip(t.due)}
        {p && p.key !== "medium" && groupBy !== "priority" && <span className={`rounded-full px-1.5 py-0.5 ${p.chip}`}>{p.label}</span>}
        {groupBy !== "progress" && (t.bucket ?? "").toLowerCase() === "in progress" && (
          <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-amber-700 dark:bg-amber-950 dark:text-amber-200">◐ In progress</span>
        )}
        {t.checks > 0 && (
          <span className={t.checked === t.checks ? "text-up" : ""}>
            ☑ {t.checked}/{t.checks}
          </span>
        )}
        {prefs.tab === "by_me" && t.assignees.length > 0 && !compact && <span className="truncate">→ {t.assignees.join(", ")}</span>}
        {t.assignees.length > 0 && (compact || prefs.tab !== "by_me") && (
          <span className="ml-auto flex -space-x-1" title={`Assigned to ${t.assignees.join(", ")}`}>
            {t.assignees.slice(0, 3).map((name) => (
              <span key={name} className="grid size-[22px] place-items-center rounded-full border-2 border-surface bg-accent/15 text-[9px] font-semibold text-accent">
                {initialsOf(name)}
              </span>
            ))}
            {t.assignees.length > 3 && <span className="grid size-5 place-items-center rounded-full border border-surface bg-surface-2 text-[9px]">+{t.assignees.length - 3}</span>}
          </span>
        )}
      </span>
    );
  }

  const tickBtn = (t: Task) => (
    <button
      type="button"
      onClick={() => tick(t)}
      disabled={busy.has(t.id)}
      aria-label={`Mark "${t.title}" done`}
      title="Mark done"
      className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-line text-[10px] text-transparent transition hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-600 disabled:opacity-50 dark:hover:bg-emerald-950"
    >
      ✓
    </button>
  );
  const href = (t: Task) => `${appUrl}/p/${t.project_id}?task=${t.id}`;

  /** One task: tick, title + chips (opens Task Hub), ⋯ menu. */
  function row(t: Task, card = false) {
    return (
      <div
        {...dragProps(t)}
        onClick={(e) => {
          // A click anywhere on the card (not on its tick or ⋯ buttons) opens the task panel.
          if (!(e.target as HTMLElement).closest("button, a, input")) setOpenTask(t.id);
        }}
        className={`group relative flex cursor-pointer items-start gap-2 ${
          card ? "rounded-lg border border-line bg-surface p-2 shadow-sm transition hover:shadow-md" : "px-3 py-1.5 hover:bg-surface-2"
        } ${dragId === t.id ? "opacity-40" : ""} ${busy.has(t.id) ? "animate-pulse" : ""}`}
      >
        {tickBtn(t)}
        <button type="button" onClick={() => setOpenTask(t.id)} className="min-w-0 flex-1 text-left" draggable={false} title="Open task">
          <span className={`${card ? "line-clamp-2" : "block truncate"} text-sm font-medium`}>{t.title}</span>
          {chips(t, card)}
        </button>
        <button
          type="button"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu((m) => (m?.id === t.id ? null : { id: t.id, rect }));
          }}
          aria-label="Task options"
          title="Assign, move to project, due date, priority, progress, delete"
          className={`shrink-0 rounded-md border border-line bg-surface px-1.5 text-base font-bold leading-6 text-fg shadow-sm hover:border-accent hover:text-accent ${menu?.id === t.id ? "border-accent text-accent" : ""}`}
        >
          ⋯
        </button>
        {menu?.id === t.id && (
          <TaskMenu
            anchor={menu.rect}
            task={t}
            projects={projects}
            dates={{ today: todayS, tomorrow: tomorrowS, nextWeek: nextWeekS }}
            onEdit={(patch) => edit(t, patch)}
            onAssign={(person, on) => assign(t, person, on)}
              onAssigned={() => load(true)}
              appUrl={appUrl}
            onClose={() => setMenu(null)}
            onDelete={() => deleteTask(t)}
            openHref={href(t)}
          />
        )}
      </div>
    );
  }

  const segBtn = (on: boolean) => `rounded-lg px-2.5 py-1 text-xs font-medium ${on ? "bg-surface shadow-sm" : "text-muted hover:text-fg"}`;
  const dropRing = (g: Group) => (over === g.key ? "ring-2 ring-accent ring-offset-1 ring-offset-surface" : "");

  return (
    <section
      className={`flex min-w-0 flex-col bg-surface ${full ? "fixed inset-0 z-[60] overflow-y-auto p-4 sm:p-6" : "rounded-2xl border border-line p-4 shadow-sm"}`}
      aria-modal={full || undefined}
      role={full ? "dialog" : undefined}
      aria-label={full ? "Task Hub" : undefined}
    >
      {/* Title row */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span aria-hidden className="text-lg">
          ✅
        </span>
        <h2 className="mr-auto truncate font-semibold">Task Hub</h2>
        {filters.has("high") ? (
          <span className="rounded-lg bg-surface-2 px-2 py-1 text-xs text-muted">Priority overview · Project / bucket</span>
        ) : (<>
        <div className="flex rounded-xl bg-surface-2 p-0.5" role="group" aria-label="View">
          <button type="button" onClick={() => setPref({ view: "list", viewChosen: true })} aria-pressed={prefs.view === "list"} className={segBtn(prefs.view === "list")}>
            ☰ List
          </button>
          <button
            type="button"
            onClick={() => {
              setPref({ view: "board", viewChosen: true });
              setFull(true);
            }}
            aria-pressed={prefs.view === "board"}
            className={segBtn(prefs.view === "board")}
            title="Board — opens full screen"
          >
            ▦ Board
          </button>
          <button
            type="button"
            onClick={() => {
              setPref({ view: "calendar", viewChosen: true });
              setFull(true);
            }}
            aria-pressed={prefs.view === "calendar"}
            className={segBtn(prefs.view === "calendar")}
            title="Calendar — opens full screen"
          >
            📅 Calendar
          </button>
        </div>
        <label className="flex items-center gap-1 text-xs text-muted" title="Group by">
          <span className="hidden 2xl:inline">Group</span>
          <select value={groupBy} onChange={(e) => setPref(prefs.tab === "by_me" ? { byMeGroupBy: e.target.value as GroupBy } : { groupBy: e.target.value as GroupBy })} className="rounded-lg border border-line bg-surface px-1.5 py-1 text-xs text-fg">
            <option value="project">Project</option>
            <option value="progress">Progress</option>
            <option value="due">Due date</option>
            <option value="priority">Priority</option>
            <option value="assignee">Assigned to</option>
          </select>
        </label>
        {prefs.view === "list" && (
        <button
          type="button"
          onClick={foldAll}
          disabled={!groups.length}
          title={allFolded ? "Expand all groups" : "Collapse all groups"}
          aria-label={allFolded ? "Expand all groups" : "Collapse all groups"}
          className="rounded-full border border-line px-2.5 py-1 text-xs hover:bg-surface-2 disabled:opacity-50"
        >
          {allFolded ? "⊞" : "⊟"}
        </button>
        )}
        </>)}
        {projects.length > 0 && (
          <button type="button" onClick={() => setAdding((a) => !a)} className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-white hover:opacity-90">
            {adding ? "✕ Close" : "+ Task"}
          </button>
        )}
        {workspaces.length > 0 && (
          <button type="button" onClick={() => setPanel((x) => (x === "project" ? null : "project"))} aria-pressed={panel === "project"} className="rounded-full border border-line px-2.5 py-1 text-xs hover:bg-surface-2" title="New project">
            + Project
          </button>
        )}
        {projects.length > 0 && (
          <button type="button" onClick={() => setPanel((x) => (x === "share" ? null : "share"))} aria-pressed={panel === "share"} className="rounded-full border border-line px-2.5 py-1 text-xs hover:bg-surface-2" title="Share a project by email">
            👥 Share
          </button>
        )}
        <button
          type="button"
          onClick={() => setFull((f) => !f)}
          title={full ? "Back to the dashboard (Esc)" : "Full screen"}
          aria-label={full ? "Exit full screen" : "Full screen"}
          className={`rounded-full border border-line px-2.5 py-1 text-xs hover:bg-surface-2 ${full ? "bg-surface-2 font-medium" : ""}`}
        >
          {full ? "✕ Close" : "⛶"}
        </button>
      </div>

      {panel === "project" && (
        <NewProject
          workspaces={workspaces}
          projects={projects}
          appUrl={appUrl}
          onDone={(id) => {
            setPanel(null);
            setFresh((f) => [...f, id]);
            load(true);
          }}
          onCancel={() => setPanel(null)}
        />
      )}
      {panel === "share" && <ShareProject projects={projects} appUrl={appUrl} onChanged={() => load(true)} onClose={() => setPanel(null)} />}
      {openTask &&
        (() => {
          const t = tasks.find((x) => x.id === openTask);
          return (
            <TaskPanel
              taskId={openTask}
              projects={projects}
              openHref={t ? href(t) : appUrl}
              onClose={() => setOpenTask(null)}
              onChanged={() => load(true)}
              onMove={async (projectId) => {
                if (t) await edit(t, { project: projectId });
              }}
              onAssign={async (person, on) => {
                if (t) await assign(t, person, on);
              }}
              onDelete={async () => {
                if (t && (await deleteTask(t))) setOpenTask(null);
              }}
            />
          );
        })()}
      {boardOf && (
        <ProjectBoard
          projectId={boardOf}
          projects={projects}
          appUrl={appUrl}
          onClose={() => setBoardOf(null)}
          onChanged={() => load(true)}
          onMembers={() => setMembersOf(boardOf)}
        />
      )}
      {membersOf && (
        <MembersPanel
          project={projects.find((p) => p.id === membersOf) ?? null}
          projectId={membersOf}
          appUrl={appUrl}
          onClose={() => setMembersOf(null)}
          onChanged={() => load(true)}
        />
      )}
      {adding && (
        <AddTask
          projects={projects}
          initialProject={prefs.lastProject}
          onAdded={(project) => {
            setPref({ lastProject: project, ...(prefs.tab === "by_me" ? { tab: "all" as Tab } : {}) });
            load(true);
          }}
        />
      )}

      {/* To me / By me */}
      <div role="tablist" className="mb-2 flex gap-1 rounded-xl bg-surface-2 p-1 text-sm">
        {(
          [
            ["all", "All", tasks],
            ["mine", "To me", mine],
            ["by_me", "By me", byMe],
          ] as const
        ).map(([key, label, list]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={prefs.tab === key}
            onClick={() => setPref({ tab: key })}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 font-medium ${prefs.tab === key ? "bg-surface shadow-sm" : "text-muted hover:text-fg"}`}
          >
            {label}
            <span className="rounded-full bg-line/70 px-1.5 text-xs">{list.length}</span>
            {lateCount(list) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs text-white">{lateCount(list)} late</span>}
          </button>
        ))}
      </div>

      {/* Search and filters */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search tasks…"
          className="min-w-0 flex-1 basis-40 rounded-lg border border-line bg-surface px-2.5 py-1 text-sm"
        />
        {FILTERS.map((f) => {
          const on = filters.has(f.key);
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setFilters((s) => {
                  const n = new Set(s);
                  if (on) n.delete(f.key);
                  else n.add(f.key);
                  return n;
                })
              }
              className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-accent bg-accent text-white" : "border-line hover:bg-surface-2"}`}
            >
              {f.label}
            </button>
          );
        })}
        {(filters.size > 0 || q) && (
          <button type="button" onClick={() => (setFilters(new Set()), setQ(""))} className="text-xs text-accent hover:underline">
            Clear
          </button>
        )}
      </div>

      {syncError && (
        <p className="mb-2 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:bg-amber-950/50 dark:text-amber-200" title={syncError}>
          Google Tasks sync: {syncError}
        </p>
      )}
      {error && (
        <p className="mb-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {state.status === "loading" && <p className="text-sm text-muted">Loading…</p>}
      {state.status === "error" && <p className="text-sm text-danger">{state.message}</p>}
      {state.status === "ready" && shown.length === 0 && (filters.has("high") || prefs.view !== "calendar") && (
        <p className="py-4 text-center text-sm text-muted">
          {filters.size || q ? "No tasks match." : prefs.tab === "by_me" ? "No open tasks given to others." : "Nothing on your plate 🎉"}
        </p>
      )}

      {/* Urgent & important: a compact, cross-project view, grouped without moving tasks. */}
      {filters.has("high") && shown.length > 0 && (
        <div className={`flex-1 space-y-2 overflow-y-auto pr-1 [scrollbar-width:thin] ${full ? "" : "max-h-[34rem]"}`}>
          {prioritySections.map((p) => (
            <details key={p.id} open className="overflow-hidden rounded-xl border border-line/70">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold" style={{ backgroundColor: tint(p.color, 14), borderLeft: `4px solid ${p.color}` }}>
                {p.project} <span className="text-xs font-normal text-muted">· {p.workspace}</span>
                <span className="ml-2 text-xs font-normal text-muted">{p.buckets.reduce((n, b) => n + b.tasks.length, 0)} tasks</span>
              </summary>
              <div className="space-y-1 p-2">
                {p.buckets.map((bucket) => (
                  <details key={bucket.name} open className="rounded-lg border border-line/60">
                    <summary className="cursor-pointer bg-surface-2/60 px-3 py-1.5 text-xs font-semibold">
                      {bucket.name} · {bucket.tasks.length}
                    </summary>
                    <ul className="divide-y divide-line/50">
                      {bucket.tasks.map((t) => (
                        <li key={t.id}>
                          <button type="button" onClick={() => setOpenTask(t.id)}
                            className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-surface-2">
                            <span className="min-w-0 flex-1 text-sm font-medium" dir="auto">{t.title}</span>
                            <span className={`rounded-full px-2 py-0.5 text-xs ${t.priority === "urgent" ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200" : "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200"}`}>
                              {t.priority === "urgent" ? "Urgent" : "Important"}
                            </span>
                            {t.due ? dueChip(t.due) : <span className="text-xs text-muted">No due date</span>}
                            <span className="text-xs text-muted">{t.assignees.length ? t.assignees.join(", ") : "Unassigned"}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}

      {/* List view */}
      {!filters.has("high") && prefs.view === "list" && shown.length > 0 && (
        <div className={`flex-1 space-y-2 overflow-y-auto p-0.5 pr-1 [scrollbar-width:thin] ${full ? "" : "max-h-[34rem]"}`}>
          {groups.map((g) => {
            const folded = isFolded(g.key);
            const late = lateCount(g.tasks);
            return (
              <div key={g.key} {...dropProps(g)} className={`overflow-hidden rounded-xl border border-line/70 transition ${dropRing(g)}`}>
                <div className="flex items-center pr-2" style={{ backgroundColor: tint(g.color, 14), borderLeft: `4px solid ${g.color}` }}>
                <button
                  type="button"
                  onClick={() => toggleFold(g.key)}
                  aria-expanded={!folded}
                  className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left"
                >
                  <span className="text-xs text-muted">{folded ? "▸" : "▾"}</span>
                  <span className="min-w-0 truncate text-sm font-semibold">{g.label}</span>
                  {g.sub && <span className="truncate text-xs text-muted">· {g.sub}</span>}
                  <span className="ml-auto flex items-center gap-1 text-xs">
                    {late > 0 && <span className="rounded-full bg-red-600 px-1.5 text-white">{late} late</span>}
                    <span className="rounded-full bg-surface/80 px-1.5 text-muted">{g.tasks.length}</span>
                  </span>
                </button>
                {groupBy === "project" && (
                  <button
                    type="button"
                    onClick={() => setBoardOf(g.key)}
                    title={`Open the ${g.label} board`}
                    className="rounded px-1.5 text-xs text-muted hover:bg-surface/80 hover:text-accent"
                  >
                    ▦ Board
                  </button>
                )}
                {membersBtn(g)}
                  {delProjectBtn(g)}
                </div>
                {!folded && canAdd(g) && <InlineAdd always onAdd={(title) => quickAdd(g, title)} />}
                {!folded &&
                  (g.tasks.length ? (
                    <ul className="divide-y divide-line/50">
                      {g.tasks.map((t) => (
                        <li key={t.id}>
                          {row(t)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-3 py-2 text-xs text-muted">{dragId ? "Drop here" : "No tasks"}</p>
                  ))}

              </div>
            );
          })}
        </div>
      )}

      {/* Board view */}
      {!filters.has("high") && prefs.view === "board" && shown.length > 0 && (
        <div className="-mx-1 flex flex-1 gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:thin]">
          {groups.map((g) =>
            isFolded(g.key) ? (
              <button
                key={g.key}
                type="button"
                {...dropProps(g)}
                onClick={() => toggleFold(g.key)}
                title={`Expand ${g.label}`}
                className={`flex w-10 shrink-0 flex-col items-center gap-2 rounded-xl bg-surface-2/70 py-2 transition ${dropRing(g)}`}
                style={{ borderTop: `4px solid ${g.color}` }}
              >
                <span className="rounded-full bg-surface/80 px-1.5 text-xs text-muted">{g.tasks.length}</span>
                <span className="text-sm font-semibold [writing-mode:vertical-rl]">{g.label}</span>
              </button>
            ) : (
              <div key={g.key} {...dropProps(g)} className={`flex shrink-0 flex-col rounded-xl bg-surface-2/70 transition ${full ? "w-72" : "w-60"} ${dropRing(g)}`} style={{ borderTop: `4px solid ${g.color}` }}>
                <div className="flex items-center gap-2 px-3 py-2" style={{ backgroundColor: tint(g.color, 10) }}>
                  <button type="button" onClick={() => toggleFold(g.key)} title="Collapse" className="text-xs text-muted hover:text-fg">
                    ◂
                  </button>
                  {groupBy === "project" ? (
                    <button
                      type="button"
                      onClick={() => setBoardOf(g.key)}
                      title={`Open the ${g.label} board`}
                      className="min-w-0 truncate text-left text-sm font-semibold hover:text-accent hover:underline"
                    >
                      {g.label}
                    </button>
                  ) : (
                    <span className="min-w-0 truncate text-sm font-semibold">{g.label}</span>
                  )}
                  {lateCount(g.tasks) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs text-white">{lateCount(g.tasks)}</span>}
                  <span className="ml-auto rounded-full bg-surface/80 px-1.5 text-xs text-muted">{g.tasks.length}</span>
                  {membersBtn(g)}
                  {delProjectBtn(g)}
                </div>
                {g.sub && (
                  <p className="-mt-1 px-3 pb-1 text-[11px] text-muted" style={{ backgroundColor: tint(g.color, 10) }}>
                    {g.sub}
                  </p>
                )}
                {canAdd(g) && (
                  <div className="pt-2">
                    <InlineAdd card always onAdd={(title) => quickAdd(g, title)} />
                  </div>
                )}
                <ul className={`min-h-16 space-y-2 overflow-y-auto p-2 [scrollbar-width:thin] ${full ? "max-h-[calc(100dvh-17rem)]" : "max-h-[30rem]"}`}>
                  {g.tasks.map((t) => (
                    <li key={t.id}>
                      {row(t, true)}
                    </li>
                  ))}
                  {!g.tasks.length && <li className="rounded-lg border border-dashed border-line p-3 text-center text-xs text-muted">{dragId ? "Drop here" : "No tasks"}</li>}
                </ul>

              </div>
            ),
          )}
        </div>
      )}
      {!filters.has("high") && prefs.view === "calendar" && state.status === "ready" && calendar()}
    </section>
  );

  /** Calendar view: tasks on their due dates; drag to another day to change it; unscheduled on the side. */
  function calendar() {
    const anchor = calAnchor ?? todayS;
    const startOf = (s: string) => shift(s, -utc(s).getUTCDay());
    const first = `${anchor.slice(0, 8)}01`;
    const start = calMode === "month" ? startOf(first) : startOf(anchor);
    const days = Array.from({ length: calMode === "month" ? 42 : 7 }, (_, i) => shift(start, i));
    const byDay = new Map<string, Task[]>();
    for (const t of shown) if (t.due) byDay.set(t.due, [...(byDay.get(t.due) ?? []), t]);
    const unscheduled = shown.filter((t) => !t.due);
    const move = (n: number) => {
      if (calMode === "week") return setCalAnchor(shift(anchor, n * 7));
      const d = utc(first);
      d.setUTCMonth(d.getUTCMonth() + n);
      setCalAnchor(iso(d));
    };
    const label =
      calMode === "month"
        ? monthFmt.format(utc(first))
        : `${dueFmt.format(utc(days[0]))} – ${dueFmt.format(utc(days[6]))} ${days[6].slice(0, 4)}`;
    const dropOn = (due: string | null) => ({
      onDragOver: (e: React.DragEvent) => {
        if (!dragId) return;
        e.preventDefault();
        setOver(`cal:${due}`);
      },
      onDragLeave: () => setOver((o) => (o === `cal:${due}` ? null : o)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(null);
        const t = tasks.find((x) => x.id === dragId);
        setDragId(null);
        if (t && t.due !== due) edit(t, { due });
      },
    });
    const ring = (due: string | null) => (over === `cal:${due}` ? "ring-2 ring-inset ring-accent" : "");
    const limit = calMode === "month" ? 3 : 50;

    const chip = (t: Task) => {
      const late = !!t.due && t.due < todayS;
      return (
        <div
          key={t.id}
          {...dragProps(t)}
          className={`group/chip relative flex cursor-grab items-center gap-1 rounded-md py-0.5 pl-1 pr-1.5 text-xs active:cursor-grabbing ${dragId === t.id ? "opacity-40" : ""}`}
          style={{ backgroundColor: tint(t.color || GRAY, 16), borderLeft: `3px solid ${t.color || GRAY}` }}
          title={`${t.title} · ${t.project}`}
        >
          <button
            type="button"
            onClick={() => tick(t)}
            disabled={busy.has(t.id)}
            aria-label={`Mark "${t.title}" done`}
            className="flex size-3.5 shrink-0 items-center justify-center rounded-full border border-current text-[8px] text-transparent opacity-60 hover:text-emerald-600 hover:opacity-100"
          >
            ✓
          </button>
          <button
            type="button"
            onClick={() => setOpenTask(t.id)}
            title="Open task"
            className={`min-w-0 flex-1 truncate text-left font-medium ${late ? "text-red-700 dark:text-red-300" : ""}`}
          >
            {t.priority === "urgent" && <span className="text-red-600">! </span>}
            {t.time && <span className="mr-1 font-normal text-muted">{clock12(t.time)}</span>}
            {t.title}
          </button>
          {menu?.id === t.id && (
            <TaskMenu
              anchor={menu.rect}
              task={t}
              projects={projects}
              dates={{ today: todayS, tomorrow: tomorrowS, nextWeek: nextWeekS }}
              onEdit={(patch) => edit(t, patch)}
              onAssign={(person, on) => assign(t, person, on)}
              onAssigned={() => load(true)}
              appUrl={appUrl}
              onClose={() => setMenu(null)}
              onDelete={() => deleteTask(t)}
              openHref={href(t)}
            />
          )}
        </div>
      );
    };

    async function addOn(day: string, title: string, time?: string) {
      const fallback = projects.some((p) => p.id === prefs.lastProject) ? prefs.lastProject! : projects[0]?.id;
      if (!fallback) return "No project to add to.";
      const res = await addSsTask(fallback, title, day || null, null);
      if (!res.ok) return res.error;
      if (time) await editSsTask(res.id, { time });
      if (prefs.tab === "by_me") setPref({ tab: "all" });
      load(true);
      return null;
    }

    // ---- Appointments (Google Calendar) and the week's hour grid ----
    const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    function apptsOn(day: string) {
      return appts
        .filter((e) => {
          const s0 = e.start.slice(0, 10);
          const e0 = e.end.slice(0, 10);
          if (e.allDay) return s0 <= day && day < e0;
          return s0 <= day && (day < e0 || (day === e0 && (s0 < day ? mins(e.end.slice(11, 16)) > 0 : true)));
        })
        .sort((a, b) => a.start.localeCompare(b.start));
    }
    const apptRange = (e: CalendarEvent) => `${clock12(e.start.slice(11, 16))} – ${clock12(e.end.slice(11, 16))}`;

    function weekGrid() {
      const HOUR = 48;
      const now = new Date(nowTick);
      const [nowH, nowM] = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
      const nowMin = nowH * 60 + nowM;
      const cols = "grid grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]";
      type Item = { key: string; top: number; bottom: number; lane: number; lanes: number; appt?: CalendarEvent; task?: Task };
      const layout = (day: string): Item[] => {
        const items: Item[] = [
          ...apptsOn(day)
            .filter((e) => !e.allDay)
            .map((e) => {
              const top = e.start.slice(0, 10) < day ? 0 : mins(e.start.slice(11, 16));
              const bottom = e.end.slice(0, 10) > day ? 1440 : mins(e.end.slice(11, 16));
              return { key: `a${e.id}${e.start}`, top, bottom: Math.max(bottom, top + 25), lane: 0, lanes: 1, appt: e };
            }),
          ...(byDay.get(day) ?? [])
            .filter((t) => t.time)
            .map((t) => ({ key: `t${t.id}`, top: mins(t.time!), bottom: mins(t.time!) + 45, lane: 0, lanes: 1, task: t })),
        ].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
        let cluster: Item[] = [];
        let end = -1;
        const finish = () => {
          const n = Math.max(1, ...cluster.map((c) => c.lane + 1));
          cluster.forEach((c) => (c.lanes = n));
        };
        for (const it of items) {
          if (it.top >= end) {
            finish();
            cluster = [];
          }
          const laneEnds = cluster.reduce<number[]>((acc, c) => ((acc[c.lane] = Math.max(acc[c.lane] ?? 0, c.bottom)), acc), []);
          const free = laneEnds.findIndex((x) => x <= it.top);
          it.lane = free === -1 ? laneEnds.length : free;
          cluster.push(it);
          end = Math.max(end, it.bottom);
        }
        finish();
        return items;
      };
      const minuteAt = (e: React.MouseEvent | React.DragEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        return Math.min(Math.max(0, Math.floor(((e.clientY - r.top) / HOUR) * 2) * 30), 23 * 60 + 30);
      };
      const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

      return (
        <div className="overflow-hidden rounded-xl border border-line bg-surface">
          <div className="overflow-x-auto">
            <div className="min-w-[680px]">
              {/* Day headings */}
              <div className={`${cols} border-b border-line bg-surface-2/40`}>
                <div className="self-end pb-1 pl-1 text-[10px] text-muted">{zoneLabel(zone)}</div>
                {days.map((day) => {
                  const isToday = day === todayS;
                  return (
                    <div key={day} className="flex flex-col items-center py-2">
                      <span className={`text-[11px] font-semibold uppercase tracking-wide ${isToday ? "text-accent" : "text-muted"}`}>
                        {WEEKDAYS[utc(day).getUTCDay()].slice(0, 3)}
                      </span>
                      <span className={`mt-0.5 grid size-9 place-items-center rounded-full text-lg ${isToday ? "bg-accent font-semibold text-white shadow" : ""}`}>
                        {Number(day.slice(8))}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* All day: appointments without a time and tasks without a time */}
              <div className={`${cols} border-b border-line`}>
                <div className="py-1.5 pl-1 text-[10px] leading-tight text-muted">All day</div>
                {days.map((day) => (
                  <div key={day} {...dropOn(day)} className={`min-h-9 space-y-0.5 border-l border-line/70 p-0.5 ${day === todayS ? "bg-accent/5" : ""} ${ring(day)}`}>
                    {apptsOn(day)
                      .filter((e) => e.allDay)
                      .map((e) => (
                        <a
                          key={e.id + e.start}
                          href={e.link ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`${e.title} · All day`}
                          className="block truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                          style={{ backgroundColor: e.color ?? "#64748b", color: textOn(e.color) }}
                        >
                          {e.title}
                        </a>
                      ))}
                    {(byDay.get(day) ?? []).filter((t) => !t.time).map(chip)}
                  </div>
                ))}
              </div>

              {/* Hours */}
              <div className={`relative overflow-y-auto [scrollbar-width:thin] ${full ? "max-h-[calc(100dvh-20rem)]" : "max-h-[560px]"}`} ref={(el) => {
                if (el && !el.dataset.scrolled) {
                  el.dataset.scrolled = "1";
                  el.scrollTop = Math.max(7, Math.floor(nowMin / 60) - 1) * HOUR;
                }
              }}>
                <div className={cols} style={{ height: 24 * HOUR }}>
                  <div className="relative">
                    {Array.from({ length: 23 }, (_, h) => (
                      <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[10px] text-muted" style={{ top: (h + 1) * HOUR }}>
                        {clock12(hhmm((h + 1) * 60), true)}
                      </span>
                    ))}
                  </div>
                  {days.map((day) => (
                    <div
                      key={day}
                      className={`relative cursor-pointer border-l border-line/70 ${day === todayS ? "bg-accent/[0.04]" : ""} ${over === `slot:${day}` ? "bg-accent/10" : ""}`}
                      style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR / 2 - 1}px, color-mix(in srgb, var(--line) 45%, transparent) ${HOUR / 2 - 1}px ${HOUR / 2}px, transparent ${HOUR / 2}px ${HOUR - 1}px, var(--line) ${HOUR - 1}px ${HOUR}px)` }}
                      onClick={(e) => {
                        if (e.target !== e.currentTarget || projects.length === 0) return;
                        setAddSlot({ day, time: hhmm(minuteAt(e)) });
                      }}
                      onDragOver={(e) => {
                        if (!dragId) return;
                        e.preventDefault();
                        setOver(`slot:${day}`);
                      }}
                      onDragLeave={() => setOver((o) => (o === `slot:${day}` ? null : o))}
                      onDrop={(e) => {
                        e.preventDefault();
                        setOver(null);
                        const t = tasks.find((x) => x.id === dragId);
                        setDragId(null);
                        if (t) edit(t, { due: day, time: hhmm(minuteAt(e)) });
                      }}
                    >
                      {layout(day).map((it) => {
                        const style = {
                          top: (it.top / 60) * HOUR + 1,
                          height: Math.max(22, ((it.bottom - it.top) / 60) * HOUR - 2),
                          left: `calc(${(it.lane / it.lanes) * 100}% + 2px)`,
                          width: `calc(${100 / it.lanes}% - 4px)`,
                        };
                        if (it.appt) {
                          const e = it.appt;
                          return (
                            <a
                              key={it.key}
                              href={e.link ?? undefined}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`${e.title} · ${apptRange(e)}${e.location ? ` · ${e.location}` : ""}`}
                              className="absolute overflow-hidden rounded-lg px-1.5 py-0.5 text-[11px] leading-tight shadow-sm ring-1 ring-surface transition hover:z-10 hover:brightness-110"
                              style={{ ...style, backgroundColor: e.color ?? "#64748b", color: textOn(e.color) }}
                            >
                              <span className="block truncate font-semibold">{e.title}</span>
                              <span className="block truncate opacity-85">{apptRange(e)}</span>
                            </a>
                          );
                        }
                        const t = it.task!;
                        const late = !!t.due && (t.due < todayS || (t.due === todayS && mins(t.time!) < nowMin));
                        return (
                          <div
                            key={it.key}
                            {...dragProps(t)}
                            onClick={(e) => {
                              if (!(e.target as HTMLElement).closest("button")) setOpenTask(t.id);
                            }}
                            title={`${t.title} · ${clock12(t.time!)} · ${t.project}`}
                            className={`absolute flex cursor-pointer gap-1 overflow-hidden rounded-lg border border-line bg-surface px-1.5 py-0.5 text-[11px] leading-tight shadow-sm transition hover:z-10 hover:shadow-md ${dragId === t.id ? "opacity-40" : ""}`}
                            style={{ ...style, borderLeft: `4px solid ${t.color || GRAY}` }}
                          >
                            <button
                              type="button"
                              onClick={() => tick(t)}
                              aria-label={`Mark "${t.title}" done`}
                              className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border border-muted text-[8px] text-transparent hover:border-emerald-600 hover:text-emerald-600"
                            >
                              ✓
                            </button>
                            <span className="min-w-0">
                              <span className={`block truncate font-semibold ${late ? "text-red-700 dark:text-red-300" : ""}`}>
                                {t.priority === "urgent" && <span className="text-red-600">! </span>}
                                {t.title}
                              </span>
                              <span className="block truncate text-muted">
                                {clock12(t.time!)} · {t.project}
                              </span>
                            </span>
                          </div>
                        );
                      })}
                      {day === todayS && (
                        <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: (nowMin / 60) * HOUR }}>
                          <div className="absolute -left-1.5 -top-1.5 size-3 rounded-full bg-red-500" />
                          <div className="h-0.5 bg-red-500" />
                        </div>
                      )}
                      {addSlot?.day === day && (
                        <div className="absolute inset-x-1 z-30 rounded-lg border border-accent bg-surface p-1 shadow-lg" style={{ top: (mins(addSlot.time) / 60) * HOUR }}>
                          <p className="px-0.5 pb-0.5 text-[10px] font-medium text-accent">{clock12(addSlot.time)}</p>
                          <DayAdd
                            onAdd={(title) => addOn(day, title, addSlot.time)}
                            onClose={() => setAddSlot(null)}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setCalAnchor(null)} className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium hover:bg-surface-2">
              Today
            </button>
            <button type="button" onClick={() => move(-1)} aria-label="Previous" className="rounded-lg px-2 py-1 text-sm hover:bg-surface-2">
              ‹
            </button>
            <button type="button" onClick={() => move(1)} aria-label="Next" className="rounded-lg px-2 py-1 text-sm hover:bg-surface-2">
              ›
            </button>
            <span className="text-sm font-semibold">{label}</span>
            <div className="ml-auto flex rounded-xl bg-surface-2 p-0.5">
              {(["week", "month"] as const).map((m) => (
                <button key={m} type="button" onClick={() => setCalMode(m)} aria-pressed={calMode === m} className={segBtn(calMode === m)}>
                  {m === "week" ? "Week" : "Month"}
                </button>
              ))}
            </div>
          </div>
          {calMode === "week" ? weekGrid() : (
          <div className="overflow-hidden rounded-xl border border-line">
            <div className="grid grid-cols-7 border-b border-line bg-surface-2/60 text-center text-xs font-medium text-muted">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-1.5">
                  <span className="hidden sm:inline">{d}</span>
                  <span className="sm:hidden">{d.slice(0, 2)}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {days.map((day) => {
                const items = (byDay.get(day) ?? []).sort((a, b) => a.title.localeCompare(b.title));
                const inMonth = day.slice(0, 7) === first.slice(0, 7);
                const isToday = day === todayS;
                const all = moreDay === day;
                return (
                  <div
                    key={day}
                    {...dropOn(day)}
                    className={`group/day relative flex flex-col gap-1 border-b border-r border-line/70 p-1 [&:nth-child(7n)]:border-r-0 ${
                      calMode === "month" ? (full ? "min-h-[7.5rem]" : "min-h-[6rem]") : "min-h-[22rem]"
                    } ${inMonth ? "" : "bg-surface-2/40 text-muted"} ${isToday ? "bg-accent/5" : ""} ${ring(day)}`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`flex size-6 items-center justify-center rounded-full text-xs ${isToday ? "bg-accent font-semibold text-white" : ""}`}
                      >
                        {Number(day.slice(8))}
                      </span>
                      {projects.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setAddDay(addDay === day ? null : day)}
                          aria-label={`Add a task on ${day}`}
                          title="Add a task on this day"
                          className="rounded px-1 text-sm leading-none text-accent opacity-0 hover:bg-surface-2 group-hover/day:opacity-100 focus:opacity-100"
                        >
                          +
                        </button>
                      )}
                    </div>
                    {apptsOn(day).slice(0, all ? 99 : 2).map((e) => (
                      <a
                        key={e.id + e.start}
                        href={e.link ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${e.title} · ${e.allDay ? "All day" : apptRange(e)}`}
                        className="flex items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: e.color ?? "#64748b", color: textOn(e.color) }}
                      >
                        <span className="truncate">
                          {!e.allDay && <span className="opacity-80">{clock12(e.start.slice(11, 16))} </span>}
                          {e.title}
                        </span>
                      </a>
                    ))}
                    {apptsOn(day).length > 2 && !all && <span className="text-[10px] text-muted">+{apptsOn(day).length - 2} appointments</span>}
                    {(all ? items : items.slice(0, limit)).map(chip)}
                    {items.length > limit && (
                      <button type="button" onClick={() => setMoreDay(all ? null : day)} className="text-left text-[11px] text-muted hover:text-fg">
                        {all ? "Show less" : `+${items.length - limit} more`}
                      </button>
                    )}
                    {addDay === day && <DayAdd onAdd={(title) => addOn(day, title)} onClose={() => setAddDay(null)} />}
                  </div>
                );
              })}
            </div>
          </div>
          )}
        </div>

        {/* Unscheduled: drop here to clear a due date. */}
        <aside {...dropOn(null)} className={`flex w-full shrink-0 flex-col rounded-xl bg-surface-2/70 lg:w-64 ${ring(null)}`}>
          <div className="flex items-center gap-2 px-3 py-2">
            <span className="text-sm font-semibold">Unscheduled</span>
            <span className="ml-auto rounded-full bg-surface/80 px-1.5 text-xs text-muted">{unscheduled.length}</span>
          </div>
          <ul className={`space-y-2 overflow-y-auto p-2 [scrollbar-width:thin] ${full ? "max-h-[calc(100dvh-14rem)]" : "max-h-[30rem]"}`}>
            {unscheduled.map((t) => (
              <li key={t.id}>{row(t, true)}</li>
            ))}
            {!unscheduled.length && <li className="rounded-lg border border-dashed border-line p-3 text-center text-xs text-muted">No tasks without a date</li>}
          </ul>
          {projects.length > 0 && <InlineAdd card onAdd={(title) => addOn("", title)} />}
        </aside>
      </div>
    );
  }
}

/** "+" on a calendar day: a one-line box for a task due that day. */
function DayAdd({ onAdd, onClose }: { onAdd: (title: string) => Promise<string | null>; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || busy) return;
        setBusy(true);
        const err = await onAdd(title.trim());
        setBusy(false);
        if (err) setError(err);
        else onClose();
      }}
    >
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onBlur={() => !title.trim() && onClose()}
        placeholder="New task…"
        disabled={busy}
        maxLength={300}
        className="w-full rounded-md border border-accent bg-surface px-1.5 py-0.5 text-xs"
      />
      {error && <p className="text-[11px] text-danger">{error}</p>}
    </form>
  );
}

/** "+ Add task" at the foot of a group or board column: type a title, Enter adds it. */
function InlineAdd({ onAdd, card = false, always = false }: { onAdd: (title: string) => Promise<string | null>; card?: boolean; always?: boolean }) {
  const [open, setOpen] = useState(always);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    setError(null);
    const err = await onAdd(t);
    setBusy(false);
    if (err) return setError(err);
    setTitle(""); // stays open for the next one
  }

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex w-full items-center gap-1.5 text-left text-xs font-medium text-accent hover:bg-surface-2 ${card ? "rounded-b-xl px-3 py-2" : "border-t border-line/50 px-3 py-1.5"}`}
      >
        <span className="text-base leading-none">+</span> Add task
      </button>
    );
  return (
    <form onSubmit={submit} className={`space-y-1 ${card ? "px-2 pb-2" : "border-t border-line/50 px-3 py-1.5"}`}>
      <div className="flex gap-1.5">
        <input
          autoFocus={!always}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && (setOpen(always), setTitle(""))}
          placeholder={always ? "+ Add task — type and press Enter" : "Task name, then Enter"}
          maxLength={300}
          disabled={busy}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1 text-sm"
        />
        <button type="submit" disabled={busy || !title.trim()} className="rounded-lg bg-accent px-2.5 text-xs font-medium text-white disabled:opacity-50">
          {busy ? "…" : "Add"}
        </button>
        {!always && <button type="button" onClick={() => (setOpen(false), setTitle(""))} aria-label="Cancel" className="px-1 text-muted hover:text-fg">
          ✕
        </button>}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </form>
  );
}

/** ⋯ on a task: due date, priority, progress and project, applied at once. */
function TaskMenu({
  anchor,
  task,
  projects,
  dates,
  onEdit,
  onAssign,
  onAssigned,
  appUrl,
  onClose,
  onDelete,
  openHref,
}: {
  anchor: DOMRect;
  task: Task;
  projects: Project[];
  dates: { today: string; tomorrow: string; nextWeek: string };
  onEdit: (patch: Patch) => void;
  onAssign: (person: Person, on: boolean) => void;
  onAssigned: () => void;
  appUrl: string;
  onClose: () => void;
  onDelete: () => void;
  openHref: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // The menu floats over the page at the ⋯ button; scrolling the page closes it.
    const onScroll = (e: Event) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);
  const W = 264;
  const left = Math.max(8, Math.min(anchor.right - W, window.innerWidth - W - 8));
  // Open on the side with more room, and never taller than that room, so nothing is cut off.
  const roomBelow = window.innerHeight - anchor.bottom - 12;
  const roomAbove = anchor.top - 12;
  const below = roomBelow >= 430 || roomBelow >= roomAbove;
  const pos: React.CSSProperties = below
    ? { left, top: anchor.bottom + 4, maxHeight: Math.max(220, roomBelow) }
    : { left, bottom: window.innerHeight - anchor.top + 4, maxHeight: Math.max(220, roomAbove) };
  const workspaces = [...new Set(projects.map((p) => p.workspace))];
  const people = projects.find((p) => p.id === task.project_id)?.people ?? [];
  const quick = "rounded-full border border-line px-2 py-0.5 text-xs hover:bg-surface-2";
  const label = "text-[11px] font-semibold uppercase tracking-wide text-muted";
  const progress = (task.bucket ?? "To do").toLowerCase();

  return (
    <div ref={ref} role="dialog" aria-label="Task options" style={pos} className="fixed z-[70] w-[264px] space-y-3 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-3 text-sm shadow-xl" draggable={false}>
      <div className="space-y-1.5">
        <p className={label}>Assigned to</p>
        {people.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {people.map((p) => {
              const on = (task.assignee_ids ?? []).includes(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onAssign(p, !on)}
                  title={on ? `Take back from ${p.name}` : `Assign to ${p.name}`}
                  className={`inline-flex items-center gap-1 rounded-full py-0.5 pl-0.5 pr-2 text-xs ${on ? "bg-accent text-white" : "border border-line hover:bg-surface-2"}`}
                >
                  <span className={`flex size-5 items-center justify-center rounded-full text-[10px] font-semibold ${on ? "bg-white/25" : "bg-surface-2"}`}>
                    {p.name
                      .split(/\s+/)
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")
                      .toUpperCase()}
                  </span>
                  {p.name.split(/\s+/)[0]}
                  {on && " ✓"}
                </button>
              );
            })}
          </div>
        )}
        <AssignByEmail taskId={task.id} appUrl={appUrl} onAssigned={onAssigned} />
      </div>
      {projects.length > 0 && (
        <div className="space-y-1.5">
          <p className={label}>Move to project</p>
          <select value={task.project_id} onChange={(e) => onEdit({ project: e.target.value })} className="w-full rounded-lg border border-line bg-surface px-2 py-1 text-sm" aria-label="Project">
            {!projects.some((p) => p.id === task.project_id) && <option value={task.project_id}>{task.project}</option>}
            {workspaces.map((w) => (
              <optgroup key={w} label={w}>
                {projects
                  .filter((p) => p.workspace === w)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      <div className="space-y-1.5">
        <p className={label}>Due date</p>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={quick} onClick={() => onEdit({ due: dates.today })}>
            Today
          </button>
          <button type="button" className={quick} onClick={() => onEdit({ due: dates.tomorrow })}>
            Tomorrow
          </button>
          <button type="button" className={quick} onClick={() => onEdit({ due: dates.nextWeek })}>
            Next week
          </button>
          {task.due && (
            <button type="button" className={`${quick} text-danger`} onClick={() => onEdit({ due: null })}>
              Clear
            </button>
          )}
        </div>
        <input type="date" value={task.due ?? ""} onChange={(e) => onEdit({ due: e.target.value || null })} className="w-full rounded-lg border border-line bg-surface px-2 py-1 text-sm" aria-label="Due date" />
      </div>
      <div className="space-y-1.5">
        <p className={label}>Priority</p>
        <div className="flex flex-wrap gap-1">
          {PRIORITIES.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => onEdit({ priority: task.priority === p.key ? null : p.key })}
              className={`rounded-full px-2 py-0.5 text-xs ${task.priority === p.key ? p.chip : "border border-line hover:bg-surface-2"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <p className={label}>Progress</p>
        <div className="flex gap-1">
          {PROGRESS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => progress !== p.key && onEdit({ bucket: p.label })}
              className={`flex-1 rounded-lg px-2 py-1 text-xs ${progress === p.key ? "bg-accent text-white" : "border border-line hover:bg-surface-2"}`}
            >
              {p.key === "to do" ? "○ " : "◐ "}
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={onDelete}
        className="w-full rounded-lg border border-danger/40 px-2 py-1.5 text-sm text-danger hover:bg-danger-soft"
      >
        🗑 Delete task
      </button>
      <div className="flex justify-between border-t border-line pt-2 text-xs">
        <a href={openHref} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
          Open in Task Hub ↗
        </a>
        <button type="button" onClick={onClose} className="text-muted hover:text-fg">
          Close
        </button>
      </div>
    </div>
  );
}

/** Quick add: title, project, due date and priority; the task is assigned to SS. */
function AddTask({ projects, initialProject, onAdded }: { projects: Project[]; initialProject: string | null; onAdded: (project: string) => void }) {
  const [title, setTitle] = useState("");
  const [project, setProject] = useState(projects.some((p) => p.id === initialProject) ? initialProject! : (projects[0]?.id ?? ""));
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workspaces = [...new Set(projects.map((p) => p.workspace))];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    const res = await addSsTask(project, title, due || null, priority || null);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setTitle("");
    setDue("");
    setPriority("");
    onAdded(project);
  }

  const field = "rounded-lg border border-line bg-surface px-2 py-1.5 text-sm";
  return (
    <form onSubmit={submit} className="mb-3 space-y-2 rounded-xl border border-line bg-surface-2/60 p-2">
      <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New task…" maxLength={300} className={`${field} w-full`} />
      <div className="flex flex-wrap gap-2">
        <select value={project} onChange={(e) => setProject(e.target.value)} className={`${field} min-w-0 flex-1`} aria-label="Project">
          {workspaces.map((w) => (
            <optgroup key={w} label={w}>
              {projects
                .filter((p) => p.workspace === w)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={field} aria-label="Due date" />
        <select value={priority} onChange={(e) => setPriority(e.target.value)} className={field} aria-label="Priority">
          <option value="">Priority</option>
          {PRIORITIES.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
        <button type="submit" disabled={busy || !title.trim()} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
          {busy ? "Adding…" : "Add"}
        </button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </form>
  );
}

/** Shows an invite link with Copy and WhatsApp buttons. */
const PROJECT_COLORS = ["#0ea5e9", "#6366f1", "#8b5cf6", "#ec4899", "#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#64748b"];

/** "+ Project": name, workspace and colour. */
function NewProject({
  workspaces,
  projects,
  appUrl,
  onDone,
  onCancel,
}: {
  workspaces: Workspace[];
  projects: Project[];
  appUrl: string;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [ws, setWs] = useState(workspaces[0]?.id ?? "");
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [picked, setPicked] = useState<string[]>([]);
  const [emails, setEmails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After creating: invite links to hand out and anyone who couldn't be added.
  const [after, setAfter] = useState<{ id: string; invites: { token: string; email: string }[]; problems: string[] } | null>(null);

  // People already working in this workspace (from its projects) to add with one click.
  const wsName = workspaces.find((w) => w.id === ws)?.name;
  const people = [...new Map(projects.filter((p) => p.workspace === wsName).flatMap((p) => p.people ?? []).map((x) => [x.id, x])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const toggle = (id: string) => setPicked((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));

  if (after) {
    return (
      <div className="mb-3 space-y-2 rounded-xl border border-line bg-surface-2/60 p-3">
        <p className="text-sm font-medium">✅ Project created.</p>
        {after.problems.map((p) => (
          <p key={p} className="text-xs text-danger">
            {p}
          </p>
        ))}
        {after.invites.map((i) => (
          <InviteLink key={i.token} appUrl={appUrl} token={i.token} email={i.email} />
        ))}
        <button type="button" onClick={() => onDone(after.id)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">
          Done
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        setError(null);
        const res = await addSsProject(ws, name, color);
        if (!res.ok) {
          setBusy(false);
          return setError(res.error);
        }
        const invites: { token: string; email: string }[] = [];
        const problems: string[] = [];
        for (const id of picked) {
          const r = await setProjectMember(res.id, id, "add");
          if (!r.ok) problems.push(`${people.find((x) => x.id === id)?.name ?? "Someone"}: ${r.error}`);
        }
        for (const email of emails.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)) {
          const r = await shareProject(res.id, email);
          if (!r.ok) problems.push(`${email}: ${r.error}`);
          else if (r.data.status === "invited") invites.push({ token: r.data.token, email: r.data.email });
        }
        setBusy(false);
        if (invites.length || problems.length) setAfter({ id: res.id, invites, problems });
        else onDone(res.id);
      }}
      className="mb-3 space-y-2 rounded-xl border border-line bg-surface-2/60 p-2"
    >
      <div className="flex flex-wrap gap-2">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onCancel()} placeholder="New project name…" maxLength={120} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />
        <select
          value={ws}
          onChange={(e) => {
            setWs(e.target.value);
            setPicked([]);
          }}
          aria-label="Workspace"
          className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted">👥 Members</p>
        {people.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {people.map((x) => {
              const on = picked.includes(x.id);
              return (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => toggle(x.id)}
                  aria-pressed={on}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-accent bg-accent/10 font-medium text-accent" : "border-line hover:bg-surface"}`}
                >
                  {x.name}
                  {on && " ✓"}
                </button>
              );
            })}
          </div>
        )}
        <input
          value={emails}
          onChange={(e) => setEmails(e.target.value)}
          placeholder="…or add by email (separate with commas)"
          className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
        />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PROJECT_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setColor(c)}
            aria-label={`Colour ${c}`}
            aria-pressed={color === c}
            className={`size-6 rounded-full ${color === c ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : ""}`}
            style={{ backgroundColor: c }}
          />
        ))}
        <button type="button" onClick={onCancel} className="ml-auto rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2">
          Cancel
        </button>
        <button type="submit" disabled={busy || !name.trim()} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Creating…" : "Create project"}
        </button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </form>
  );
}

/** "Share": give someone access to a project by email (or an invite link). */
function ShareProject({ projects, appUrl, onChanged, onClose }: { projects: Project[]; appUrl: string; onChanged: () => void; onClose: () => void }) {
  const [project, setProject] = useState(projects[0]?.id ?? "");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const workspaces = [...new Set(projects.map((p) => p.workspace))];
  const people = projects.find((p) => p.id === project)?.people ?? [];
  return (
    <div className="mb-3 space-y-2 rounded-xl border border-line bg-surface-2/60 p-2">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!email.trim() || busy) return;
          setBusy(true);
          setMsg(null);
          const res = await shareProject(project, email);
          setBusy(false);
          if (!res.ok) return setMsg({ error: res.error });
          if (res.data.status === "added") {
            setMsg({ ok: `${res.data.name} can now see this project.` });
            setEmail("");
          } else setMsg({ invite: { token: res.data.token, email: res.data.email } });
          onChanged();
        }}
        className="flex flex-wrap gap-2"
      >
        <select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm">
          {workspaces.map((w) => (
            <optgroup key={w} label={w}>
              {projects
                .filter((p) => p.workspace === w)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
        <EmailInput value={email} onChange={setEmail} placeholder="Email to share with…" className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />
        <button type="submit" disabled={busy || !email.trim()} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {busy ? "Sharing…" : "Share"}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2">
          Close
        </button>
      </form>
      {people.length > 0 && <p className="text-xs text-muted">On this project: {people.map((p) => p.name).join(", ")}</p>}
      {msg && "ok" in msg && <p className="text-xs text-up">{msg.ok}</p>}
      {msg && "error" in msg && <p className="text-xs text-danger">{msg.error}</p>}
      {msg && "invite" in msg && <InviteLink appUrl={appUrl} token={msg.invite.token} email={msg.invite.email} />}
    </div>
  );
}

/** A project's members, in a window over the dashboard. Project owners add workspace people (or anyone by email), remove them and make owners. */
function MembersPanel({
  project,
  projectId,
  appUrl,
  onClose,
  onChanged,
}: {
  project: Project | null;
  projectId: string;
  appUrl: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof projectMembers>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [email, setEmail] = useState("");

  const load = useCallback(async () => setData(await projectMembers(projectId)), [projectId]);
  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [load, onClose]);

  async function change(user: string, action: "add" | "remove" | "owner" | "member", label?: string) {
    if (action === "remove" && !confirm(`Remove ${label} from ${project?.name ?? "this project"}? Their tasks stay in the project.`)) return;
    setBusy(true);
    setMsg(null);
    const res = await setProjectMember(projectId, user, action);
    setBusy(false);
    if (!res.ok) return setMsg({ error: res.error });
    await load();
    onChanged();
  }

  async function addByEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    const res = await shareProject(projectId, email);
    setBusy(false);
    if (!res.ok) return setMsg({ error: res.error });
    if (res.data.status === "added") {
      setMsg({ ok: `${res.data.name} added.` });
      setEmail("");
    } else setMsg({ invite: { token: res.data.token, email: res.data.email } });
    await load();
    onChanged();
  }

  const d = data?.ok ? data.data : null;
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Project members"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-2xl"
      >
        <div className="flex items-center gap-2">
          <span className="size-3 rounded-full" style={{ background: project?.color ?? GRAY }} aria-hidden />
          <h3 className="min-w-0 flex-1 truncate font-semibold">👥 {project?.name ?? "Project"} — members</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded px-1.5 text-muted hover:text-fg">
            ✕
          </button>
        </div>

        {!data && <p className="text-sm text-muted">Loading…</p>}
        {data && !data.ok && <p className="text-sm text-danger">{data.error}</p>}

        {d && (
          <>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {d.members.map((m) => (
                <li key={m.id} className="flex items-center gap-2 px-3 py-2">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent/15 text-[11px] font-semibold text-accent">{initialsOf(m.name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {m.name}
                      {m.id === d.me && <span className="text-muted"> (you)</span>}
                    </span>
                    <span className="block truncate text-xs text-muted">{m.email}</span>
                  </span>
                  {m.role === "owner" && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">Owner</span>}
                  {m.guest && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">Guest</span>}
                  {d.can_manage && m.id !== d.me && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => change(m.id, m.role === "owner" ? "member" : "owner")}
                        className="rounded-md border border-line px-1.5 py-0.5 text-[11px] hover:bg-surface-2"
                        title={m.role === "owner" ? "Make a regular member" : "Make an owner (manages the project)"}
                      >
                        {m.role === "owner" ? "Remove owner" : "Make owner"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => change(m.id, "remove", m.name)}
                        aria-label={`Remove ${m.name}`}
                        title="Remove from the project"
                        className="rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-danger-soft hover:text-danger"
                      >
                        ✕
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>

            {(d.invites ?? []).length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-muted">Invited — not joined yet</p>
                <ul className="divide-y divide-line rounded-xl border border-dashed border-line">
                  {(d.invites ?? []).map((i) => (
                    <li key={i.token} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                      <span className="min-w-0 flex-1 truncate">✉️ {i.email}</span>
                      {d.can_manage && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (!confirm(`Cancel the invite for ${i.email}? The link will stop working.`)) return;
                            const res = await cancelInvite(i.token);
                            if (!res.ok) return setMsg({ error: res.error });
                            await load();
                          }}
                          className="rounded-md border border-danger/40 px-1.5 py-0.5 text-[11px] text-danger hover:bg-danger-soft"
                        >
                          Cancel invite
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {d.can_manage ? (
              <div className="space-y-2">
                {d.candidates.length > 0 && (
                  <select
                    value=""
                    disabled={busy}
                    onChange={(e) => e.target.value && change(e.target.value, "add")}
                    aria-label="Add someone from the workspace"
                    className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
                  >
                    <option value="">＋ Add someone from {project?.workspace ?? "the workspace"}…</option>
                    {d.candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <form onSubmit={addByEmail} className="flex gap-2">
                  <EmailInput value={email} onChange={setEmail} placeholder="…or add by email" className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />
                  <button type="submit" disabled={busy || !email.trim()} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                    Add
                  </button>
                </form>
                <p className="text-[11px] text-muted">Members see all the tasks in this project, assigned or not; guests (people from outside) see only their own; owners manage the project.</p>
              </div>
            ) : (
              <p className="text-xs text-muted">Only the project&apos;s owners can change its members.</p>
            )}
            {msg && "ok" in msg && <p className="text-xs text-up">{msg.ok}</p>}
            {msg && "error" in msg && <p className="text-xs text-danger">{msg.error}</p>}
            {msg && "invite" in msg && <InviteLink appUrl={appUrl} token={msg.invite.token} email={msg.invite.email} />}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function initialsOf(name: string) {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}
