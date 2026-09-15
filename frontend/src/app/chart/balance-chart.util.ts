/**
 * The balance curve: the component measures one box, and everything drawn inside it is worked out
 * here. Kept apart from the component for the reason `connector.util` is -- the geometry is what
 * can go wrong, and none of it needs a browser to be tested.
 */

import { DailyBalance } from '../home/daily-balance.model';
import { toDateKey } from '../home/month.util';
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

/**
 * The band of values the plot shows: what its floor and its top are worth. It is a window onto a
 * taller range rather than the whole of it -- see `initialValueWindow` and `maxScroll`.
 */
export interface ValueWindow {
  low: number;
  high: number;
}

/**
 * The band on show, and the band the view opened on. The second is not merely the first before it
 * was scrolled: it is what the scrolling is bounded by, since the view may be taken down to nought
 * but never above the top it opened at.
 */
export interface ChartView {
  window: ValueWindow;
  initial: ValueWindow;
}

/**
 * One horizontal gridline. A major one is every million and carries a figure; a minor one is every
 * hundred thousand and usually does not -- see `buildValueTicks`.
 */
export interface ValueTick {
  value: number;
  y: number;
  major: boolean;
  labelled: boolean;
}

/**
 * Where the shown band sits within everything that can be scrolled to, as a bar to be drawn down
 * the right of the plot. Null when the whole range is on show and there is nothing to scroll.
 */
export interface ScrollBar {
  /** Left edge of the bar, in the gutter right of the plot. */
  x: number;
  width: number;
  top: number;
  height: number;
  thumbTop: number;
  thumbHeight: number;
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
  /** How far down the scrollable range the shown band sits, or null when it is all of it. */
  scrollBar: ScrollBar | null;
}

const DAY_MS = 86_400_000;

/** Room for the value labels down the left and the month labels underneath. */
const MARGIN = { top: 18, right: 18, bottom: 30, left: 96 } as const;

/** Under this the box is too small to draw anything readable in, so nothing is drawn. */
const MIN_PLOT = 80;

/**
 * The grid's two steps: a labelled line every million, a fainter one every hundred thousand. Fixed
 * figures rather than ones fitted to the data, so that the gridlines mean the same thing wherever
 * the view is scrolled to and whatever the days happen to be worth -- the height of a million is
 * then a height one can carry from one reading to the next.
 */
const MAJOR_STEP = 1_000_000;

const MINOR_STEP = 100_000;

/** Under this the minor lines are closer together than they are readable, so only majors are drawn. */
const MIN_MINOR_GAP = 6;

/** Under this only the majors carry a figure; above it every drawn line does. */
const MIN_VALUE_LABEL_GAP = 24;

/** How far under the lowest day it has to show the view opens, and what either end is rounded to. */
const FUTURE_HEADROOM = 300_000;
const LOW_ROUNDING = 10_000;
const HIGH_ROUNDING = 100_000;

/** The scroll bar down the right of the plot: its width, its inset from the plot, its least thumb. */
const SCROLLBAR_WIDTH = 4;
const SCROLLBAR_INSET = 5;
const MIN_THUMB = 24;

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
 *
 * <p>`view` says which band of values the plot covers; it is the caller's because it moves as the
 * chart is scrolled, while everything else here is a function of the data and the box.
 */
export function buildChart(
  figures: readonly DayFigure[],
  range: DateRange,
  today: Date,
  size: Size,
  view: ChartView,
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

  // Nothing put by anywhere in the range: no second line to draw.
  const anySaved = figures.some((figure) => figure.saved !== 0);
  const { window } = view;
  const x = (date: Date): number =>
    round(plot.left + (dayOffset(range.from, date) / span) * plot.width);
  // A day outside the shown band lands outside the plot, which is what scrolling is for; the
  // drawing is clipped to the plot rather than the band being stretched to hold everything.
  const y = (value: number): number =>
    round(plot.top + ((window.high - value) / (window.high - window.low)) * plot.height);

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
    valueTicks: buildValueTicks(window, plot, y),
    monthTicks: buildMonthTicks(range, plot, x),
    todayX: todayOffset >= 0 && todayOffset <= span ? x(today) : null,
    zeroY: window.low <= 0 && window.high >= 0 ? y(0) : null,
    scrollBar: buildScrollBar(view, plot),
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

/**
 * The band the view opens on: from the lowest day still to come, less a margin of
 * {@link FUTURE_HEADROOM} rounded down to the nearest ten thousand, up to the highest day still to
 * come rounded up to the nearest hundred thousand. Null for a range holding no day at all.
 *
 * <p>It is the days **ahead** that decide it, not the whole range, because that is what the curve
 * is opened to find out: what the balance is about to do, drawn large enough to read a month's
 * movement in. The year behind is drawn on the same axis and is generally further from it, which is
 * exactly what scrolling is for -- a band fitted to a year and a half of history would flatten the
 * part one came to look at. A range with nothing ahead of today (a database not yet projected) has
 * no future days to measure, so it falls back to every day it does hold rather than showing
 * nothing.
 *
 * <p>The figure measured is what is drawn -- the balance with that day's savings in it -- since a
 * band worked out from anything else would be a band the line can leave.
 *
 * <p>The headroom is what keeps the low end a true floor: it is unrounded spending that carries a
 * projection down, so the view leaves room under the lowest day for the days to come to fall into
 * without the whole curve having to be re-framed.
 */
export function initialValueWindow(figures: readonly DayFigure[], today: Date): ValueWindow | null {
  const key = toDateKey(today);
  const ahead = figures.filter((figure) => figure.date > key);
  const measured = ahead.length > 0 ? ahead : figures;
  if (measured.length === 0) {
    return null;
  }

  let lowest = Infinity;
  let highest = -Infinity;
  for (const { balance } of measured) {
    lowest = Math.min(lowest, balance);
    highest = Math.max(highest, balance);
  }

  // The headroom is wider than either rounding, so the two ends cannot meet however flat the days
  // are: there is always a band left to draw in.
  return {
    low: Math.floor((lowest - FUTURE_HEADROOM) / LOW_ROUNDING) * LOW_ROUNDING,
    high: Math.ceil(highest / HIGH_ROUNDING) * HIGH_ROUNDING,
  };
}

/**
 * The lowest figure the view may be scrolled down to. Nought, which is the floor the balance is
 * read against and the one place worth stopping at -- unless the view already opened under it, when
 * it is the view's own foot: what is on screen from the start is never scrolled out of reach.
 */
export function scrollFloor(initial: ValueWindow): number {
  return Math.min(0, initial.low);
}

/**
 * How far below the band it opened on the view may be taken, in forints. Scrolling up past that
 * band is not offered at all: its top is the highest day the curve reaches, so there is nothing
 * above it to see.
 */
export function maxScroll(initial: ValueWindow): number {
  return initial.low - scrollFloor(initial);
}

/**
 * What one press of an arrow key moves the view by: a tenth of the band on show, taken to the
 * nearest gridline, and never less than one of them.
 *
 * <p>A tenth rather than a gridline outright because the band is as tall as the figures make it: a
 * hundred thousand is a third of a short band and a fiftieth of a deep one, and a key that covers a
 * screen in ten presses on either is the one worth having. Landing on a gridline is what keeps the
 * figures down the axis round while it moves.
 */
export function keyScrollStep(window: ValueWindow): number {
  const tenth = (window.high - window.low) / 10;

  return Math.max(Math.round(tenth / MINOR_STEP) * MINOR_STEP, MINOR_STEP);
}

/** The band on show once `scrolledBy` forints of scrolling are taken off the one it opened on. */
export function scrolledWindow(initial: ValueWindow, scrolledBy: number): ValueWindow {
  const offset = Math.min(Math.max(scrolledBy, 0), maxScroll(initial));

  return { low: initial.low - offset, high: initial.high - offset };
}

/**
 * The gridlines across the shown band: one every hundred thousand, every tenth of them -- the whole
 * millions -- a major line carrying a figure.
 *
 * <p>Both steps are fixed rather than fitted to the data (see {@link MAJOR_STEP}), so on a tall
 * band the minor lines can come closer together than they can be told apart, and their figures
 * closer still. Either is dropped where there is no room for it, the majors outlasting the minors:
 * a grid too fine to read is worse than a coarser one, and a figure is worth more room than a line.
 */
function buildValueTicks(
  window: ValueWindow,
  plot: Plot,
  y: (value: number) => number,
): ValueTick[] {
  const span = window.high - window.low;
  const minorGap = (MINOR_STEP / span) * plot.height;
  const step = minorGap >= MIN_MINOR_GAP ? MINOR_STEP : MAJOR_STEP;
  const labelEvery = minorGap >= MIN_VALUE_LABEL_GAP ? step : MAJOR_STEP;

  const ticks: ValueTick[] = [];
  // Every figure in play is a whole multiple of ten thousand, so stepping cannot drift off them.
  for (let value = Math.ceil(window.low / step) * step; value <= window.high; value += step) {
    ticks.push({
      value,
      y: y(value),
      major: value % MAJOR_STEP === 0,
      labelled: value % labelEvery === 0,
    });
  }

  return ticks;
}

/**
 * Where the shown band sits in everything that can be scrolled to. Null when the two are the same
 * band: a bar saying the whole of it is on show is a bar saying nothing.
 */
function buildScrollBar(view: ChartView, plot: Plot): ScrollBar | null {
  const floor = scrollFloor(view.initial);
  const total = view.initial.high - floor;
  const shown = view.window.high - view.window.low;
  if (total <= shown) {
    return null;
  }

  // A thumb given its true share of the bar can come out a couple of pixels tall on a deep range;
  // a floor under it costs the travel a little accuracy and keeps it something one can see.
  const thumbHeight = Math.max(round((shown / total) * plot.height), MIN_THUMB);
  const scrolled = (view.initial.high - view.window.high) / (total - shown);

  return {
    x: plot.left + plot.width + SCROLLBAR_INSET,
    width: SCROLLBAR_WIDTH,
    top: plot.top,
    height: plot.height,
    thumbTop: round(plot.top + scrolled * (plot.height - thumbHeight)),
    thumbHeight,
  };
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
