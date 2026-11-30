// Calendar helpers pinned to Asia/Karachi. Pakistan has no daylight saving,
// so a fixed +05:00 offset is exact.

export const TIME_ZONE = "Asia/Karachi";
const OFFSET = "+05:00";

export type Ymd = { y: number; m: number; d: number };

export function karachiToday(now = new Date()): Ymd {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

function daysInMonth(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays({ y, m, d }: Ymd, n: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Same day n months away, clamped to the end of a shorter month. */
export function addMonths({ y, m, d }: Ymd, n: number): Ymd {
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return { y: ny, m: nm, d: Math.min(d, daysInMonth(ny, nm)) };
}

/**
 * Midnight in Karachi, written with its offset. Works against both
 * timestamptz columns and plain date columns (Postgres keeps the date part).
 */
export function startOf({ y, m, d }: Ymd): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(m)}-${pad(d)}T00:00:00${OFFSET}`;
}

export type Range = { from?: string; to: string };

export function todayRange(today: Ymd): Range {
  return { from: startOf(today), to: startOf(addDays(today, 1)) };
}

export function monthRange(today: Ymd): Range {
  const first = { ...today, d: 1 };
  return { from: startOf(first), to: startOf(addMonths(first, 1)) };
}

// ---- The viewer's own time zone (SS travels: Karachi, Riyadh, Dubai …) ----
// Business periods on the report cards stay in Asia/Karachi (TIME_ZONE); the
// clock, the calendar and "today" for tasks follow the zone chosen with the
// header clock, "Auto" (this device's zone) by default. The browser keeps the
// choice; the zone in use is also put in the dash_tz cookie so server routes
// (calendar, reminders) work in the same zone.

export const TZ_COOKIE = "dash_tz";
export const TZ_PREF_KEY = "dashboard.timeZone";
export const TZ_CHOICES: { id: string; label: string }[] = [
  { id: "auto", label: "Auto (this device)" },
  { id: "Asia/Karachi", label: "Pakistan — Karachi" },
  { id: "Asia/Riyadh", label: "Saudi Arabia — Riyadh / Makkah" },
  { id: "Asia/Dubai", label: "UAE — Dubai" },
  { id: "Asia/Qatar", label: "Qatar — Doha" },
  { id: "Europe/Istanbul", label: "Turkey — Istanbul" },
  { id: "Europe/London", label: "UK — London" },
  { id: "America/New_York", label: "USA — New York" },
];

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's calendar date in a zone. */
export function zoneToday(tz: string, now = new Date()): Ymd {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

export const ymdKey = ({ y, m, d }: Ymd) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The zone's UTC offset at a moment, as "+03:00". */
export function zoneOffset(tz: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  const mins = Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
  const sign = mins < 0 ? "-" : "+";
  const abs = Math.abs(mins);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Midnight of a day in a zone, written with its offset. */
export function zoneStartOf(day: Ymd, tz: string): string {
  const noon = new Date(Date.UTC(day.y, day.m - 1, day.d, 12));
  return `${ymdKey(day)}T00:00:00${zoneOffset(tz, noon)}`;
}

/** The instant of a wall-clock date and time ("2026-11-30", "15:30") in a zone. */
export function zoneInstant(date: string, time: string, tz: string): number {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const off = zoneOffset(tz, new Date(guess));
  return Date.parse(`${date}T${time}:00${off}`);
}

/** A short name for the zone beside the clock. */
export function zoneLabel(tz: string): string {
  const known: Record<string, string> = { "Asia/Karachi": "PKT", "Asia/Riyadh": "KSA", "Asia/Dubai": "UAE", "Asia/Qatar": "QAT" };
  if (known[tz]) return known[tz];
  const part = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName");
  return part?.value ?? tz;
}
