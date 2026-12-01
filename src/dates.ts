// Days as the paper writes them, in British English ("Saturday 14 March 2026"), and the lengths of a day and a week.
// A paper's date is a calendar day, `YYYY-MM-DD`; a moment is a Date, written as its local day.

export const DAY_MS = 24 * 3600 * 1000;
export const WEEK_MS = 7 * DAY_MS;

/** The local calendar day of `moment`, as `YYYY-MM-DD`: the date of a paper made then. */
export const dayOf = (moment: Date) =>
  `${moment.getFullYear()}-${String(moment.getMonth() + 1).padStart(2, "0")}-${String(moment.getDate()).padStart(2, "0")}`;

const LONG = { weekday: "long", day: "numeric", month: "long" } as const;
const words = (moment: Date, options: Intl.DateTimeFormatOptions) => moment.toLocaleDateString("en-GB", options).replace(",", "");
/** Noon UTC on a `YYYY-MM-DD` date, so it reads as that day in UTC. */
const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/** A date with its weekday and year: "Saturday 14 March 2026". */
export const longDate = (date: string) => words(noon(date), { ...LONG, year: "numeric", timeZone: "UTC" });
/** A date with its weekday, no year: "Saturday 14 March". */
export const dateWithoutYear = (date: string) => words(noon(date), { ...LONG, timeZone: "UTC" });
/** A date as day and short month: "14 Mar". */
export const shortDate = (date: string) => words(noon(date), { day: "numeric", month: "short", timeZone: "UTC" });
/** A date as short weekday, day and short month: "Fri 27 Nov". */
export const shortDayDate = (date: string) => words(noon(date), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A moment's local day: "Sunday 14 March 2027". */
export const localDay = (moment: Date) => words(moment, { ...LONG, year: "numeric" });
/** A moment's local time on the clock: "07:40". */
export const clockTime = (moment: Date) => moment.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
/** A moment's local day and time: "Sunday 14 March 2027, 07:40". */
export const localDayAndTime = (moment: Date) => `${localDay(moment)}, ${clockTime(moment)}`;
