"use server";

import { createEvent, GoogleNeedsReconnect, GoogleNotConnected } from "@/lib/google";
import { requestZone } from "@/lib/request-zone";
import { requireOwner } from "@/lib/supabase/server";

export type EventResult = { ok: true } | { ok: false; error: string; reconnect?: boolean };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

function text(form: FormData, name: string, max: number) {
  return String(form.get(name) ?? "").trim().slice(0, max);
}

/** Adds an event to one of the owner's Google calendars. */
export async function addCalendarEvent(form: FormData): Promise<EventResult> {
  try {
    const { supabase } = await requireOwner();
    const title = text(form, "title", 300);
    const calendarId = text(form, "calendarId", 300) || "primary";
    const date = text(form, "date", 10);
    const allDay = form.get("allDay") === "on";
    if (!title) return { ok: false, error: "Add a title." };
    if (!DATE.test(date)) return { ok: false, error: "Pick a date." };
    const rule = recurrence(form, date, allDay);
    if (typeof rule === "object" && rule && "error" in rule) return { ok: false, error: rule.error };
    const common = {
      calendarId,
      title,
      location: text(form, "location", 500),
      description: text(form, "description", 4000),
      recurrence: typeof rule === "string" ? [rule] : undefined,
    };

    if (allDay) {
      const endDate = text(form, "endDate", 10) || date;
      if (!DATE.test(endDate) || endDate < date) return { ok: false, error: "The end date can't be before the start date." };
      await createEvent(supabase, { ...common, allDay: true, startDate: date, endDate }, await requestZone());
    } else {
      const start = text(form, "startTime", 5);
      const end = text(form, "endTime", 5);
      if (!TIME.test(start) || !TIME.test(end)) return { ok: false, error: "Pick a start and end time." };
      if (end === start) return { ok: false, error: "The end time must be after the start time." };
      // An end time earlier than the start means it runs past midnight.
      const endDay = end < start ? nextDay(date) : date;
      await createEvent(supabase, { ...common, allDay: false, start: `${date}T${start}`, end: `${endDay}T${end}` }, await requestZone());
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof GoogleNeedsReconnect || e instanceof GoogleNotConnected) {
      return { ok: false, error: "Reconnect Google Calendar in Settings to allow adding events.", reconnect: true };
    }
    return { ok: false, error: (e instanceof Error && e.message) || "Could not add the event. Please try again." };
  }
}

function nextDay(d: string) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

const FREQ: Record<string, string> = {
  daily: "FREQ=DAILY",
  weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  weekly: "FREQ=WEEKLY",
  monthly: "FREQ=MONTHLY",
  yearly: "FREQ=YEARLY",
};

/** The form's Repeat / Ends as a Google recurrence rule (RRULE), null for a one-off. */
function recurrence(form: FormData, date: string, allDay: boolean): string | null | { error: string } {
  const repeat = text(form, "repeat", 20) || "none";
  if (repeat === "none") return null;
  const freq = FREQ[repeat];
  if (!freq) return { error: "Unknown repeat choice." };
  const ends = text(form, "ends", 10) || "never";
  if (ends === "on") {
    const until = text(form, "until", 10);
    if (!DATE.test(until) || until < date) return { error: "The repeat end date can't be before the event." };
    const compact = until.replaceAll("-", "");
    // All-day events end on a date; timed ones at the end of that day (UTC, as Google expects).
    return `RRULE:${freq};UNTIL=${allDay ? compact : `${compact}T235959Z`}`;
  }
  if (ends === "after") {
    const count = Math.trunc(Number(text(form, "count", 4)));
    if (!(count >= 1 && count <= 730)) return { error: "Repeat between 1 and 730 times." };
    return `RRULE:${freq};COUNT=${count}`;
  }
  return `RRULE:${freq}`;
}
