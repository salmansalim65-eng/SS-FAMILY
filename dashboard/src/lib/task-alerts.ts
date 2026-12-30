import "server-only";
import { projectClient } from "@/lib/projects";

// Work others did on SS's tasks (done, opened again, a comment, a later date), read from Task Hub's
// key-guarded home_dashboard_inbox (tasks/supabase/migrations/20261230150000_dashboard_task_alerts.sql).

export type TaskAlert = {
  id: string;
  kind: "completed" | "reopened" | "comment" | "postponed";
  title: string;
  body: string | null;
  task_id: string | null;
  at: string;
};

const TIMEOUT_MS = 12_000;

function key() {
  const k = process.env.SSTASKS_DASHBOARD_KEY;
  if (!k) throw new Error("Task Hub is not connected yet (SSTASKS_DASHBOARD_KEY).");
  return k;
}

type Row = { id: string; title: string; body: string | null; link: string | null; at: string };

/** Which kind of news a notification's title tells (Task Hub writes them in English). */
function kindOf(title: string): TaskAlert["kind"] {
  if (/ completed: /.test(title)) return "completed";
  if (/ opened again: /.test(title)) return "reopened";
  if (/ moved the due date/.test(title)) return "postponed";
  return "comment";
}

/** SS's unread task alerts, newest first. */
export async function loadTaskAlerts(): Promise<TaskAlert[]> {
  const { data, error } = await projectClient("SSTASKS")
    .rpc("home_dashboard_inbox", { p_key: key() })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(error.message);
  const rows = ((data ?? {}) as { alerts?: Row[] }).alerts ?? [];
  return rows.map((r) => ({
    id: r.id,
    kind: kindOf(r.title),
    title: r.title,
    body: r.body,
    task_id: r.link?.match(/[?&]task=([0-9a-f-]{36})/i)?.[1] ?? null,
    at: r.at,
  }));
}

/** Marks one alert read, or all of them when id is null. */
export async function readTaskAlert(id: string | null) {
  const { error } = await projectClient("SSTASKS")
    .rpc("home_dashboard_alert_read", { p_key: key(), p_id: id })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(error.message);
}
