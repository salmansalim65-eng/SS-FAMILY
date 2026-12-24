// A due date as a short chip: "1 Dec", with the year when it is not this year ("1 Dec 2028").
const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** `iso` and `today` are YYYY-MM-DD; today decides which year counts as "this year". */
export function shortDate(iso: string, today: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return iso.slice(0, 4) === today.slice(0, 4) ? dayMonth.format(d) : dayMonthYear.format(d);
}
