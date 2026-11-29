// Sunrise and sunset for the weather widget, worked out from the place's coordinates; no feed is involved.
// The formulas are the usual low-precision solar ones (as in NOAA's calculator), good to a minute or two at Finnish latitudes.
import type { Place } from "./app";

const RAD = Math.PI / 180;
const DAY_MS = 24 * 3600 * 1000;
const J1970 = 2440588;
const J2000 = 2451545;
const J0 = 0.0009;
const OBLIQUITY = RAD * 23.4397;
/** The sun's centre 0.833° below the horizon: refraction and the sun's radius. */
const HORIZON = RAD * -0.833;

/** Sunrise and sunset on the day around `noon`; null when the sun doesn't rise or doesn't set that day. */
function riseAndSet(noon: Date, { lat, lon }: Place) {
  const d = noon.valueOf() / DAY_MS - 0.5 + J1970 - J2000;
  const lw = RAD * -lon;
  const phi = RAD * lat;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const transitAt = (angle: number) => J0 + (angle + lw) / (2 * Math.PI) + n;
  const ds = transitAt(0);
  const anomaly = RAD * (357.5291 + 0.98560028 * ds);
  const centre = RAD * (1.9148 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly) + 0.0003 * Math.sin(3 * anomaly));
  const longitude = anomaly + centre + RAD * 102.9372 + Math.PI;
  const declination = Math.asin(Math.sin(OBLIQUITY) * Math.sin(longitude));
  const julian = (a: number) => J2000 + a + 0.0053 * Math.sin(anomaly) - 0.0069 * Math.sin(2 * longitude);
  const cosHour = (Math.sin(HORIZON) - Math.sin(phi) * Math.sin(declination)) / (Math.cos(phi) * Math.cos(declination));
  if (cosHour < -1 || cosHour > 1) return null;
  const noonJ = julian(ds);
  const setJ = julian(transitAt(Math.acos(cosHour)));
  const moment = (j: number) => new Date((j + 0.5 - J1970) * DAY_MS);
  return { rise: moment(noonJ - (setJ - noonJ)), set: moment(setJ) };
}

/** The day's daylight: sunrise and sunset as local "HH:MM", its length, and how much longer it is than the day before. */
export type Daylight = { rise: string; set: string; minutes: number; change: number };

const clock = (t: Date) => `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;

/** Daylight at `place` on the local calendar day `date` (YYYY-MM-DD); null in polar night or midnight sun. */
export function daylight(date: string, place: Place): Daylight | null {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const today = riseAndSet(new Date(y, m - 1, d, 12), place);
  const before = riseAndSet(new Date(y, m - 1, d - 1, 12), place);
  if (!today) return null;
  const length = (s: { rise: Date; set: Date }) => Math.round((s.set.valueOf() - s.rise.valueOf()) / 60000);
  return { rise: clock(today.rise), set: clock(today.set), minutes: length(today), change: before ? length(today) - length(before) : 0 };
}
