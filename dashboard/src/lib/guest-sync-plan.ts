// The decisions of the guest calendar sync, with no network in them.
// All dates are Riyadh wall-clock: Google is asked for that zone.

export const GUEST_ZONE = "Asia/Riyadh";
export const PLANNER_MARK = "Added by the SS Family guest planner.";
const DINNER_HOURS = 3;

export type Guest = {
  id: string;
  name: string;
  guest_type: "staying" | "dinner";
  arrival_date: string;
  departure_date: string | null;
  event_time: string | null;
  male_count: number;
  female_count: number;
  total_guests: number;
  relationship: string | null;
  room: string | null;
  special_needs: string | null;
  phone: string | null;
  origin_city: string | null;
  updated_at: string;
  google_calendar_event_id: string | null;
  calendar_agreed: Facts | null;
  calendar_origin: boolean;
};

export type GEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  updated?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: { private?: Record<string, string> };
};

/** What the two sides compare. `details` is only ever sent to Google, never read back. */
export type Facts = { title: string; start: string; end: string; time: string | null; details: string };

export type GuestPatch = { name?: string; arrival_date?: string; departure_date?: string | null; event_time?: string };

export function addDays(day: string, n: number) {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** The event's days (end inclusive) and, when it has one, its start time. */
export function eventWhen(e: GEvent) {
  const start = e.start?.date ?? e.start?.dateTime?.slice(0, 10) ?? "";
  if (e.start?.date) {
    const end = e.end?.date ? addDays(e.end.date, -1) : start;
    return { start, end: end < start ? start : end, time: null };
  }
  const time = e.start?.dateTime?.slice(11, 16) ?? null;
  const end = e.end?.dateTime?.slice(0, 10) ?? start;
  // An evening that runs past midnight is still one evening.
  const lateNight = end === addDays(start, 1) && (e.end?.dateTime?.slice(11, 16) ?? "") <= "06:00";
  return { start, end: lateNight ? start : end, time };
}

// Same wording as SS Family's own src/lib/calendar.ts.
function plannerTitle(g: Guest) {
  return `${g.guest_type === "dinner" ? "Dinner guests" : "Guest arrival"}: ${g.name} (${g.total_guests} pax)`;
}
function plannerName(title: string) {
  return title.replace(/^(Dinner guests|Guest arrival):\s*/i, "").replace(/\s*\(\d+ pax\)\s*$/i, "").trim();
}
function describe(g: Guest) {
  return [
    g.guest_type === "dinner" ? `${g.name} joining the family for dinner.` : `${g.name} arriving${g.origin_city ? ` from ${g.origin_city}` : ""}.`,
    `Guests: ${g.total_guests} total - ${g.male_count} male, ${g.female_count} female.`,
    g.relationship && `Relationship: ${g.relationship}`,
    g.guest_type === "staying" && g.room && `Room: ${g.room}`,
    g.special_needs && `Special needs: ${g.special_needs}`,
    g.phone && `Phone: ${g.phone}`,
    PLANNER_MARK,
  ].filter(Boolean).join("\n");
}

/** How the guest should look in Google. */
export function guestFacts(g: Guest): Facts {
  const dinner = g.guest_type === "dinner";
  return {
    title: g.calendar_origin ? g.name : plannerTitle(g),
    start: g.arrival_date,
    end: dinner ? g.arrival_date : (g.departure_date ?? g.arrival_date),
    time: dinner ? (g.event_time ?? "20:00").slice(0, 5) : null,
    details: g.calendar_origin ? "" : describe(g),
  };
}

/** How the event looks now, in the terms this guest is kept in. */
export function eventFacts(e: GEvent, g: Guest): Facts {
  const w = eventWhen(e);
  const mine = guestFacts(g);
  const dinner = g.guest_type === "dinner";
  return {
    title: e.summary?.trim() || mine.title,
    start: w.start,
    end: dinner ? w.start : w.end,
    time: dinner ? (w.time ?? mine.time) : null,
    details: g.calendar_agreed?.details ?? mine.details,
  };
}

const KEYS = ["title", "start", "end", "time", "details"] as const;
export const sameFacts = (a: Facts, b: Facts) => KEYS.every((k) => a[k] === b[k]);

export type Step =
  | { do: "nothing" }
  | { do: "agree"; agreed: Facts }
  | { do: "to-google"; from: Facts; want: Facts }
  | { do: "to-guest"; patch: GuestPatch; agreed: Facts };

/** A guest and its event: who changed since they last agreed? */
export function compare(g: Guest, e: GEvent): Step {
  const want = guestFacts(g);
  const has = eventFacts(e, g);
  const agreed = g.calendar_agreed;
  if (agreed && sameFacts(want, agreed) && sameFacts(has, agreed)) return { do: "nothing" };
  if (sameFacts(want, has)) return { do: "agree", agreed: has };

  const guestMoved = !agreed || !sameFacts(want, agreed);
  const eventMoved = !!agreed && !sameFacts(has, agreed);
  // First meeting: the app's own record is the fuller one. Both changed: the later edit wins.
  const calendarWins = eventMoved && (!guestMoved || Date.parse(e.updated ?? "") > Date.parse(g.updated_at));
  if (!calendarWins) return { do: "to-google", from: has, want };

  const patch: GuestPatch = {};
  if (has.title !== agreed.title) patch.name = (g.calendar_origin ? has.title : plannerName(has.title)) || g.name;
  if (has.start !== agreed.start) patch.arrival_date = has.start;
  if (g.guest_type === "staying" && (has.end !== agreed.end || has.start !== agreed.start)) {
    patch.departure_date = has.end === has.start && !g.departure_date ? null : has.end;
  }
  if (has.time && has.time !== agreed.time) patch.event_time = has.time;
  return { do: "to-guest", patch, agreed: has };
}

/** The Google body for a new event, or for only what differs from `from`. */
export function eventBody(g: Guest, want: Facts, from?: Facts) {
  const body: Record<string, unknown> = {};
  if (!from || from.title !== want.title) body.summary = want.title;
  if (!g.calendar_origin && (!from || from.details !== want.details || from.title !== want.title)) body.description = want.details;
  if (!from || from.start !== want.start || from.end !== want.end || from.time !== want.time) {
    if (want.time) {
      const end = new Date(`${want.start}T${want.time}:00Z`);
      end.setUTCHours(end.getUTCHours() + DINNER_HOURS);
      body.start = { dateTime: `${want.start}T${want.time}:00`, timeZone: GUEST_ZONE, date: null };
      body.end = { dateTime: end.toISOString().slice(0, 19), timeZone: GUEST_ZONE, date: null };
    } else {
      body.start = { date: want.start, dateTime: null, timeZone: null };
      body.end = { date: addDays(want.end, 1), dateTime: null, timeZone: null };
    }
  }
  if (!from) {
    body.location = (g.guest_type === "staying" && g.room) || "Home";
    const minutes = (g.guest_type === "dinner" ? 1 : 3) * 1440;
    body.reminders = { useDefault: false, overrides: [{ method: "popup", minutes }, { method: "email", minutes }] };
    body.extendedProperties = { private: { ssFamilyGuestId: g.id } };
  }
  return body;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The event that already stands for this not-yet-linked guest, if any. */
export function findEvent(g: Guest, events: GEvent[]) {
  return (
    events.find((e) => e.extendedProperties?.private?.ssFamilyGuestId === g.id) ??
    events.find((e) => {
      const w = eventWhen(e);
      const last = g.departure_date ?? g.arrival_date;
      return norm(plannerName(e.summary ?? "")) === norm(g.name) && w.start <= last && w.end >= g.arrival_date;
    })
  );
}

const MEAL = /\b(dinner|lunch|breakfast|brunch|iftar|iftari|suhoor|sehri|dawat|daawat|khana)\b|ڈنر|لنچ|دعوت|افطار|سحری|ناشت|کھانا|عشاء|غداء/i;
const NOT_A_VISIT =
  /\b(exit|wedding|shaa?di|nikk?ah?|v?w?alima|rukhsati|mehndi|birthday|anniversary|appointment|meeting|flight|visa|iqama|holiday|reminder)\b|ایگزٹ|شادی|نکاح|ولیمہ|رخصتی|مہندی|سالگرہ|میٹنگ|فلائٹ|ویزا|اقامہ|چھٹی/i;

export type Incoming =
  | { kind: "guest"; guest: { name: string; guest_type: "staying" | "dinner"; arrival_date: string; departure_date: string | null; event_time: string | null } }
  | { kind: "ask" };

/** What a calendar entry with no guest becomes. */
export function readEvent(e: GEvent): Incoming {
  const title = e.summary?.trim() ?? "";
  if (!title || NOT_A_VISIT.test(title)) return { kind: "ask" };
  const w = eventWhen(e);
  const dinner = MEAL.test(title) || (!!w.time && w.start === w.end);
  return {
    kind: "guest",
    guest: {
      name: plannerName(title).slice(0, 200),
      guest_type: dinner ? "dinner" : "staying",
      arrival_date: w.start,
      departure_date: dinner || w.end === w.start ? null : w.end,
      event_time: dinner ? (w.time ?? "20:00") : null,
    },
  };
}
