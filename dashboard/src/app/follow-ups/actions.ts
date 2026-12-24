"use server";

import { applyFollowUp, askInErp, loadFollowUps, loadTaskFollowUp, saveFollowUp } from "@/lib/follow-ups-server";
import { waNumber, type FollowUp, type FollowUpInput, type FollowUpStep, type Result, type TaskFollowUp } from "@/lib/follow-ups";
import { requireOwner } from "@/lib/supabase/server";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const failed = (e: unknown) => ({ ok: false as const, error: (e instanceof Error && e.message) || "Something went wrong." });

export async function listFollowUps(): Promise<Result<FollowUp[]>> {
  await requireOwner();
  try {
    return { ok: true, data: await loadFollowUps() };
  } catch (e) {
    return failed(e);
  }
}

export async function taskFollowUp(task: string): Promise<Result<TaskFollowUp>> {
  await requireOwner();
  try {
    if (!UUID.test(task)) throw new Error("Unknown task.");
    return { ok: true, data: await loadTaskFollowUp(task) };
  } catch (e) {
    return failed(e);
  }
}

export async function setFollowUp(task: string, input: FollowUpInput): Promise<Result> {
  await requireOwner();
  try {
    if (!UUID.test(task)) throw new Error("Unknown task.");
    if (input.person !== null && !UUID.test(input.person)) throw new Error("Unknown person.");
    const name = String(input.name ?? "").trim().slice(0, 120);
    if (!input.person && !name) throw new Error("Choose whom to ask.");
    if (!DATE.test(input.on)) throw new Error("Choose the follow-up date.");
    const phone = waNumber(String(input.phone ?? ""));
    if (phone === null) throw new Error("That WhatsApp number does not look right. Write it with the country code, like +966 5…");
    await saveFollowUp(task, { person: input.person, name, phone, on: input.on });
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function stepFollowUp(id: string, step: Exclude<FollowUpStep, { channel: "erp" }>): Promise<Result> {
  await requireOwner();
  try {
    if (!UUID.test(id)) throw new Error("Unknown follow-up.");
    let clean: FollowUpStep;
    switch (step?.op) {
      case "asked":
        clean = { op: "asked", channel: "whatsapp", body: String(step.body ?? "").trim().slice(0, 1000) };
        break;
      case "answer": {
        const body = String(step.body ?? "").trim().slice(0, 2000);
        if (!body) throw new Error("Write the answer first.");
        clean = { op: "answer", body };
        break;
      }
      case "move":
        if (!DATE.test(String(step.on))) throw new Error("Choose the next date.");
        clean = { op: "move", on: step.on };
        break;
      case "close":
        clean = { op: "close" };
        break;
      default:
        throw new Error("Unknown change.");
    }
    await applyFollowUp(id, clean);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}

export async function sendErpAlert(id: string): Promise<Result> {
  await requireOwner();
  try {
    if (!UUID.test(id)) throw new Error("Unknown follow-up.");
    await askInErp(id);
    return { ok: true };
  } catch (e) {
    return failed(e);
  }
}
