/**
 * Calendar days: the one home of each rule the Tracker counts days with.
 *
 * **A day is `YYYY-MM-DD`**, a calendar date with no clock. `dayOf` reads the
 * device's clock to make one; every other rule here counts in UTC, where no day
 * is 23 or 25 hours long, so no daylight-saving change can move a day or
 * miscount the days between two. Pure and imports nothing.
 */

/** Month names, January first, as `getUTCMonth()` counts. */
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Weekday names, Sunday first, as `getUTCDay()` counts. */
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A day, in milliseconds. */
export const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');
const partsOf = (day: string) => day.split('-').map(Number);

/** Whether a value is a day written `YYYY-MM-DD`. */
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** A day as midnight UTC: for counting days, never for drawing one in a time zone. */
export const utc = (day: string) => {
  const [y, m, d] = partsOf(day);
  return Date.UTC(y, m - 1, d);
};

/** A moment's calendar day on the device's clock. */
export const dayOf = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** A day moved by whole days, as a calendar counts them. */
export const addDays = (day: string, days: number) => new Date(utc(day) + days * DAY_MS).toISOString().slice(0, 10);

/** Whole days from one day to another: negative when `to` comes first. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);

/** A day's weekday: 0 for Sunday. */
export const weekdayOf = (day: string) => new Date(utc(day)).getUTCDay();

/** The Monday a day's week starts on. */
export const mondayOf = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));

/** "Oct 12". */
export const shortDay = (day: string) => {
  const [, m, d] = partsOf(day);
  return `${MONTHS[m - 1]} ${d}`;
};

/** "December 1". */
export const longDay = (day: string) => {
  const [, m, d] = partsOf(day);
  return `${MONTHS_LONG[m - 1]} ${d}`;
};
