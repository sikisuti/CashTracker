import { DailyBalance } from './daily-balance.model';
import {
  buildMonths,
  isMonthKey,
  monthKey,
  monthRangeBounds,
  monthsInRange,
  nextWeekdayKey,
  toDateKey,
} from './month.util';

const balance = (date: string, amount: number, predicted = false): DailyBalance => ({
  date,
  balance: amount,
  balanceSetManually: false,
  predicted,
  reviewed: false,
  unpairedSpend: 0,
});

/** The one month of August 2026, which most of the day-level assertions below look at. */
const august = { start: '2026-08', end: '2026-08' };

describe('month.util', () => {
  describe('month keys', () => {
    it('should name the month an offset away from a date', () => {
      const anchor = new Date(2026, 7, 19); // 19 Aug 2026

      expect(monthKey(anchor)).toBe('2026-08');
      expect(monthKey(anchor, -2)).toBe('2026-06');
      expect(monthKey(anchor, 1)).toBe('2026-09');
    });

    it('should cross the year boundary in either direction', () => {
      expect(monthKey(new Date(2026, 0, 15), -2)).toBe('2025-11');
      expect(monthKey(new Date(2026, 11, 15), 1)).toBe('2027-01');
    });

    it('should reject anything that is not a month key, an emptied picker included', () => {
      expect(isMonthKey('2026-08')).toBe(true);
      expect(isMonthKey('')).toBe(false);
      expect(isMonthKey('2026-13')).toBe(false);
      expect(isMonthKey('2026-00')).toBe(false);
      expect(isMonthKey('2026-08-19')).toBe(false);
    });
  });

  describe('the next weekday', () => {
    it('should step to the day after a weekday', () => {
      // Wednesday 19 Aug 2026, and the Thursday after it.
      expect(nextWeekdayKey(new Date(2026, 7, 19))).toBe('2026-08-20');
    });

    it('should step over the weekend from a Friday', () => {
      expect(nextWeekdayKey(new Date(2026, 7, 21))).toBe('2026-08-24');
    });

    /** A weekend day is not a weekday, but it is still a day a correction can be standing on. */
    it('should step to the Monday from either weekend day', () => {
      expect(nextWeekdayKey(new Date(2026, 7, 22))).toBe('2026-08-24');
      expect(nextWeekdayKey(new Date(2026, 7, 23))).toBe('2026-08-24');
    });

    it('should cross the end of a month and of a year', () => {
      // Monday 31 Aug 2026, and Thursday 31 Dec.
      expect(nextWeekdayKey(new Date(2026, 7, 31))).toBe('2026-09-01');
      expect(nextWeekdayKey(new Date(2026, 11, 31))).toBe('2027-01-01');
    });
  });

  describe('the span a range covers', () => {
    it('should count both ends of the range', () => {
      expect(monthsInRange({ start: '2026-08', end: '2026-08' })).toBe(1);
      expect(monthsInRange({ start: '2026-06', end: '2026-09' })).toBe(4);
      expect(monthsInRange({ start: '2025-08', end: '2027-08' })).toBe(25);
    });

    /** Zero or less is how the caller tells a range that cannot be shown from one that can. */
    it('should count nothing for a range whose end precedes its start', () => {
      expect(monthsInRange({ start: '2026-09', end: '2026-08' })).toBe(0);
      expect(monthsInRange({ start: '2026-09', end: '2026-07' })).toBe(-1);
    });

    it('should reach from the first day of the opening month to the last of the closing one', () => {
      const bounds = monthRangeBounds({ start: '2025-08', end: '2027-08' });

      expect(toDateKey(bounds.from)).toBe('2025-08-01');
      expect(toDateKey(bounds.to)).toBe('2027-08-31');
    });

    it('should close on the right last day for a short month, leap years included', () => {
      expect(toDateKey(monthRangeBounds({ start: '2026-02', end: '2026-02' }).to)).toBe(
        '2026-02-28',
      );
      expect(toDateKey(monthRangeBounds({ start: '2028-02', end: '2028-02' }).to)).toBe(
        '2028-02-29',
      );
    });
  });

  describe('building the months', () => {
    it('should build one entry per month in the range, oldest first', () => {
      const months = buildMonths({ start: '2025-08', end: '2027-08' }, new Map());

      expect(months.length).toBe(25);
      expect(months[0].key).toBe('2025-08');
      expect(months[12].key).toBe('2026-08');
      expect(months[24].key).toBe('2027-08');
    });

    it('should build nothing for a range whose end precedes its start', () => {
      expect(buildMonths({ start: '2026-09', end: '2026-08' }, new Map())).toEqual([]);
    });

    it('should use local dates for keys rather than shifting to UTC', () => {
      const months = buildMonths(august, new Map());

      expect(months[0].days[0].key).toBe('2026-08-01');
      expect(months[0].days.at(-1)!.key).toBe('2026-08-31');
    });

    it('should give February the right length in a leap year', () => {
      const months = buildMonths({ start: '2028-02', end: '2028-02' }, new Map());

      expect(months[0].days.length).toBe(29);
    });

    it('should flag Saturdays and Sundays as weekend days', () => {
      const days = buildMonths(august, new Map())[0].days;

      // 1 Aug 2026 is a Saturday, so the weekend days are 1, 2, 8, 9, ...
      expect(days.filter((day) => day.weekend).map((day) => day.date.getDate())).toEqual([
        1, 2, 8, 9, 15, 16, 22, 23, 29, 30,
      ]);
    });

    it('should join each day to its stored balance and leave the rest null', () => {
      const months = buildMonths(august, new Map([['2026-08-02', balance('2026-08-02', 500)]]));

      expect(months[0].days[0].balance).toBeNull();
      expect(months[0].days[1].balance!.balance).toBe(500);
    });

    it('should summarise a month by its first day with data', () => {
      const months = buildMonths(
        august,
        new Map([
          ['2026-08-02', balance('2026-08-02', 500, true)],
          ['2026-08-09', balance('2026-08-09', 900)],
        ]),
      );

      expect(months[0].openingBalance!.balance).toBe(500);
      expect(months[0].openingBalance!.predicted).toBe(true);
    });

    it('should report no opening balance for a month with no data', () => {
      const months = buildMonths(august, new Map());

      expect(months[0].openingBalance).toBeNull();
    });
  });
});
