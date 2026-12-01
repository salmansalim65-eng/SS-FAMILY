// Dates follow the viewer's time zone: "Auto" (this device's zone, the
// default) or one chosen at the top of the app, remembered in this browser.
// Before the page runs in a browser (server render) Asia/Karachi is used.
const FALLBACK_TZ = "Asia/Karachi";
export const TZ_KEY = "tasks.timeZone";
export const TZ_CHOICES: { id: string; label: string }[] = [
  { id: "auto", label: "Auto (this device)" },
  { id: "Asia/Karachi", label: "Pakistan — Karachi" },
  { id: "Asia/Riyadh", label: "Saudi Arabia — Riyadh / Makkah" },
  { id: "Asia/Dubai", label: "UAE — Dubai" },
  { id: "Asia/Qatar", label: "Qatar — Doha" },
  { id: "Europe/London", label: "UK — London" },
];
function validZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
export function zonePreference(): string {
  try {
    const p = localStorage.getItem(TZ_KEY);
    if (p === "auto" || validZone(p)) return p as string;
  } catch {}
  return "auto";
}
/** The zone dates are shown in. */
export function userZone(): string {
  if (typeof window === "undefined") return FALLBACK_TZ;
  const p = zonePreference();
  if (p !== "auto") return p;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return validZone(device) ? device : FALLBACK_TZ;
}
/** A short name for the zone (PKT, KSA, …). */
export function zoneLabel(tz = userZone()): string {
  const known: Record<string, string> = { "Asia/Karachi": "PKT", "Asia/Riyadh": "KSA", "Asia/Dubai": "UAE", "Asia/Qatar": "QAT" };
  return known[tz] ?? new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((x) => x.type === "timeZoneName")?.value ?? tz;
}
export const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: userZone() });
export function addDaysKey(key: string, n: number) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "Today", "Tomorrow" or "12 Nov", with a tone for late / today. */
export function dueLabel(due: string, done = false) {
  const t = todayKey();
  const text = due === t ? "Today" : due === addDaysKey(t, 1) ? "Tomorrow" : fmt.format(new Date(`${due}T00:00:00Z`));
  const tone = done ? "text-muted" : due < t ? "text-danger" : due === t ? "text-accent" : "text-muted";
  return { text, tone, late: !done && due < t };
}
export function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return fmt.format(new Date(iso));
}
/** 2026-11-10 → 10/11/2026 */
export const dmy = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
/** Whole days from a due date to today (positive = late). */
export function daysLate(due: string) {
  return Math.round((Date.parse(`${todayKey()}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86400000);
}
/** An ISO timestamp as "12/11/2026 14:05" in the viewer's time zone. */
export function dmyTime(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { timeZone: userZone(), day: "2-digit", month: "2-digit", year: "numeric" });
  const time = d.toLocaleTimeString("en-GB", { timeZone: userZone(), hour: "2-digit", minute: "2-digit" });
  return `${day} ${time}`;
}
