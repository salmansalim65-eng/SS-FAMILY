"use client";

import { useEffect, useState } from "react";
import { TIME_ZONE, TZ_COOKIE, TZ_PREF_KEY, isTimeZone } from "@/lib/time";

// The time zone the dashboard shows (see lib/time.ts): the browser's saved
// choice, or this device's own zone ("auto", the default).

const ZONE_EVENT = "dashboard:zone";

export function zonePreference(): string {
  try {
    const p = localStorage.getItem(TZ_PREF_KEY);
    if (p === "auto" || isTimeZone(p)) return p as string;
  } catch {}
  return "auto";
}

/** The zone in use in this browser; Asia/Karachi on the server. */
export function currentZone(): string {
  if (typeof window === "undefined") return TIME_ZONE;
  const p = zonePreference();
  if (p !== "auto") return p;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isTimeZone(device) ? device : TIME_ZONE;
}

/** Keeps the dash_tz cookie on the zone in use, for server routes. */
export function syncZoneCookie() {
  const zone = currentZone();
  try {
    if (!document.cookie.split("; ").includes(`${TZ_COOKIE}=${encodeURIComponent(zone)}`)) {
      document.cookie = `${TZ_COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=31536000; samesite=lax`;
    }
  } catch {}
  return zone;
}

export function setZonePreference(pref: string) {
  try {
    localStorage.setItem(TZ_PREF_KEY, pref);
  } catch {}
  syncZoneCookie();
  window.dispatchEvent(new Event(ZONE_EVENT));
}

/** The zone to show in; Asia/Karachi until mounted (so the server render matches), then the browser's. */
export function useZone(): string {
  const [zone, setZone] = useState(TIME_ZONE);
  useEffect(() => {
    const update = () => setZone(syncZoneCookie());
    update();
    window.addEventListener(ZONE_EVENT, update);
    return () => window.removeEventListener(ZONE_EVENT, update);
  }, []);
  return zone;
}
