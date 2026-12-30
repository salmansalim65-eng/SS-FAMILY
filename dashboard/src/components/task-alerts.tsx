"use client";

import { useCallback, useEffect, useState } from "react";
import { listTaskAlerts, markTaskAlertRead } from "@/app/sstasks/alert-actions";
import { OPEN_TASK_EVENT } from "@/lib/follow-ups";
import { onDashboardRefresh } from "@/lib/refresh-event";
import type { TaskAlert } from "@/lib/task-alerts";

// "Task updates" (SS, 30/12/2026): right above SS's tasks, what others did on them in Task Hub:
// done, opened again, a comment, a later date. A click opens the task here; ✓ clears it (in Task Hub's
// bell too). Hidden when there is nothing new.

const SYNC_MS = 60_000;
const ICON: Record<TaskAlert["kind"], string> = { completed: "✅", reopened: "↩️", comment: "💬", postponed: "📅" };
const rel = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function ago(iso: string) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return rel.format(-Math.max(m, 0), "minute");
  if (m < 48 * 60) return rel.format(-Math.round(m / 60), "hour");
  return rel.format(-Math.round(m / 1440), "day");
}

export function TaskAlerts() {
  const [alerts, setAlerts] = useState<TaskAlert[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await listTaskAlerts();
    if (r.ok) {
      setAlerts(r.data);
      setError(null);
    } else setError(r.error);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), SYNC_MS);
    const off = onDashboardRefresh(() => void load());
    return () => {
      clearInterval(t);
      off();
    };
  }, [load]);

  async function read(id: string | null) {
    setAlerts((a) => (id === null ? [] : a.filter((x) => x.id !== id)));
    const r = await markTaskAlertRead(id);
    if (!r.ok) {
      setError(r.error);
      void load();
    }
  }

  function open(a: TaskAlert) {
    if (a.task_id) window.dispatchEvent(new CustomEvent(OPEN_TASK_EVENT, { detail: a.task_id }));
    void read(a.id);
  }

  return <TaskAlertsView alerts={alerts} error={error} onOpen={open} onRead={(id) => void read(id)} />;
}

/** The box itself, without the loading (also used for the preview). */
export function TaskAlertsView({
  alerts,
  error,
  onOpen,
  onRead,
}: {
  alerts: TaskAlert[];
  error: string | null;
  onOpen: (a: TaskAlert) => void;
  onRead: (id: string | null) => void;
}) {
  const [all, setAll] = useState(false);
  if (!alerts.length && !error) return null;
  const shown = all ? alerts : alerts.slice(0, 5);

  return (
    <section className="mb-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-sm" aria-label="Task updates">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex-1 text-sm font-semibold">
          🔔 Task updates
          {alerts.length > 0 && <span className="ms-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-white">{alerts.length}</span>}
        </span>
        {alerts.length > 1 && (
          <button type="button" onClick={() => onRead(null)} className="text-xs text-muted hover:text-fg">
            Mark all read
          </button>
        )}
      </div>
      {error && <p className="px-3 py-2 text-xs text-danger">Couldn’t load: {error}</p>}
      <ul className="divide-y divide-line">
        {shown.map((a) => (
          <li key={a.id} className="flex items-start gap-2 px-3 py-2">
            <span aria-hidden className="mt-0.5 text-sm">
              {ICON[a.kind] ?? "•"}
            </span>
            <button type="button" onClick={() => onOpen(a)} className="min-w-0 flex-1 text-left" title="Open the task">
              <span className="block text-sm hover:underline" dir="auto">
                {a.title}
              </span>
              {a.body && (
                <span className="block text-xs text-muted" dir="auto">
                  {a.body}
                </span>
              )}
              <span className="block text-[11px] text-muted">{ago(a.at)}</span>
            </button>
            <button
              type="button"
              onClick={() => onRead(a.id)}
              aria-label="Mark read"
              title="Mark read"
              className="grid size-6 shrink-0 place-items-center rounded-full text-xs text-muted hover:bg-surface-2 hover:text-fg"
            >
              ✓
            </button>
          </li>
        ))}
      </ul>
      {alerts.length > 5 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t border-line px-3 py-1.5 text-xs text-muted hover:bg-surface-2">
          {all ? "Show fewer" : `Show all ${alerts.length}`}
        </button>
      )}
    </section>
  );
}
