/**
 * The balance curve: the component measures one box, and everything drawn inside it is worked out
 * here. Kept apart from the component for the reason `connector.util` is -- the geometry is what
 * can go wrong, and none of it needs a browser to be tested.
 */

import { DailyBalance } from '../home/daily-balance.model';
import { Saving } from '../savings/saving.model';

/** Inclusive first and last day the x axis spans, whether or not either has a stored balance. */
export interface DateRange {
  from: Date;
  to: Date;
}

export interface Size {
  width: number;
  height: number;
}

/** The box the curve is drawn in, inside the gutters the axis labels need. */
export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * One day as the chart draws it: what was held altogether, and how much of that was put by.
 *
 * <p>Two figures rather than one because two lines are drawn -- the savings are a part of the
 * balance, not a thing beside it, so the balance line is the sum and the savings line says how much
 * of that sum is money the account never held.
 */
export interface DayFigure {
  /** ISO `YYYY-MM-DD`, as day rows are keyed everywhere else. */
  date: string;
  /** The stored balance plus the day's savings: everything held that day. */
  balance: number;
  /** The savings alone, nought on a day no span covers. */
  saved: number;
  predicted: boolean;
}

/**
 * One unbroken stroke of the curve. The days are split into runs so that neither a gap in the
 * record nor the change from settled to predicted is drawn through: a run covers consecutive days
 * of one kind and nothing else.
 */
export interface ChartLine {
  /** `d` of the polyline, in the SVG's own coordinates. */
  path: string;
  predicted: boolean;
}

/** One horizontal gridline, at a round figure the axis labels. */
export interface ValueTick {
  value: number;
  y: number;
}

/** One month boundary along the bottom; only some carry a label -- see `buildMonthTicks`. */
export interface MonthTick {
  date: Date;
  x: number;
  labelled: boolean;
}

/** One plotted day, kept for the crosshair to find and the readout to name. */
export interface ChartPoint {
  /** ISO `YYYY-MM-DD`, as day rows are keyed everywhere else. */
  key: string;
  date: Date;
  /** Everything held that day: the stored balance plus the savings. */
  balance: number;
  /** The savings alone -- what the line under the balance is drawn from. */
  saved: number;
  predicted: boolean;
  x: number;
  y: number;
  /** y of the savings alone, on the same axis as `y`. */
  savedY: number;
}

export interface BalanceChart {
  /** Size of the SVG itself, gutters included. */
  width: number;
  height: number;
  plot: Plot;
  lines: ChartLine[];
  /**
   * The savings line, as `d` strings -- empty when the range holds no savings at all, which is
   * what keeps a database with none from carrying a flat rule along its floor.
   */
  savingsLines: string[];
  valueTicks: ValueTick[];
  monthTicks: MonthTick[];
  /** Every plotted day, in date order -- what `nearestPoint` searches. */
  points: ChartPoint[];
  /** x of today's rule, or null when today falls outside the range. */
  todayX: number | null;
  /** y of the zero rule, or null when the plotted band does not reach zero. */
  zeroY: number | null;
}

const DAY_MS = 86_400_000;

/** Room for the value labels down the left and the month labels underneath. */
const MARGIN = { top: 18, right: 18, bottom: 30, left: 96 } as const;

/** Under this the box is too small to draw anything readable in, so nothing is drawn. */
const MIN_PLOT = 80;

/** How many gridlines to aim for; the round step coming nearest that decides the real count. */
const TARGET_VALUE_TICKS = 5;

/**
 * Narrowest gap two month labels may stand at before every other one is dropped. Wider than a
 * label ("2026 szept." runs to some 60 pixels) by enough to keep a gap between two of them, the
 * one anchored in from an edge included.
 */
const MIN_MONTH_LABEL_GAP = 80;

/**
 * The strides a month axis reads naturally at: every month, every other, a quarter, a third of a
 * year, a half, a year. Each divides twelve, which is also what keeps January labelled whichever
 * of them the width calls for.
 */
const MONTH_STRIDES = [1, 2, 3, 4, 6, 12];

const round = (value: number): number => Math.round(value * 10) / 10;

/**
 * Whole days from `from` to `date`. Both are local midnights, so an hour of daylight saving can
 * creep in either way; rounding is what takes it back out.
 */
export function dayOffset(from: Date, date: Date): number {
  return Math.round((date.getTime() - from.getTime()) / DAY_MS);
}

/**
 * Each stored balance as a day the chart can draw: the figure with that day's savings added, and
 * the savings on their own.
 *
 * <p>Savings are money kept outside the account the rest of the app tracks, so no transaction ever
 * books them and they reach no stored balance. Only the curve adds them -- the month list is an
 * account of the account, where a figure nothing was booked for would not belong.
 *
 * <p>A day's savings are the sum of every span covering it, which is nought when no span does: a
 * gap between two savings is a day nothing was put by, not a day to carry the figure before it
 * forward. Several at once (a bond beside a deposit) are several spans, and add up.
 *
 * <p>Both ends are compared as text, which for `YYYY-MM-DD` is comparing as dates -- and the end
 * is exclusive, so the day two spans meet on carries the later figure alone.
 */
export function withSavings(
  balances: readonly DailyBalance[],
  savings: readonly Saving[],
): DayFigure[] {
  return balances.map((balance) => {
    const saved = savedOn(savings, balance.date);

    return {
      date: balance.date,
      balance: balance.balance + saved,
      saved,
      predicted: balance.predicted,
    };
  });
}

/** What every span covering `key` is worth, added up. */
function savedOn(savings: readonly Saving[], key: string): number {
  let total = 0;
  for (const saving of savings) {
    if (saving.from <= key && (saving.to === null || key < saving.to)) {
      total += saving.amount;
    }
  }

  return total;
}

/**
 * Everything drawn for `figures` over `range` inside a box of `size`. Null when there is nothing
 * to draw or nowhere to draw it: no stored balance in the range, a range not even a day long, or a
 * box with no room left once the gutters are taken out of it.
 *
 * <p>`figures` is expected in date order, which is the order the API answers in.
 */
export function buildChart(
  figures: readonly DayFigure[],
  range: DateRange,
  today: Date,
  size: Size,
): BalanceChart | null {
  const plot: Plot = {
    left: MARGIN.left,
    top: MARGIN.top,
    width: size.width - MARGIN.left - MARGIN.right,
    height: size.height - MARGIN.top - MARGIN.bottom,
  };

  const span = dayOffset(range.from, range.to);
  if (figures.length === 0 || span < 1 || plot.width < MIN_PLOT || plot.height < MIN_PLOT) {
    return null;
  }

  // Nothing put by anywhere in the range: no second line to draw, and no reason to let a series of
  // noughts drag the axis down to a floor the balance never goes near.
  const anySaved = figures.some((figure) => figure.saved !== 0);
  const band = valueBand(figures, anySaved);
  const x = (date: Date): number =>
    round(plot.left + (dayOffset(range.from, date) / span) * plot.width);
  const y = (value: number): number =>
    round(plot.top + ((band.high - value) / (band.high - band.low)) * plot.height);

  const points = figures.map<ChartPoint>((figure) => {
    const date = parseKey(figure.date);

    return {
      key: figure.date,
      date,
      balance: figure.balance,
      saved: figure.saved,
      predicted: figure.predicted,
      x: x(date),
      y: y(figure.balance),
      savedY: y(figure.saved),
    };
  });

  const todayOffset = dayOffset(range.from, today);

  return {
    width: size.width,
    height: size.height,
    plot,
    points,
    lines: buildLines(points),
    savingsLines: anySaved ? buildSavingsLines(points) : [],
    valueTicks: buildValueTicks(band, y),
    monthTicks: buildMonthTicks(range, plot, x),
    todayX: todayOffset >= 0 && todayOffset <= span ? x(today) : null,
    zeroY: band.low <= 0 && band.high >= 0 ? y(0) : null,
  };
}

/**
 * The day nearest `x`, which is what the crosshair snaps to: a reader aims at a date on the axis,
 * never at one pixel of a two-pixel line. Null only for a chart holding no points, which is a
 * chart that cannot be built in the first place.
 */
export function nearestPoint(chart: BalanceChart, x: number): ChartPoint | null {
  const { points } = chart;
  if (points.length === 0) {
    return null;
  }

  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].x < x) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  const after = points[low];
  const before = points[low - 1];

  return before && x - before.x < after.x - x ? before : after;
}

interface ValueBand {
  low: number;
  high: number;
  step: number;
}

/**
 * The band of values the y axis covers, rounded out to whole steps so that every gridline lands on
 * a figure worth printing.
 *
 * <p>It is fitted to the data rather than started at zero, and deliberately: an account's balance
 * sits in a band a long way from zero, so a zero-based axis would flatten a year's movement into a
 * straight line and lose the one thing a curve is drawn for. Every gridline is labelled and the
 * zero rule is drawn whenever the band does reach it, so where the floor lies is never left to be
 * guessed at. It is also why nothing is filled in under the curve: the area between the line and a
 * floor that is not zero measures nothing.
 *
 * <p>Both lines have to fit in it, so the savings count towards the band whenever any are drawn --
 * a line the axis leaves off the plot would be worse than no line. That does usually reach down to
 * nought, the savings being nought before the first span begins, and the balance curve is flatter
 * for it: the price of drawing the two against each other rather than on axes that cannot be
 * compared.
 *
 * @param withSaved whether the savings are drawn, and so have to fit
 */
function valueBand(figures: readonly DayFigure[], withSaved: boolean): ValueBand {
  let lowest = Infinity;
  let highest = -Infinity;
  for (const { balance, saved } of figures) {
    lowest = Math.min(lowest, balance);
    highest = Math.max(highest, balance);
    if (withSaved) {
      lowest = Math.min(lowest, saved);
      highest = Math.max(highest, saved);
    }
  }

  // A run of identical balances still needs a band to sit in, and its own magnitude is the only
  // thing there is to scale that band by.
  const spread = highest - lowest || Math.abs(highest) || 1;
  const step = niceStep(spread / TARGET_VALUE_TICKS);
  const low = Math.floor(lowest / step) * step;
  const high = Math.ceil(highest / step) * step;

  return low === high ? { low: low - step, high: high + step, step } : { low, high, step };
}

/** The 1 / 2 / 5 / 10 multiple of a power of ten nearest above `rough`. */
function niceStep(rough: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const factor = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;

  return factor * magnitude;
}

function buildValueTicks(band: ValueBand, y: (value: number) => number): ValueTick[] {
  // Counted out rather than accumulated, so that a fractional step cannot drift off the round
  // figures the band was rounded to.
  const count = Math.round((band.high - band.low) / band.step);

  return Array.from({ length: count + 1 }, (_, index) => {
    const value = band.low + index * band.step;

    return { value, y: y(value) };
  });
}

/**
 * Every month boundary inside the range, with the ones carrying a label marked. Which those are is
 * decided by the room a label has: they are dropped a whole stride at a time rather than one by
 * one, and the stride is anchored to January, so a year always opens on a labelled tick whatever
 * month the range itself starts in.
 */
function buildMonthTicks(range: DateRange, plot: Plot, x: (date: Date) => number): MonthTick[] {
  const dates: Date[] = [];
  // The first of the month on or after the range's own start: a range opening mid-month has no
  // boundary to mark until the month after it.
  let date = new Date(
    range.from.getFullYear(),
    range.from.getMonth() + (range.from.getDate() > 1 ? 1 : 0),
    1,
  );

  while (date <= range.to) {
    dates.push(date);
    date = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  }

  const stride = labelStride(plot.width / Math.max(dates.length - 1, 1));

  return dates.map((month) => ({
    date: month,
    x: x(month),
    labelled: (month.getFullYear() * 12 + month.getMonth()) % stride === 0,
  }));
}

/** How many months apart the labels stand, given how far apart the ticks themselves are. */
function labelStride(spacing: number): number {
  const needed = MIN_MONTH_LABEL_GAP / spacing;

  // Past a year apart, whole years: a stride that is not a whole number of them would have the
  // label wandering round the calendar instead of naming the same month each time.
  return MONTH_STRIDES.find((stride) => stride >= needed) ?? Math.ceil(needed / 12) * 12;
}

/**
 * The curve, split into unbroken strokes. A run ends where the next stored day is not the day
 * after -- drawing straight across a gap in the record would invent the balances it spans -- and
 * where the next day is of the other kind, so that what the bank has accounted for and what the
 * projection expects are never one stroke.
 */
function buildLines(points: readonly ChartPoint[]): ChartLine[] {
  const lines: ChartLine[] = [];
  let run: ChartPoint[] = [];
  let predicted = false;

  const close = (): void => {
    if (run.length > 0) {
      lines.push({ path: polyline(run, balanceY), predicted });
    }
  };

  for (const point of points) {
    const previous = run.at(-1);
    const consecutive = !!previous && dayOffset(previous.date, point.date) === 1;

    if (previous && (!consecutive || predicted !== point.predicted)) {
      close();
      // Consecutive days of different kinds meet rather than leaving a day-wide hole: the new run
      // opens on the old one's last point, so the change reads as a change of stroke.
      run = consecutive ? [previous] : [];
    }

    predicted = point.predicted;
    run.push(point);
  }

  close();

  return lines;
}

/**
 * The savings line, split into unbroken strokes the same way the balance is -- but only where the
 * record has a gap. Settled and predicted mean nothing to it: a saving is an amount somebody says
 * is being held over a span of days, neither an account of what the bank did nor a projection of
 * what it will do, so the line is one kind of stroke throughout.
 */
function buildSavingsLines(points: readonly ChartPoint[]): string[] {
  const lines: string[] = [];
  let run: ChartPoint[] = [];

  const close = (): void => {
    if (run.length > 0) {
      lines.push(polyline(run, savedY));
    }
  };

  for (const point of points) {
    const previous = run.at(-1);
    if (previous && dayOffset(previous.date, point.date) !== 1) {
      close();
      run = [];
    }

    run.push(point);
  }

  close();

  return lines;
}

const balanceY = (point: ChartPoint): number => point.y;
const savedY = (point: ChartPoint): number => point.savedY;

/** A run as an SVG polyline, drawn at whichever of the point's two heights `y` reads. */
function polyline(run: readonly ChartPoint[], y: (point: ChartPoint) => number): string {
  const [first, ...rest] = run;
  const head = `M ${first.x} ${y(first)}`;

  // A run of one is drawn as a line to itself: under a round cap that is a dot, which is the only
  // way a day standing alone between two gaps shows at all.
  return rest.length === 0
    ? `${head} L ${first.x} ${y(first)}`
    : `${head} ${rest.map((point) => `L ${point.x} ${y(point)}`).join(' ')}`;
}

/** Local midnight of an ISO `YYYY-MM-DD`. `new Date(key)` reads it as UTC and shifts the day. */
function parseKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);

  return new Date(year, month - 1, day);
}
