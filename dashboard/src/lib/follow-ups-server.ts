import "server-only";
import { projectClient } from "@/lib/projects";
import { erpQuestion, type FollowUp, type FollowUpInput, type FollowUpStep, type TaskFollowUp } from "@/lib/follow-ups";

// Follow-ups live in Task Hub (tasks/supabase/migrations/20261223190000_follow_ups.sql),
// read and changed with the same key as its tasks. The ERP alert goes to RMI's
// home_dashboard_follow_up_alert with RMI_DASHBOARD_KEY.

const TIMEOUT_MS = 12_000;

async function call<T>(project: "SSTASKS" | "RMI", fn: string, args: Record<string, unknown>): Promise<T> {
  const name = project === "RMI" ? "RMI ERP" : "Task Hub";
  const key = process.env[`${project}_DASHBOARD_KEY`];
  if (!key) throw new Error(`${name} is not connected yet (${project}_DASHBOARD_KEY).`);
  const { data, error } = await projectClient(project)
    .rpc(fn, { p_key: key, ...args })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  // PGRST202: that database has not had the follow-up update yet
  if (error) throw new Error(error.code === "PGRST202" ? `Follow-ups start working after the ${name} update.` : error.message);
  return data as T;
}

export const loadFollowUps = () => call<FollowUp[]>("SSTASKS", "dashboard_follow_ups", {});

export const loadTaskFollowUp = (task: string) => call<TaskFollowUp>("SSTASKS", "dashboard_follow_up", { p_task: task });

export const saveFollowUp = (task: string, f: FollowUpInput) =>
  call<string>("SSTASKS", "dashboard_follow_up_save", { p_task: task, p_person: f.person, p_name: f.name, p_phone: f.phone, p_on: f.on });

export const applyFollowUp = (id: string, step: FollowUpStep) =>
  call<null>("SSTASKS", "dashboard_follow_up_apply", { p_id: id, p_op: step });

/** Alerts the person in the RMI ERP, then notes it in the history. */
export async function askInErp(id: string) {
  // read again here: the browser does not choose who is alerted
  const f = (await loadFollowUps()).find((x) => x.id === id);
  if (!f) throw new Error("Follow-up not found.");
  await alertInErp(f);
}

/**
 * The daily job: everyone in the RMI ERP whose follow-up is due is alerted, once
 * (Task Hub's 20261224120000_follow_ups_auto.sql). Returns how many did not go;
 * those stay in "Aaj ke Follow-ups" and are tried again the next day.
 */
export async function askDueInErp(): Promise<number> {
  const due = await call<FollowUp[]>("SSTASKS", "dashboard_follow_ups_claim", {});
  const results = await Promise.all(
    due.map(async (f) => {
      try {
        await alertInErp(f);
        return true;
      } catch (e) {
        console.error(`Follow-up ${f.id}:`, e instanceof Error ? e.message : e);
        await call<null>("SSTASKS", "dashboard_follow_up_release", { p_id: f.id }).catch(() => null);
        return false;
      }
    }),
  );
  return results.filter((ok) => !ok).length;
}

async function alertInErp(f: FollowUp) {
  if (!f.erp || !f.email) throw new Error(`${f.person} is not on the RMI ERP. Use WhatsApp.`);
  const question = erpQuestion(f.task);
  const sent = await call<boolean>("RMI", "home_dashboard_follow_up_alert", {
    p_email: f.email,
    p_follow_up: f.id,
    p_task: f.task,
    p_question: question,
  });
  if (!sent) throw new Error(`${f.person} has no RMI ERP login with ${f.email}, so no alert was sent.`);
  try {
    await applyFollowUp(f.id, { op: "asked", channel: "erp", body: question });
  } catch (e) {
    // the page the alert opens needs this note
    throw new Error(`The alert was sent but could not be saved here; press ERP Alert again. (${e instanceof Error ? e.message : "Task Hub"})`);
  }
}
