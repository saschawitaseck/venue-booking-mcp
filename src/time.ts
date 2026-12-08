// Time helpers. Every instant leaves this server as RFC 3339 with the venue's
// UTC offset, so a client never has to guess a zone. Durations are ISO 8601.

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/;

export function durationMs(iso: string): number {
  const m = DURATION.exec(iso);
  if (!m || iso === "P" || iso.endsWith("T")) throw new Error(`unsupported ISO 8601 duration ${iso}`);
  const [d, h, mi] = [m[1], m[2], m[3]].map((x) => Number(x ?? 0));
  return ((d * 24 + h) * 60 + mi) * 60_000;
}

/**
 * `ms` plus an ISO 8601 duration, read the way ISO 8601, RFC 5545 and
 * JavaScript's Temporal read it: days are calendar days in `tz` (same wall
 * clock, however many hours that is across a daylight-saving change), hours
 * and minutes are exact. "P2D" across the end of DST is 49 hours, not 48.
 */
export function addDuration(ms: number, iso: string, tz: string): number {
  const m = DURATION.exec(iso);
  if (!m || iso === "P" || iso.endsWith("T")) throw new Error(`unsupported ISO 8601 duration ${iso}`);
  const days = Number(m[1] ?? 0);
  let out = ms;
  if (days) {
    const off = offsetMinutes(tz, ms);
    const wall = new Date(ms + off * 60_000).toISOString();
    out = zonedInstant(addDays(wall.slice(0, 10), days), wall.slice(11, 19), tz);
  }
  return out + durationMs(`PT${m[2] ?? 0}H${m[3] ?? 0}M`);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Minutes east of UTC for `tz` at the instant `ms`. */
export function offsetMinutes(tz: string, ms: number): number {
  const parts = formatter(tz).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/**
 * The instant of a local wall-clock time in `tz` (date "YYYY-MM-DD", time
 * "HH:MM" or "HH:MM:SS"). Like Temporal's "compatible" choice: a time that
 * occurs twice (clocks go back) takes the earlier instant, a time that never
 * occurs (clocks go forward) is moved forward by the gap.
 */
export function zonedInstant(date: string, time: string, tz: string): number {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi, se = 0] = time.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi, se);
  const before = offsetMinutes(tz, wall - 86_400_000);
  const after = offsetMinutes(tz, wall + 86_400_000);
  const fits = [before, after].map((o) => wall - o * 60_000).filter((t) => offsetMinutes(tz, t) * 60_000 === wall - t);
  if (fits.length) return Math.min(...fits);
  return wall - before * 60_000; // in the gap: read with the offset from before the change
}

/** RFC 3339 with the offset `tz` has at that instant, e.g. 2027-01-15T18:00:00-06:00. */
export function formatInstant(ms: number, tz: string): string {
  const off = offsetMinutes(tz, ms);
  const local = new Date(ms + off * 60_000).toISOString().slice(0, 19);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  return `${local}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** The calendar date ("YYYY-MM-DD") and weekday ("mon".."sun") of `ms` in `tz`. */
export function localDate(ms: number, tz: string): { date: string; weekday: string } {
  const off = offsetMinutes(tz, ms);
  const d = new Date(ms + off * 60_000);
  return { date: d.toISOString().slice(0, 10), weekday: WEEKDAYS[d.getUTCDay()] };
}

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
