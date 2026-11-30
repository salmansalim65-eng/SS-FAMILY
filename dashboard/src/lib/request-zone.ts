import "server-only";
import { cookies } from "next/headers";
import { TIME_ZONE, TZ_COOKIE, isTimeZone } from "@/lib/time";

/** The zone the viewer's browser is using (the dash_tz cookie), else Asia/Karachi. */
export async function requestZone(): Promise<string> {
  try {
    const raw = (await cookies()).get(TZ_COOKIE)?.value;
    const tz = raw ? decodeURIComponent(raw) : "";
    return isTimeZone(tz) ? tz : TIME_ZONE;
  } catch {
    return TIME_ZONE;
  }
}
