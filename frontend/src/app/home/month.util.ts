import { DailyBalance } from './daily-balance.model';
import { DayEntry, MonthEntry, MonthRange } from './month.model';

const pad = (value: number): string => String(value).padStart(2, '0');

/** Local-time ISO date key. Deliberately not `toISOString()`, which shifts to UTC. */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Saturday or Sunday: the days the list shades, and the days a move forward steps over. */
function isWeekend(date: Date): boolean {
  const weekday = date.getDay();
  return weekday === 0 || weekday === 6;
}

/**
 * Key of the first weekday strictly after `date` -- Monday to Friday, so a Friday steps to the
 * Monday rather than onto a Saturday. The step is made a day at a time through the local calendar
 * rather than by adding a fixed number of days, which is also what keeps it right across a month
 * or a year end.
 */
export function nextWeekdayKey(date: Date): string {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);

  while (isWeekend(next)) {
    next.setDate(next.getDate() + 1);
  }

  return toDateKey(next);
}

/** First day of the month `offset` months away from `anchor`. */
function startOfMonth(anchor: Date, offset: number): Date {
  return new Date(anchor.getFullYear(), anchor.getMonth() + offset, 1);
}

/**
 * `YYYY-MM` key of the month `offset` months away from `anchor`. The same string an
 * `<input type="month">` holds, so the pickers above the list and the list itself speak the one
 * vocabulary and nothing has to be converted between them.
 */
export function monthKey(anchor: Date, offset = 0): string {
  const first = startOfMonth(anchor, offset);
  return `${first.getFullYear()}-${pad(first.getMonth() + 1)}`;
}

/** Whether a string is a month key at all -- an emptied picker gives `''`. */
export function isMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** First day of the month a key names. */
function parseMonthKey(key: string): Date {
  const [year, month] = key.split('-').map(Number);
  return new Date(year, month - 1, 1);
}

/**
 * How many whole months the range covers, both ends included. Zero or less when the end precedes
 * the start, which is what makes this the one test of a range's validity as well as its size.
 */
export function monthsInRange(range: MonthRange): number {
  const start = parseMonthKey(range.start);
  const end = parseMonthKey(range.end);

  return (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
}

/**
 * Inclusive first/last calendar day the range covers -- the first day of its opening month to the
 * last day of its closing one, which is the date range to ask the backend for.
 */
export function monthRangeBounds(range: MonthRange): { from: Date; to: Date } {
  const end = parseMonthKey(range.end);

  return {
    from: parseMonthKey(range.start),
    to: new Date(end.getFullYear(), end.getMonth() + 1, 0),
  };
}

function buildDays(
  year: number,
  month: number,
  balances: ReadonlyMap<string, DailyBalance>,
): DayEntry[] {
  const dayCount = new Date(year, month + 1, 0).getDate();

  return Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(year, month, index + 1);
    const key = toDateKey(date);
    return {
      key,
      date,
      weekend: isWeekend(date),
      balance: balances.get(key) ?? null,
    };
  });
}

/**
 * The whole months the range covers, oldest first, with each day joined to its stored balance
 * (null where the database has no row). A range whose end precedes its start builds nothing.
 */
export function buildMonths(
  range: MonthRange,
  balances: ReadonlyMap<string, DailyBalance>,
): MonthEntry[] {
  const first = parseMonthKey(range.start);

  return Array.from({ length: Math.max(monthsInRange(range), 0) }, (_, index) => {
    const month = startOfMonth(first, index);
    const days = buildDays(month.getFullYear(), month.getMonth(), balances);

    return {
      key: monthKey(month),
      date: month,
      days,
      openingBalance: days.find((day) => day.balance !== null)?.balance ?? null,
    };
  });
}
