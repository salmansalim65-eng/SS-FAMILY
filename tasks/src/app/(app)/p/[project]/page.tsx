"use client";

import { groupTasksByAssignee, saraBucketsFirst } from "@/lib/assignee-groups";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Avatar, projectPeople, useAppData } from "@/components/data";
import { drag, TASK_SELECT, TaskCard } from "@/components/task-card";
import { TaskDrawer } from "@/components/task-drawer";
import { addDaysKey, dmy, todayKey } from "@/lib/dates";
import { supabase } from "@/lib/supabase/client";

// One colour per column, in order (repeats after the last) — the same as the dashboard's board.
const COLUMN_COLORS = ["#1f3a5f", "#2f6f62", "#7a3b3f", "#6b4e71", "#a67c2e", "#3f6e4a", "#4a6c8c", "#8c5a3c", "#4d5d8a", "#6e7f5c", "#5c6b73", "#9a6b4f"]; // muted, "English" tones: navy, teal, burgundy, plum, antique gold, racing green, slate, terracotta, indigo, sage, graphite, tan
const FILTERS = [
  { key: "late", label: "⚠ Late" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "high", label: "Urgent & important" },
  { key: "unassigned", label: "Not assigned" },
];
import type { Bucket, Task } from "@/lib/types";

function Board() {
  const { project: projectId } = useParams<{ project: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const data = useAppData();
  const { projects, workspaces, me } = data;
  const project = projects.find((p) => p.id === projectId);
  const workspace = workspaces.find((w) => w.id === project?.workspace_id);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [showPeople, setShowPeople] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [open, setOpen] = useState<string | null>(search.get("task"));
  const [over, setOver] = useState<string | null>(null);
  // Where a dragged task would land: before the task at `index` in that column.
  const [dropAt, setDropAt] = useState<{ bucket: string; index: number } | null>(null);
  // A column being dragged to a new place, and the column it would go before.
  const [dragCol, setDragCol] = useState<string | null>(null);
  const [colOver, setColOver] = useState<string | null>(null);
  const [showDone, setShowDone] = useState<Record<string, boolean>>({}); // completed tasks open, per column
  // The SS Dashboard's views: search, Late / Today / This week / Urgent & important / Not assigned, one person.
  const [query, setQuery] = useState("");
  const [views, setViews] = useState<Set<string>>(new Set());
  const [person, setPerson] = useState("");
  const [groupBy, setGroupBy] = useState<"bucket" | "assignee">("bucket");
  // Board or Calendar (remembered in this browser); the calendar's month as its first day.
  const [mode, setMode] = useState<"board" | "calendar">("board");
  const [month, setMonth] = useState(() => `${todayKey().slice(0, 7)}-01`);
  const [dayOver, setDayOver] = useState<string | null>(null);
  useEffect(() => {
    try {
      if (localStorage.getItem("tasks.boardMode") === "calendar") setMode("calendar");
    } catch {}
  }, []);
  function chooseMode(m: "board" | "calendar") {
    setMode(m);
    try {
      localStorage.setItem("tasks.boardMode", m);
    } catch {}
  }
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const sb = supabase();
    const [b, t] = await Promise.all([
      sb
        .from("buckets")
        .select("*")
        .eq("project_id", projectId)
        .order("position"),
      sb
        .from("tasks")
        .select(TASK_SELECT)
        .eq("project_id", projectId)
        .order("position")
        .order("created_at"),
    ]);
    setBuckets((b.data ?? []) as Bucket[]);
    setTasks((t.data ?? []) as Task[]);
  }, [projectId]);

  useEffect(() => {
    load();
    const ch = supabase()
      .channel(`board-${projectId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tasks",
          filter: `project_id=eq.${projectId}`,
        },
        () => load(),
      )
      .subscribe();
    return () => {
      supabase().removeChannel(ch);
    };
  }, [load, projectId]);

  // Who can be given a task here: the people who can open this project.
  const assignable = useMemo(
    () => projectPeople(data, projectId),
    [data, projectId],
  );
  // Project owners manage the project (people, settings, delete).
  const canManagePeople =
    !!me &&
    data.projectMembers.some(
      (x) => x.project_id === projectId && x.user_id === me.id && x.role === "owner",
    );
  const [takeover, setTakeover] = useState<{ user_id: string; created_at: string } | null>(null);
  useEffect(() => {
    supabase()
      .from("project_takeovers")
      .select("user_id, created_at")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .then(({ data: rows }) => setTakeover((rows?.[0] as { user_id: string; created_at: string } | undefined) ?? null));
  }, [projectId]);

  // A drag that ends anywhere (dropped outside, or Esc) clears the drop markers.
  useEffect(() => {
    const clear = () => {
      setDropAt(null);
      setOver(null);
      setColOver(null);
    };
    window.addEventListener("dragend", clear);
    return () => window.removeEventListener("dragend", clear);
  }, []);

  const doneBucket = buckets.find((b) => b.name.toLowerCase() === "done");

  async function patch(task: Task, change: Partial<Task>) {
    setTasks((ts) =>
      ts.map((t) => (t.id === task.id ? { ...t, ...change } : t)),
    );
    const { error } = await supabase()
      .from("tasks")
      .update(change)
      .eq("id", task.id);
    if (error) {
      setError(error.message);
      load();
    }
  }

  /** Open tasks of a column in board order. */
  const openIn = (bucketId: string) =>
    tasks.filter((t) => t.bucket_id === bucketId && !t.done).sort((a, b) => a.position - b.position);

  /** Drops the dragged task into a column, before the open task at `index` (or at the end). */
  function dropOn(bucket: Bucket, index?: number) {
    const t = drag.task;
    drag.task = null;
    setOver(null);
    setDropAt(null);
    if (!t) return;
    const list = openIn(bucket.id).filter((x) => x.id !== t.id);
    const at = Math.max(0, Math.min(index ?? list.length, list.length));
    const prev = list[at - 1]?.position;
    const next = list[at]?.position;
    const position =
      prev !== undefined && next !== undefined ? (prev + next) / 2 : prev !== undefined ? prev + 1 : next !== undefined ? next - 1 : 1;
    if (t.bucket_id === bucket.id && t.position === position) return;
    const change: Partial<Task> = { bucket_id: bucket.id, position };
    // Into "Done" completes the task; out of it reopens.
    if (doneBucket && t.bucket_id !== bucket.id) change.done = bucket.id === doneBucket.id;
    patch(t, change);
  }

  /** Moves a dragged column before `target` (or to the end), renumbering the columns. */
  async function moveColumn(target: string | null) {
    const from = dragCol;
    setDragCol(null);
    setColOver(null);
    if (!from || from === target) return;
    const order = buckets.filter((b) => b.id !== from);
    const at = target ? order.findIndex((b) => b.id === target) : order.length;
    const moved = buckets.find((b) => b.id === from);
    if (!moved) return;
    order.splice(at < 0 ? order.length : at, 0, moved);
    const renumbered = order.map((b, i) => ({ ...b, position: i + 1 }));
    setBuckets(renumbered);
    const sb = supabase();
    const changed = renumbered.filter((b) => buckets.find((x) => x.id === b.id)?.position !== b.position);
    const results = await Promise.all(changed.map((b) => sb.from("buckets").update({ position: b.position }).eq("id", b.id)));
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      setError(failed.error.message);
      load();
    }
  }

  function toggle(t: Task) {
    const done = !t.done;
    const change: Partial<Task> = { done };
    if (doneBucket && done) change.bucket_id = doneBucket.id;
    if (doneBucket && !done && t.bucket_id === doneBucket.id)
      change.bucket_id = buckets[0]?.id ?? null;
    patch(t, change);
  }

  async function addForAssignee(userId: string | null, title: string) {
    const bucket = buckets.find((b) => b.id !== doneBucket?.id);
    if (!bucket) return setError("Add an open bucket first.");
    const position = Math.max(0, ...tasks.filter((t) => t.bucket_id === bucket.id).map((t) => t.position)) + 1;
    const sb = supabase();
    const { data: created, error } = await sb.from("tasks").insert({
      project_id: projectId, bucket_id: bucket.id, title, position, done: false,
    }).select("id").single();
    if (error || !created) return setError(error?.message ?? "Could not create task.");
    if (userId) {
      const { error: assignmentError } = await sb.from("task_assignees").insert({ task_id: created.id, user_id: userId });
      if (assignmentError) setError("Task created, but assignment failed: " + assignmentError.message);
    }
    load();
  }

  async function addTask(bucket: Bucket, title: string) {
    const position =
      Math.max(
        0,
        ...tasks
          .filter((t) => t.bucket_id === bucket.id)
          .map((t) => t.position),
      ) + 1;
    const { error } = await supabase()
      .from("tasks")
      .insert({
        project_id: projectId,
        bucket_id: bucket.id,
        title,
        position,
        done: bucket.id === doneBucket?.id,
      });
    if (error) return setError(error.message);
    load();
  }

  async function addBucket() {
    const name = prompt("New bucket name");
    if (!name?.trim()) return;
    const { error } = await supabase()
      .from("buckets")
      .insert({
        project_id: projectId,
        name: name.trim(),
        position: (buckets.at(-1)?.position ?? 0) + 1,
      });
    if (error) return setError(error.message);
    load();
  }

  async function renameBucket(b: Bucket) {
    const name = prompt("Column name", b.name);
    if (!name?.trim() || name.trim() === b.name) return;
    await supabase()
      .from("buckets")
      .update({ name: name.trim() })
      .eq("id", b.id);
    load();
  }

  async function deleteBucket(b: Bucket) {
    const n = tasks.filter((t) => t.bucket_id === b.id).length;
    if (
      !confirm(
        `Delete the bucket "${b.name}"?${n ? ` Its ${n} task${n === 1 ? "" : "s"} move to the first bucket.` : ""}`,
      )
    )
      return;
    const first = buckets.find((x) => x.id !== b.id);
    if (first)
      await supabase()
        .from("tasks")
        .update({ bucket_id: first.id })
        .eq("bucket_id", b.id);
    await supabase().from("buckets").delete().eq("id", b.id);
    load();
  }

  if (!project) return <p className="text-sm text-muted">Loading project…</p>;
  const today = todayKey();
  const weekEnd = addDaysKey(today, 6);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtering = views.size > 0 || person !== "" || words.length > 0;
  const assigneeIds = (t: Task) => {
    const ids = (t.task_assignees ?? []).map((a) => a.user_id);
    const link = t.sara_meeting_task_links;
    return (Array.isArray(link) ? link.length > 0 : !!link) ? [...ids, "__sara_ai__"] : ids;
  };
  const passes = (t: Task) => {
    if (!filtering) return true;
    const ids = assigneeIds(t);
    if (views.has("late") && !(t.due_date && t.due_date < today)) return false;
    if (views.has("today") && t.due_date !== today) return false;
    if (views.has("week") && !(t.due_date && t.due_date >= today && t.due_date <= weekEnd)) return false;
    if (views.has("high") && t.priority !== "urgent" && t.priority !== "important") return false;
    if (views.has("unassigned") && ids.length > 0) return false;
    if (person && !ids.includes(person)) return false;
    if (words.length) {
      const names = ids.map((id) => data.people.get(id)?.full_name ?? "").join(" ");
      const hay = `${t.title} ${names}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  };
  const openCount = tasks.filter((t) => !t.done).length;
  const linkedSaraBuckets = new Set(tasks.filter((t) => assigneeIds(t).includes("__sara_ai__") && t.bucket_id).map((t) => t.bucket_id!));
  const displayBuckets = saraBucketsFirst(buckets, linkedSaraBuckets);
  const assigneeLabel = (id: string | null) => id === "__sara_ai__" ? "Sara (AI)" : id
    ? (data.people.get(id)?.full_name || data.people.get(id)?.email || "Unknown assignee")
    : "Unassigned";
  const assigneeGroups = groupTasksByAssignee(
    tasks.filter((t) => passes(t) && (!views.has("high") || !t.done)),
    assigneeIds,
    person,
  ).sort((a, b) => a.id === b.id ? 0 : a.id === "__sara_ai__" ? -1 : b.id === "__sara_ai__" ? 1 : a.id === null ? 1 : b.id === null ? -1 : assigneeLabel(a.id).localeCompare(assigneeLabel(b.id)));
  const shownOpen = tasks.filter((t) => !t.done && passes(t)).length;

  /** A new due date from the calendar; moving an open task's date later (or off) needs a reason, as in the task panel. */
  async function setDue(t: Task, due: string | null) {
    if (t.due_date === due) return;
    const postpone = !!t.due_date && !t.done && (due === null || due > t.due_date);
    if (!postpone) return patch(t, { due_date: due });
    const reason = prompt(`Why is the due date moving from ${dmy(t.due_date!)} to ${due ? dmy(due) : "no date"}?\n(The project owner sees this reason.)`);
    if (reason === null) return;
    if (!reason.trim()) return setError("Write a reason to move the due date later.");
    const { error } = await supabase().rpc("postpone_task", { p_task: t.id, p_due: due, p_reason: reason.trim() });
    if (error) return setError(error.message);
    load();
  }

  async function addOnDay(day: string) {
    const first = buckets[0];
    if (!first) return setError("Add a bucket first.");
    const title = prompt(`New task on ${dmy(day)}`)?.trim();
    if (!title) return;
    const position = Math.max(0, ...tasks.filter((t) => t.bucket_id === first.id).map((t) => t.position)) + 1;
    const { error } = await supabase().from("tasks").insert({ project_id: projectId, bucket_id: first.id, title, position, due_date: day });
    if (error) return setError(error.message);
    load();
  }

  /** Calendar: tasks on their due dates (drag to another day, or to "No date"); undated tasks on the side. */
  function calendarView() {
    const colorOf = (t: Task) => {
      const i = buckets.findIndex((b) => b.id === t.bucket_id);
      return t.done ? "#94a3b8" : COLUMN_COLORS[(i < 0 ? 0 : i) % COLUMN_COLORS.length];
    };
    const shown = tasks.filter(passes);
    const undated = shown.filter((t) => !t.done && !t.due_date);
    const firstDow = (new Date(`${month}T00:00:00Z`).getUTCDay() + 6) % 7;
    const start = addDaysKey(month, -firstDow);
    const days = Array.from({ length: 42 }, (_, i) => addDaysKey(start, i));
    const byDay = new Map<string, Task[]>();
    for (const t of shown) if (t.due_date) byDay.set(t.due_date, [...(byDay.get(t.due_date) ?? []), t]);
    const shiftMonth = (n: number) => {
      const d = new Date(`${month}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + n, 1);
      setMonth(d.toISOString().slice(0, 10));
    };
    const dropOn = (due: string | null) => (e: React.DragEvent) => {
      e.preventDefault();
      setDayOver(null);
      const t = drag.task;
      drag.task = null;
      if (t) setDue(t, due);
    };
    const chip = (t: Task) => (
      <div
        key={t.id}
        draggable
        onDragStart={(e) => {
          drag.task = t;
          e.dataTransfer.setData("text/plain", t.title);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          drag.task = null;
          setDayOver(null);
        }}
        onClick={() => setOpen(t.id)}
        title={t.title}
        style={{ borderLeft: `3px solid ${colorOf(t)}`, background: `color-mix(in srgb, ${colorOf(t)} 10%, transparent)` }}
        className={`cursor-pointer truncate rounded px-1.5 py-0.5 text-xs ${t.done ? "text-muted line-through" : ""}`}
        dir="auto"
      >
        {t.title}
      </div>
    );
    return (
      <div className="flex min-h-[70dvh] flex-1 gap-3">
        <aside
          onDragOver={(e) => {
            e.preventDefault();
            setDayOver("none");
          }}
          onDragLeave={() => setDayOver((d) => (d === "none" ? null : d))}
          onDrop={dropOn(null)}
          className={`hidden w-56 shrink-0 flex-col rounded-xl border bg-surface-2 p-2 md:flex ${dayOver === "none" ? "border-accent" : "border-line"}`}
        >
          <p className="px-1 pb-1 text-sm font-semibold">
            No date <span className="text-xs font-normal text-muted">({undated.length})</span>
          </p>
          <p className="px-1 pb-2 text-[11px] text-muted">Drag a task onto a day to plan it; back here to clear the date.</p>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">{undated.map(chip)}</div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-2 flex items-center gap-2">
            <button type="button" onClick={() => shiftMonth(-1)} className="rounded-full border border-line bg-surface px-2.5 py-0.5 hover:bg-surface-2" aria-label="Previous month">
              ‹
            </button>
            <h3 className="min-w-40 text-center font-semibold">
              {new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}T00:00:00Z`))}
            </h3>
            <button type="button" onClick={() => shiftMonth(1)} className="rounded-full border border-line bg-surface px-2.5 py-0.5 hover:bg-surface-2" aria-label="Next month">
              ›
            </button>
            <button type="button" onClick={() => setMonth(`${today.slice(0, 7)}-01`)} className="rounded-full border border-line bg-surface px-3 py-0.5 text-sm hover:bg-surface-2">
              Today
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => (
              <div key={w} className="pb-1">
                {w}
              </div>
            ))}
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-1">
            {days.map((day) => {
              const list = byDay.get(day) ?? [];
              const inMonth = day.slice(0, 7) === month.slice(0, 7);
              const isToday = day === today;
              return (
                <div
                  key={day}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDayOver(day);
                  }}
                  onDragLeave={() => setDayOver((d) => (d === day ? null : d))}
                  onDrop={dropOn(day)}
                  className={`group flex min-h-20 flex-col overflow-hidden rounded-lg border p-1 ${dayOver === day ? "border-accent bg-accent/10" : isToday ? "border-accent/60 bg-surface" : "border-line bg-surface"} ${inMonth ? "" : "opacity-50"}`}
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span className={`text-xs ${isToday ? "rounded-full bg-accent px-1.5 font-semibold text-white" : day < today ? "text-muted" : ""}`}>{Number(day.slice(8))}</span>
                    <button type="button" onClick={() => addOnDay(day)} className="text-xs text-muted opacity-0 hover:text-accent group-hover:opacity-100" title="Add a task on this day">
                      ＋
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">{list.map(chip)}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/w/${project.workspace_id}`}
          className="text-sm text-muted hover:text-fg"
        >
          {workspace?.name} /
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <span
            className="size-3 rounded-full"
            style={{ background: project.color }}
            aria-hidden
          />
          {project.name}
        </h1>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setShowPeople(true)}
          className="flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-1.5 pr-3 text-sm hover:bg-surface-2"
          title="Who can open this project"
        >
          <span className="flex -space-x-2">
            {assignable.slice(0, 4).map((p) => (
              <Avatar key={p.id} person={p} size="xs" />
            ))}
          </span>
          👥 Members ({assignable.length})
        </button>
        {workspace?.role !== "guest" && (
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="rounded-full border border-line bg-surface px-3 py-1 text-sm hover:bg-surface-2"
            title="Rename, colour, archive or delete this project"
          >
            ⚙ Project
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="View" className="mr-1 flex rounded-full border border-line bg-surface p-0.5 text-sm">
          {(
            [
              ["board", "▦ Board"],
              ["calendar", "📅 Calendar"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => chooseMode(m)}
              className={`rounded-full px-3 py-0.5 ${mode === m ? "bg-accent text-white" : "text-muted hover:text-fg"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Search tasks"
          placeholder="🔍 Search tasks"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`w-48 rounded-full border bg-surface px-3 py-1 text-sm outline-none focus:border-accent ${query ? "border-accent" : "border-line"}`}
        />
        {FILTERS.map((v) => {
          const on = views.has(v.key);
          return (
            <button
              key={v.key}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setViews((cur) => {
                  const n = new Set(cur);
                  if (on) n.delete(v.key);
                  else n.add(v.key);
                  return n;
                })
              }
              className={`rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent text-white" : "border-line bg-surface hover:bg-surface-2"}`}
            >
              {v.label}
            </button>
          );
        })}
        <select
          aria-label="Assigned to"
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          className={`rounded-full border px-3 py-1 text-sm outline-none ${person ? "border-accent bg-accent text-white" : "border-line bg-surface"}`}
        >
          <option value="">Assigned to: anyone</option>
          {tasks.some((t) => assigneeIds(t).includes("__sara_ai__")) && <option value="__sara_ai__">Assigned to: Sara (AI)</option>}
          {assignable.map((p) => (
            <option key={p.id} value={p.id}>
              Assigned to: {p.full_name || p.email}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs text-muted">
          Group
          <select aria-label="Group tasks by" value={groupBy} onChange={(e) => setGroupBy(e.target.value as "bucket" | "assignee")}
            className="rounded-lg border border-line bg-surface px-2 py-1 text-sm text-fg">
            <option value="bucket">Bucket</option>
            <option value="assignee">Assigned to</option>
          </select>
        </label>
        {filtering && (
          <>
            <span className="text-xs text-muted">
              {shownOpen} of {openCount} open tasks shown
            </span>
            <button
              type="button"
              onClick={() => {
                setViews(new Set());
                setPerson("");
                setGroupBy("bucket");
                setQuery("");
              }}
              className="rounded-full px-2 py-1 text-xs text-muted hover:text-fg"
            >
              ✕ Clear
            </button>
          </>
        )}
      </div>
      {error && (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {takeover && (
        <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
          🛡 {data.people.get(takeover.user_id)?.full_name || "The workspace owner"} took ownership of this project on{" "}
          {new Date(takeover.created_at).toLocaleDateString("en-GB")}.
        </p>
      )}
      {mode === "calendar" && calendarView()}
      {mode === "board" && groupBy === "assignee" && (
        <div className="flex flex-1 items-start gap-3 overflow-x-auto pb-4 [scrollbar-width:thin]">
          {assigneeGroups.map((group, index) => {
            const cc = COLUMN_COLORS[index % COLUMN_COLORS.length];
            const name = assigneeLabel(group.id);
            const key = "assignee:" + (group.id ?? "unassigned");
            const ordered = [...group.tasks].sort((a, b) => (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") || a.position - b.position);
            const openItems = ordered.filter((t) => !t.done);
            const doneItems = ordered.filter((t) => t.done);
            const canAssign = group.id === null || assignable.some((p) => p.id === group.id);
            const renderItem = (task: Task) => (
              <div key={task.id} className="space-y-1">
                <p className="px-1 text-xs text-muted">{buckets.find((b) => b.id === task.bucket_id)?.name || "No bucket"}</p>
                <TaskCard task={task} color={cc} onOpen={() => setOpen(task.id)} onToggle={() => toggle(task)} />
              </div>
            );
            return (
              <section key={key} className="flex max-h-[calc(100dvh-9rem)] w-72 shrink-0 flex-col overflow-hidden rounded-xl"
                style={{ backgroundColor: `color-mix(in srgb, ${cc} 7%, transparent)`, borderTop: `4px solid ${cc}` }}>
                <div className="flex items-center gap-2 px-3 pb-2 pt-2.5"
                  style={{ backgroundColor: `color-mix(in srgb, ${cc} 16%, transparent)` }}>
                  <h3 className="min-w-0 flex-1 truncate text-sm font-bold" title={name} style={{ color: cc }}>{name}</h3>
                  <span className="rounded-full px-2 text-xs font-semibold text-white" style={{ backgroundColor: cc }}>{openItems.length}</span>
                </div>
                {canAssign && <AddTask onAdd={(title) => addForAssignee(group.id, title)} />}
                <div className="min-h-10 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {openItems.map(renderItem)}
                  {doneItems.length > 0 && (
                    <>
                      <button type="button" onClick={() => setShowDone((s) => ({ ...s, [key]: !s[key] }))}
                        className="w-full rounded-lg px-2 py-1 text-left text-xs text-muted hover:bg-surface hover:text-fg">
                        {showDone[key] ? "▾" : "▸"} Completed tasks ({doneItems.length})
                      </button>
                      {showDone[key] && doneItems.map(renderItem)}
                    </>
                  )}
                </div>
              </section>
            );
          })}
          {assigneeGroups.length === 0 && <p className="text-sm text-muted">No matching tasks.</p>}
        </div>
      )}
      {mode === "board" && groupBy === "bucket" && views.has("high") && (
        <div className="space-y-3">
          <p className="text-xs text-muted">Urgent & important · grouped by bucket</p>
          {displayBuckets.map((b) => {
            const cc = COLUMN_COLORS[buckets.findIndex((original) => original.id === b.id) % COLUMN_COLORS.length];
            const items = tasks.filter((t) => t.bucket_id === b.id && !t.done && passes(t))
              .sort((a, b) => (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") || a.position - b.position);
            if (!items.length) return null;
            return (
              <details key={b.id} open className="rounded-xl border border-line">
                <summary className="cursor-pointer px-3 py-2 text-sm font-semibold" style={{ borderLeft: `4px solid ${cc}` }}>
                  {b.name} <span className="text-xs font-normal text-muted">· {items.length}</span>
                </summary>
                <div className="grid gap-2 p-2 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map((task) => <TaskCard key={task.id} task={task} color={cc} onOpen={() => setOpen(task.id)} onToggle={() => toggle(task)} />)}
                </div>
              </details>
            );
          })}
          {tasks.some((task) => !task.done && passes(task) && !buckets.some((b) => b.id === task.bucket_id)) && (
            <details open className="rounded-xl border border-line">
              <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">No bucket</summary>
              <div className="grid gap-2 p-2 sm:grid-cols-2 xl:grid-cols-3">
                {tasks.filter((task) => !task.done && passes(task) && !buckets.some((b) => b.id === task.bucket_id))
                  .sort((a, b) => (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") || a.title.localeCompare(b.title))
                  .map((task) => <TaskCard key={task.id} task={task} onOpen={() => setOpen(task.id)} onToggle={() => toggle(task)} />)}
              </div>
            </details>
          )}
          {!tasks.some((task) => !task.done && passes(task)) && <p className="text-sm text-muted">No matching tasks.</p>}
        </div>
      )}
      <div className={`flex flex-1 items-start gap-3 overflow-x-auto pb-4 ${mode === "calendar" || groupBy === "assignee" || views.has("high") ? "hidden" : ""}`}>
        {displayBuckets.map((b) => {
          const cc = COLUMN_COLORS[buckets.findIndex((original) => original.id === b.id) % COLUMN_COLORS.length];
          const all = tasks.filter((t) => t.bucket_id === b.id && passes(t));
          const list = all.filter((t) => !t.done).sort((x, y) => x.position - y.position);
          const done = all.filter((t) => t.done);
          return (
            <section
              key={b.id}
              onDragOver={(e) => {
                if (dragCol) {
                  e.preventDefault();
                  setColOver(b.id);
                  return;
                }
                if (!drag.task) return;
                e.preventDefault();
                setOver(b.id);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setOver(null);
                setDropAt((d) => (d?.bucket === b.id ? null : d));
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragCol) return moveColumn(b.id);
                dropOn(b, dropAt?.bucket === b.id ? dropAt.index : undefined);
              }}
              className={`flex max-h-[calc(100dvh-9rem)] w-72 shrink-0 flex-col rounded-2xl bg-surface-2 ${over === b.id ? "ring-2 ring-accent" : ""} ${
                colOver === b.id && dragCol !== b.id ? "border-l-4 border-accent" : ""
              } ${dragCol === b.id ? "opacity-40" : ""}`}
              style={{ backgroundColor: `color-mix(in srgb, ${cc} 7%, transparent)`, borderTop: `4px solid ${cc}` }}
            >
              <div
                className="flex cursor-grab items-center gap-2 rounded-t-xl px-3 pb-2 pt-2.5 active:cursor-grabbing"
                style={{ backgroundColor: `color-mix(in srgb, ${cc} 16%, transparent)` }}
                draggable
                title="Drag to move the bucket"
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", b.name);
                  setDragCol(b.id);
                }}
                onDragEnd={() => {
                  setDragCol(null);
                  setColOver(null);
                }}
              >
                <span aria-hidden className="text-xs" style={{ color: cc }}>⠿</span>
                <button
                  type="button"
                  onDoubleClick={() => renameBucket(b)}
                  title="Double-click to rename"
                  className="min-w-0 flex-1 truncate text-left text-sm font-bold"
                  style={{ color: cc }}
                >
                  {b.name}
                </button>
                <span className="rounded-full px-2 text-xs font-semibold text-white" style={{ backgroundColor: cc }}>{list.length}</span>
                <button
                  type="button"
                  onClick={() => deleteBucket(b)}
                  aria-label={`Delete ${b.name}`}
                  className="text-xs text-muted hover:text-danger"
                >
                  ✕
                </button>
              </div>
              {b.due_date && (
                <p className="px-3 pt-1 text-xs">
                  <span className={`rounded-full px-2 py-0.5 font-medium ${b.due_date < todayKey() ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200" : "bg-surface text-muted"}`}>
                    {b.due_date < todayKey() ? "⚠ " : "📅 "}Bucket due {dmy(b.due_date)}
                  </span>
                </p>
              )}
              <AddTask onAdd={(title) => addTask(b, title)} />
              <div className="min-h-10 flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                {list.map((t, i) => (
                  <div
                    key={t.id}
                    onDragOver={(e) => {
                      if (!drag.task || dragCol) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      const index = e.clientY < r.top + r.height / 2 ? i : i + 1;
                      if (dropAt?.bucket !== b.id || dropAt.index !== index) setDropAt({ bucket: b.id, index });
                    }}
                  >
                    {dropAt?.bucket === b.id && dropAt.index === i && drag.task?.id !== t.id && (
                      <div className="mb-2 h-1 rounded-full" style={{ backgroundColor: cc }} aria-hidden />
                    )}
                    <TaskCard task={t} color={cc} onOpen={() => setOpen(t.id)} onToggle={() => toggle(t)} />
                  </div>
                ))}
                {dropAt?.bucket === b.id && dropAt.index === list.length && list.length > 0 && (
                  <div className="h-1 rounded-full" style={{ backgroundColor: cc }} aria-hidden />
                )}
                {done.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowDone((s) => ({ ...s, [b.id]: !s[b.id] }))}
                      className="w-full rounded-lg px-2 py-1 text-left text-xs text-muted hover:bg-surface hover:text-fg"
                    >
                      {showDone[b.id] ? "▾" : "▸"} Completed tasks ({done.length})
                    </button>
                    {showDone[b.id] &&
                      done.map((t) => (
                        <TaskCard
                          key={t.id}
                          task={t}
                          color={cc}
                          onOpen={() => setOpen(t.id)}
                          onToggle={() => toggle(t)}
                        />
                      ))}
                  </>
                )}
              </div>
            </section>
          );
        })}
        <button
          type="button"
          onDragOver={(e) => {
            if (!dragCol) return;
            e.preventDefault();
            setColOver("end");
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragCol) moveColumn(null);
          }}
          onClick={addBucket}
          className="w-56 shrink-0 rounded-2xl border-2 border-dashed border-line px-3 py-3 text-sm text-muted hover:text-fg"
        >
          ＋ Add bucket
        </button>
      </div>
      {showSettings && (
        <ProjectSettings
          projectId={projectId}
          canDelete={canManagePeople}
          taskCount={tasks.length}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showPeople && (
        <ProjectPeople
          projectId={projectId}
          canManage={canManagePeople}
          onClose={() => setShowPeople(false)}
        />
      )}
      {open && (
        <TaskDrawer
          taskId={open}
          buckets={buckets}
          assignable={assignable}
          onClose={() => {
            setOpen(null);
            if (search.get("task")) router.replace(`/p/${projectId}`);
          }}
          onChanged={load}
        />
      )}
    </div>
  );
}

const COLOURS = [
  "#6366f1",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
  "#64748b",
];

/** Rename, recolour, archive or delete a project. Deleting is for owners/admins and the project's creator. */
function ProjectSettings({
  projectId,
  canDelete,
  taskCount,
  onClose,
}: {
  projectId: string;
  canDelete: boolean;
  taskCount: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const { projects, reload } = useAppData();
  const project = projects.find((p) => p.id === projectId);
  const [name, setName] = useState(project?.name ?? "");
  const [color, setColor] = useState(project?.color ?? COLOURS[0]!);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!project) return null;

  async function save() {
    if (!name.trim()) return setError("The project needs a name.");
    setBusy(true);
    setError(null);
    const { data, error } = await supabase()
      .from("projects")
      .update({ name: name.trim(), color })
      .eq("id", projectId)
      .select("id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!data?.length) return setError("You can't change this project.");
    await reload();
    onClose();
  }

  async function archive() {
    if (
      !confirm(
        `Archive "${project!.name}"? It disappears from the list for everyone; its tasks are kept.`,
      )
    )
      return;
    setBusy(true);
    const { data, error } = await supabase()
      .from("projects")
      .update({ archived: true })
      .eq("id", projectId)
      .select("id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!data?.length) return setError("You can't archive this project.");
    await reload();
    router.replace(`/w/${project!.workspace_id}`);
  }

  async function remove() {
    const typed = prompt(
      `Delete "${project!.name}" for good?\n\nIts ${taskCount} task${taskCount === 1 ? "" : "s"}, columns, checklists and comments are deleted too. This cannot be undone.\n\nPress OK to delete (the name is filled in for you):`,
      project!.name,
    );
    if (typed === null) return;
    if (typed.trim() !== project!.name.trim())
      return setError("The name didn't match, so nothing was deleted.");
    setBusy(true);
    const { data, error } = await supabase()
      .from("projects")
      .delete()
      .eq("id", projectId)
      .select("id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!data?.length)
      return setError(
        "Only the workspace owner/admin or the person who made this project can delete it.",
      );
    await reload();
    router.replace(`/w/${project!.workspace_id}`);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-sm flex-col gap-4 overflow-y-auto bg-surface p-4 shadow-xl"
      >
        <div className="flex items-center gap-2">
          <span
            className="size-3 rounded-full"
            style={{ background: color }}
            aria-hidden
          />
          <h2 className="min-w-0 flex-1 truncate font-semibold">
            {project.name} · Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full px-2 text-muted hover:text-fg"
          >
            ✕
          </button>
        </div>
        {error && (
          <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <section className="space-y-3 rounded-xl border border-line p-3">
          <label className="block text-sm font-medium">
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              dir="auto"
              className="mt-1 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm font-normal outline-none focus:border-accent"
            />
          </label>
          <div>
            <p className="text-sm font-medium">Colour</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {COLOURS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Colour ${c}`}
                  className={`size-7 rounded-full ${color === c ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : ""}`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={save}
            className="w-full rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
          >
            Save
          </button>
        </section>

        {canDelete && (
          <section className="space-y-2 rounded-xl border border-line p-3">
            <p className="text-sm font-medium">Archive</p>
            <p className="text-xs text-muted">
              Hide the project from everyone's list. Tasks are kept.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={archive}
              className="w-full rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2 disabled:opacity-50"
            >
              🗄 Archive project
            </button>
          </section>
        )}

        {canDelete && (
          <section className="space-y-2 rounded-xl border border-danger/40 p-3">
            <p className="text-sm font-medium text-danger">Delete</p>
            <p className="text-xs text-muted">
              Deletes the project and all its tasks for everyone. Cannot be
              undone. (A list synced from Google Tasks comes back on the next
              sync — delete it in Google Tasks instead.)
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={remove}
              className="w-full rounded-lg bg-danger px-3 py-1.5 text-sm font-medium text-surface disabled:opacity-50"
            >
              🗑 Delete project
            </button>
          </section>
        )}
      </aside>
    </div>
  );
}

/**
 * Who can open this project — like a Teams channel: the workspace's owners and
 * admins always, everyone else only once added here. Owners, admins and the
 * project's creator add and remove people.
 */
function ProjectPeople({
  projectId,
  canManage,
  onClose,
}: {
  projectId: string;
  canManage: boolean;
  onClose: () => void;
}) {
  const data = useAppData();
  const { projects, members, projectMembers, people, me, reload, workspaces } = data;
  const project = projects.find((p) => p.id === projectId);
  const [error, setError] = useState<string | null>(null);
  const [resetLink, setResetLink] = useState<{ userId: string; link: string } | null>(null);
  const isOwner = workspaces.find((w) => w.id === project?.workspace_id)?.role === "owner";

  // A one-time link (1 hour) the person opens to choose a new password; workspace owners only.
  async function makeResetLink(userId: string) {
    setError(null);
    setResetLink(null);
    const { data: token, error } = await supabase().rpc("create_password_reset", { p_user: userId });
    if (error) return setError(error.message);
    const link = `${location.origin}/reset/${token as string}`;
    setResetLink({ userId, link });
    try {
      await navigator.clipboard.writeText(link);
    } catch {}
  }
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!project) return null;
  const team = members.filter((m) => m.workspace_id === project.workspace_id);
  const added = new Set(
    projectMembers
      .filter((x) => x.project_id === projectId)
      .map((x) => x.user_id),
  );
  const name = (id: string) =>
    people.get(id)?.full_name || people.get(id)?.email || "Someone";
  const owners = new Set(
    projectMembers
      .filter((x) => x.project_id === projectId && x.role === "owner")
      .map((x) => x.user_id),
  );
  const inProject = team
    .filter((m) => added.has(m.user_id))
    .sort(
      (a, b) =>
        Number(owners.has(b.user_id)) - Number(owners.has(a.user_id)) ||
        name(a.user_id).localeCompare(name(b.user_id)),
    );
  const needle = q.trim().toLowerCase();
  const others = team
    .filter((m) => !added.has(m.user_id))
    .filter(
      (m) =>
        !needle ||
        `${name(m.user_id)} ${people.get(m.user_id)?.email ?? ""}`
          .toLowerCase()
          .includes(needle),
    )
    .sort((a, b) => name(a.user_id).localeCompare(name(b.user_id)));

  async function setOwner(userId: string, on: boolean) {
    setBusy(true);
    setError(null);
    const { data: rows, error } = await supabase()
      .from("project_members")
      .update({ role: on ? "owner" : "member" })
      .eq("project_id", projectId)
      .eq("user_id", userId)
      .select("user_id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!rows?.length) return setError("Only a project owner can change owners.");
    reload();
  }

  async function add(userId: string) {
    setBusy(true);
    setError(null);
    const { error } = await supabase()
      .from("project_members")
      .insert({ project_id: projectId, user_id: userId });
    setBusy(false);
    if (error) return setError(error.message);
    reload();
  }
  async function remove(userId: string) {
    if (
      !confirm(
        `Remove ${name(userId)} from ${project!.name}? They will no longer see this project.`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    const { data: gone, error } = await supabase()
      .from("project_members")
      .delete()
      .eq("project_id", projectId)
      .eq("user_id", userId)
      .select("user_id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!gone?.length)
      return setError("You can't remove people from this project.");
    reload();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-sm flex-col gap-3 overflow-y-auto bg-surface p-4 shadow-xl"
      >
        <div className="flex items-center gap-2">
          <span
            className="size-3 rounded-full"
            style={{ background: project.color }}
            aria-hidden
          />
          <h2 className="min-w-0 flex-1 truncate font-semibold">
            {project.name} · Members
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full px-2 text-muted hover:text-fg"
          >
            ✕
          </button>
        </div>
        <p className="text-xs text-muted">
          Private: only the people here can open this project (like a Teams
          channel). Members see every task in it, assigned or not; guests
          (people from outside) see only their own; project owners manage it.
        </p>
        {error && (
          <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <section className="overflow-hidden rounded-xl border border-line">
          <p className="border-b border-line bg-surface-2 px-3 py-1.5 text-sm font-medium">
            In this project ({inProject.length})
          </p>
          <ul className="divide-y divide-line">
            {inProject.map((m) => (
              <li key={m.user_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <Avatar person={people.get(m.user_id)} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    {name(m.user_id)}{" "}
                    {m.user_id === me?.id && (
                      <span className="text-muted">(you)</span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {people.get(m.user_id)?.email}
                  </p>
                </div>
                {owners.has(m.user_id) && (
                  <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                    Project owner
                  </span>
                )}
                <span className="flex items-center gap-1">
                  {isOwner && (m.role === "member" || m.role === "guest") && m.user_id !== me?.id && (
                    <button
                      type="button"
                      onClick={() => makeResetLink(m.user_id)}
                      title="Make a one-time link to choose a new password"
                      aria-label={`Reset password for ${name(m.user_id)}`}
                      className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-accent"
                    >
                      🔑
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setOwner(m.user_id, !owners.has(m.user_id))}
                      className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-accent"
                    >
                      {owners.has(m.user_id) ? "Remove owner" : "Make owner"}
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => remove(m.user_id)}
                      className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-danger hover:text-danger"
                    >
                      Remove
                    </button>
                  )}
                </span>
                {resetLink?.userId === m.user_id && (
                  <div className="mt-1 flex w-full flex-wrap items-center gap-2 rounded-lg bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                    <span>✓ Reset link copied (works once, 1 hour):</span>
                    <code className="min-w-0 flex-1 truncate">{resetLink.link}</code>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(`Task Hub password reset link (works once, for 1 hour): ${resetLink.link}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium underline"
                    >
                      WhatsApp
                    </a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>

        {canManage && (
          <section className="overflow-hidden rounded-xl border border-line">
            <p className="border-b border-line bg-surface-2 px-3 py-1.5 text-sm font-medium">
              Add from the workspace
            </p>
            <div className="p-2">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by name"
                className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm outline-none focus:border-accent"
              />
            </div>
            {others.length === 0 ? (
              <p className="px-3 pb-3 text-xs text-muted">
                {needle
                  ? "Nobody matches."
                  : "Everyone in the workspace is already here."}
              </p>
            ) : (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto">
                {others.map((m) => (
                  <li
                    key={m.user_id}
                    className="flex flex-wrap items-center gap-2 px-3 py-2"
                  >
                    <Avatar person={people.get(m.user_id)} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{name(m.user_id)}</p>
                      <p className="truncate text-xs text-muted">
                        {people.get(m.user_id)?.email}
                      </p>
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => makeResetLink(m.user_id)}
                        title="Reset password"
                        aria-label={`Reset password for ${name(m.user_id)}`}
                        className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-accent"
                      >
                        🔑
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => add(m.user_id)}
                      className="rounded-full bg-accent px-3 py-0.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      ＋ Add
                    </button>
                    {resetLink?.userId === m.user_id && (
                      <div className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                        <span>✓ Reset link copied (works once, 1 hour):</span>
                        <code className="min-w-0 flex-1 truncate">{resetLink.link}</code>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(`Task Hub password reset link (works once, for 1 hour): ${resetLink.link}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium underline"
                        >
                          WhatsApp
                        </a>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {canManage && (
          <Link
            href={`/w/${project.workspace_id}/members?project=${project.id}`}
            className="rounded-xl border border-dashed border-line px-3 py-2 text-center text-sm text-accent hover:bg-surface-2"
          >
            ✉ Invite someone new by email
          </Link>
        )}
      </aside>
    </div>
  );
}

function AddTask({ onAdd }: { onAdd: (title: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    await onAdd(text.trim());
    setText("");
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="mx-2 mb-2 flex gap-1.5">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setText("")}
        placeholder="＋ Add task — type and press Enter"
        dir="auto"
        className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm outline-none focus:border-accent"
      />
      <button type="submit" disabled={busy || !text.trim()} className="rounded-lg bg-accent px-3 text-sm font-medium text-white disabled:opacity-50">
        Add
      </button>
    </form>
  );
}

export default function ProjectPage() {
  return (
    <Suspense>
      <Board />
    </Suspense>
  );
}
