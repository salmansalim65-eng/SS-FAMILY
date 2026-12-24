// Follow-ups on tasks: shared by the server calls (lib/follow-ups-server.ts)
// and the panels. The dates are Riyadh's, where SS works from.

export const FOLLOW_UP_ZONE = "Asia/Riyadh";
export const FOLLOW_UP_EVENT = "dashboard:follow-ups";
export const OPEN_TASK_EVENT = "dashboard:open-task";

export type FollowUp = {
  id: string;
  task_id: string;
  task: string;
  project: string;
  person_id: string | null;
  person: string;
  phone: string;
  email: string | null;
  erp: boolean; // asked by an alert in the RMI ERP, else on WhatsApp
  on: string; // YYYY-MM-DD
  status: "pending" | "answered" | "done";
  asked_at: string | null;
  answer: { body: string; by: string; at: string } | null;
};

export type FollowUpEvent = {
  id: number;
  kind: "asked" | "answer" | "moved" | "closed" | "reopened";
  channel: "erp" | "whatsapp" | null;
  person: string;
  body: string;
  on: string | null;
  at: string;
};

export type FollowUpPerson = { id: string; name: string; erp: boolean; assigned: boolean; phone: string };

export type TaskFollowUp = {
  follow_up: FollowUp | null;
  events: FollowUpEvent[];
  people: FollowUpPerson[];
  others: { name: string; phone: string }[];
};

export type FollowUpInput = { person: string | null; name: string; phone: string; on: string };

export type FollowUpStep =
  | { op: "asked"; channel: "erp" | "whatsapp"; body: string }
  | { op: "answer"; body: string }
  | { op: "move"; on: string }
  | { op: "close" };

export type Result<T = undefined> = (T extends undefined ? { ok: true } : { ok: true; data: T }) | { ok: false; error: string };

export const followUpToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: FOLLOW_UP_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export function shiftDay(iso: string, days: number) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Today's list: due today or earlier (the oldest first), the answered ones to look at, and what comes later. */
export function sortFollowUps(items: FollowUp[], today: string) {
  const byDate = (a: FollowUp, b: FollowUp) => a.on.localeCompare(b.on);
  const pending = items.filter((f) => f.status === "pending").sort(byDate);
  return {
    due: pending.filter((f) => f.on <= today),
    answered: items.filter((f) => f.status === "answered").sort(byDate),
    later: pending.filter((f) => f.on > today),
  };
}

// No name in it (SS, 24/12/2026): the same words suit everyone, family too.
export const followUpMessage = (task: string) => `Assalam o Alaikum, ${task} ka kya bana?`;
export const erpQuestion = (task: string) => `${task} ka kya bana?`;

/**
 * A number as WhatsApp wants it: digits with the country code. Local mobile
 * numbers get theirs — 03xx… is Pakistan, 05… (10 digits) Saudi Arabia.
 * "" when nothing was given, null when it can't be a number.
 */
export function waNumber(raw: string): string | null {
  const text = raw.trim();
  if (!text) return "";
  if (/[^\d\s()+\-.]/.test(text)) return null;
  let d = text.replace(/\D/g, "");
  if (text.startsWith("+")) {
    // already has its country code
  } else if (d.startsWith("00")) d = d.slice(2);
  else if (/^03\d{9}$/.test(d)) d = `92${d.slice(1)}`;
  else if (/^05\d{8}$/.test(d)) d = `966${d.slice(1)}`;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

/** Opens that chat with the message written; without a number WhatsApp asks which chat. SS presses send. */
export const waLink = (phone: string, text: string) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
