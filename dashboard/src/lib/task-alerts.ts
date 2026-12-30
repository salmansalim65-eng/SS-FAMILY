import "server-only";
import { projectClient } from "@/lib/projects";

// Work others did on SS's tasks (done, opened again, a comment, a later date), read from Task Hub's
// key-guarded dashboard_task_alerts (tasks/supabase/migrations/20261230150000_dashboard_task_alerts.sql).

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

/** SS's unread task alerts; empty until Task Hub has the function. */
export async function loadTaskAlerts(): Promise<TaskAlert[]> {
  const { data, error } = await projectClient("SSTASKS")
    .rpc("dashboard_task_alerts", { p_key: key() })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) {
    if (/dashboard_task_alerts/.test(error.message)) return [];
    throw new Error(error.message);
  }
  return Array.isArray(data) ? (data as TaskAlert[]) : [];
}

/** Marks one alert read, or all of them when id is null. */
export async function readTaskAlert(id: string | null) {
  const { error } = await projectClient("SSTASKS")
    .rpc("dashboard_task_alert_read", { p_key: key(), p_id: id })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(error.message);
}
