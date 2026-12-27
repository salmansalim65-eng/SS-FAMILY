import "server-only";
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { dashboardSupabase } from "@/lib/env";
import { calendarSend, calendarGet, googleJobToken } from "@/lib/google";
import { projectClient } from "@/lib/projects";
import { addDays, compare, eventBody, eventFacts, eventWhen, findEvent, guestFacts, GUEST_ZONE, readEvent, type Facts, type GEvent, type Guest } from "@/lib/guest-sync-plan";

// SS Family guests <-> the Google "Guest calendar". Called every 3 minutes by
// SS Family's pg_cron (supabase/migrations/20261228090000_guest_calendar_sync.sql).

const DAYS_AHEAD = 400;
type Start = { today: string; guests: Guest[]; deletions: string[]; inbox: string[] };

function jobKey() {
  const key = process.env.SS_FAMILY_DASHBOARD_KEY;
  if (!key) throw new Error("SS_FAMILY_DASHBOARD_KEY is not set");
  return key;
}

/** Lets the job read the Google connection: run while the owner is signed in. */
export async function allowGuestSync(db: SupabaseClient) {
  if (!process.env.SS_FAMILY_DASHBOARD_KEY) return;
  const key_hash = createHash("sha256").update(jobKey()).digest("hex");
  const { data, error } = await db.from("dashboard_job_key").select("key_hash").maybeSingle();
  if (error || data?.key_hash === key_hash) return;
  await db.from("dashboard_job_key").upsert({ id: true, key_hash });
}

async function family<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await projectClient("SS_FAMILY").rpc(fn, { p_key: jobKey(), ...args }).abortSignal(AbortSignal.timeout(12_000));
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function guestCalendar(token: string): Promise<string> {
  if (process.env.GUEST_CALENDAR_ID) return process.env.GUEST_CALENDAR_ID;
  const list = await calendarGet<{ items?: { id: string; summary?: string; summaryOverride?: string }[] }>(token, "/users/me/calendarList", { minAccessRole: "writer" });
  // "Guest calender" is how it is spelt in Google.
  const found = (list.items ?? []).filter((c) => /^guests? calend[ae]r$/i.test((c.summaryOverride ?? c.summary ?? "").trim()));
  if (found.length !== 1) throw new Error(`${found.length} calendars are called "Guest calendar"; set GUEST_CALENDAR_ID`);
  return found[0].id;
}

async function readEvents(token: string, calendar: string, today: string): Promise<GEvent[]> {
  const out: GEvent[] = [];
  let pageToken = "";
  do {
    const page = await calendarGet<{ items?: GEvent[]; nextPageToken?: string }>(token, `/calendars/${encodeURIComponent(calendar)}/events`, {
      timeMin: `${today}T00:00:00+03:00`,
      timeMax: `${addDays(today, DAYS_AHEAD)}T00:00:00+03:00`,
      singleEvents: "true",
      showDeleted: "true",
      maxResults: "2500",
      timeZone: GUEST_ZONE,
      ...(pageToken ? { pageToken } : {}),
    });
    out.push(...(page.items ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return out;
}

/** One pass. Each guest or event is on its own: one failing never stops the rest. Returns how many failed. */
export async function syncGuests(): Promise<{ skipped: boolean; failed: number }> {
  const { url, anonKey } = dashboardSupabase();
  const jobDb = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const token = await googleJobToken(jobDb, jobKey());
  const calendar = await guestCalendar(token);

  const start = await family<Start | null>("guest_sync_begin");
  if (!start) return { skipped: true, failed: 0 };

  const all = await readEvents(token, calendar, start.today);
  const live = all.filter((e) => e.status !== "cancelled" && (e.start?.date || e.start?.dateTime));
  const byId = new Map(all.map((e) => [e.id, e]));
  const events = `/calendars/${encodeURIComponent(calendar)}/events`;
  const path = (id: string) => `${events}/${encodeURIComponent(id)}`;
  const taken = new Set<string>([...start.deletions, ...start.guests.flatMap((g) => g.google_calendar_event_id ?? [])]);

  let failed = 0;
  const attempt = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      failed++;
      console.error(`Guest sync, ${what}:`, e instanceof Error ? e.message : e);
    }
  };
  const save = (g: Guest, event: { id: string; htmlLink?: string }, agreed: Facts, patch: object | null = null) =>
    family<boolean>("guest_sync_save", { p_id: g.id, p_seen: g.updated_at, p_event: event.id, p_link: event.htmlLink ?? null, p_guest: patch, p_agreed: agreed });
  const create = async (g: Guest) => {
    const want = guestFacts(g);
    const made = await calendarSend<GEvent>(token, "POST", events, eventBody(g, want));
    if (!made) throw new Error("the calendar was not found");
    taken.add(made.id);
    await save(g, made, want);
  };

  for (const id of start.deletions) {
    await attempt(`removing event ${id}`, async () => {
      await calendarSend(token, "DELETE", path(id));
      await family("guest_sync_deleted", { p_event: id });
    });
  }

  for (const g of start.guests) {
    await attempt(`guest ${g.id}`, async () => {
      const linked = g.google_calendar_event_id;
      let event = linked ? byId.get(linked) : findEvent(g, live.filter((e) => !taken.has(e.id)));
      if (event) taken.add(event.id);

      if (linked && event?.status === "cancelled") {
        const f = guestFacts(g);
        await family("guest_sync_ask", { p_item: { event_id: linked, kind: "removed", title: g.name, start_date: f.start, end_date: g.departure_date, event_time: f.time, guest_id: g.id } });
        return;
      }
      const want = guestFacts(g);
      if (!event && linked) {
        // Outside the days that were read. Only a change in the app needs Google.
        if (g.calendar_agreed && compare(g, asEvent(linked, g.calendar_agreed)).do === "nothing") return;
        event = (await calendarSend<GEvent>(token, "PATCH", path(linked), eventBody(g, want, g.calendar_agreed ?? undefined))) ?? undefined;
        if (event) return void (await save(g, event, want));
        return create(g);
      }
      if (!event) return create(g);

      const step = compare(g, event);
      if (step.do === "nothing") return;
      if (step.do === "agree") return void (await save(g, event, step.agreed));
      if (step.do === "to-guest") return void (await save(g, event, step.agreed, step.patch));
      await calendarSend(token, "PATCH", path(event.id), eventBody(g, step.want, step.from));
      await save(g, event, step.want);
    });
  }

  const asked = new Set(start.inbox);
  for (const e of live) {
    if (taken.has(e.id) || asked.has(e.id)) continue;
    await attempt(`event ${e.id}`, async () => {
      const w = eventWhen(e);
      if (w.end < start.today) return;
      const incoming = readEvent(e);
      if (incoming.kind === "ask") {
        await family("guest_sync_ask", { p_item: { event_id: e.id, kind: "maybe", title: e.summary?.trim() || "(No title)", start_date: w.start, end_date: w.end === w.start ? null : w.end, event_time: w.time, link: e.htmlLink ?? null } });
        return;
      }
      const asGuest = { ...incoming.guest, calendar_origin: true, calendar_agreed: null } as Guest;
      // Agree on the event's own title, so a "(2 pax)" link from the app is tidied only by an edit.
      await family("guest_sync_add", { p_event: e.id, p_link: e.htmlLink ?? null, p_guest: incoming.guest, p_agreed: eventFacts(e, asGuest) });
    });
  }
  return { skipped: false, failed };
}

/** The last agreement as an event, to ask compare() whether the guest moved. */
function asEvent(id: string, f: Facts): GEvent {
  return f.time
    ? { id, summary: f.title, start: { dateTime: `${f.start}T${f.time}:00` }, end: { dateTime: `${f.start}T${f.time}:00` } }
    : { id, summary: f.title, start: { date: f.start }, end: { date: addDays(f.end, 1) } };
}
