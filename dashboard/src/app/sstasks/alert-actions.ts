"use server";

import { loadTaskAlerts, readTaskAlert, type TaskAlert } from "@/lib/task-alerts";
import { requireOwner } from "@/lib/supabase/server";

type Result<T = void> = { ok: true; data: T } | { ok: false; error: string };
const UUID = /^[0-9a-f-]{36}$/i;

export async function listTaskAlerts(): Promise<Result<TaskAlert[]>> {
  try {
    await requireOwner();
    return { ok: true, data: await loadTaskAlerts() };
  } catch (e) {
    return { ok: false, error: (e instanceof Error && e.message) || "Could not load the task updates." };
  }
}

export async function markTaskAlertRead(id: string | null): Promise<Result> {
  try {
    await requireOwner();
    if (id !== null && !UUID.test(id)) throw new Error("Unknown alert.");
    await readTaskAlert(id);
    return { ok: true, data: undefined };
  } catch (e) {
    return { ok: false, error: (e instanceof Error && e.message) || "Something went wrong." };
  }
}
