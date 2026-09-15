import { DailyBalance } from '../home/daily-balance.model';
import { Saving } from '../savings/saving.model';
import {
  ChartView,
  DayFigure,
  buildChart,
  initialValueWindow,
  keyScrollStep,
  maxScroll,
  nearestPoint,
  scrollFloor,
  scrolledWindow,
  withSavings,
} from './balance-chart.util';

describe('buildChart', () => {
  /** Round numbers either way, so the geometry in an expectation is worked out rather than read. */
  const SIZE = { width: 1114, height: 348 };
  /** Which leaves a 1000x300 plot at (96, 18) -- the margins are constants of the module. */
  const PLOT = { left: 96, top: 18, width: 1000, height: 300 };

  const range = { from: new Date(2026, 0, 1), to: new Date(2026, 0, 11) };
  const today = new Date(2026, 0, 6);

  /**
   * The band a test draws against, given outright: what the view opens on is the component's to
   * work out (see `initialValueWindow` below), and a test of the geometry should not have to.
   */
  const view = (low: number, high: number, initial = { low, high }): ChartView => ({
    window: { low, high },
    initial,
  });

  /** A day with nothing put by, which is most of them; the savings have a describe of their own. */
  const balance = (date: string, amount: number, predicted = false): DayFigure => ({
    date,
    balance: amount,
    saved: 0,
    predicted,
  });

  const dayKey = (index: number): string => `2026-01-${String(index + 1).padStart(2, '0')}`;

  /** Consecutive days from the range's start, so only the balances have to be written out. */
  const run = (amounts: number[], predicted = false): DayFigure[] =>
    amounts.map((amount, index) => balance(dayKey(index), amount, predicted));

  /** The same run with a savings figure against each day. */
  const savedRun = (amounts: number[], saved: number[]): DayFigure[] =>
    amounts.map((amount, index) => ({ ...balance(dayKey(index), amount), saved: saved[index] }));

  it('should spread the days across the range rather than across the days it holds', () => {
    // Three stored days out of eleven: the first sits at the left edge, the last a fifth along,
    // because the axis is the range and not the data.
    const chart = buildChart(run([0, 0, 0]), range, today, SIZE, view(0, 100))!;

    expect(chart.points.map((point) => point.x)).toEqual([96, 196, 296]);
  });

  it('should draw one stroke through consecutive days of the same kind', () => {
    const chart = buildChart(run([100, 200, 300]), range, today, SIZE, view(100, 300))!;

    expect(chart.lines).toHaveLength(1);
    expect(chart.lines[0].predicted).toBe(false);
    expect(chart.lines[0].path).toBe('M 96 318 L 196 168 L 296 18');
  });

  it('should break the stroke at a gap rather than inventing the days it spans', () => {
    const chart = buildChart(
      [balance('2026-01-01', 100), balance('2026-01-02', 200), balance('2026-01-05', 300)],
      range,
      today,
      SIZE,
      view(100, 300),
    )!;

    expect(chart.lines.map((line) => line.path)).toEqual([
      'M 96 318 L 196 168',
      // A day standing alone is a line to itself, which under a round cap is a dot.
      'M 496 18 L 496 18',
    ]);
  });

  it('should hand the predicted days their own stroke, meeting the settled one', () => {
    const chart = buildChart(
      [...run([100, 200]), balance('2026-01-03', 300, true)],
      range,
      today,
      SIZE,
      view(100, 300),
    )!;

    expect(chart.lines.map((line) => ({ path: line.path, predicted: line.predicted }))).toEqual([
      { path: 'M 96 318 L 196 168', predicted: false },
      // Opens on the settled run's last point, so the change of kind leaves no day-wide hole.
      { path: 'M 196 168 L 296 18', predicted: true },
    ]);
  });

  /**
   * A day outside the shown band is scrolled to rather than squeezed in, so it is plotted where it
   * falls -- off the plot, for the drawing to clip -- and not pulled back to the edge.
   */
  it('should plot a day outside the shown band outside the plot', () => {
    const chart = buildChart(run([100, 500]), range, today, SIZE, view(100, 300))!;

    expect(chart.points[0].y).toBe(PLOT.top + PLOT.height);
    expect(chart.points[1].y).toBeLessThan(PLOT.top);
  });

  it('should rule the zero line only where the shown band reaches it', () => {
    expect(buildChart(run([-100, 300]), range, today, SIZE, view(-100, 300))!.zeroY).toBe(243);
    expect(
      buildChart(run([200_000, 300_000]), range, today, SIZE, view(200_000, 300_000))!.zeroY,
    ).toBeNull();
  });

  it('should rule today only while it falls inside the range', () => {
    expect(buildChart(run([100, 200]), range, today, SIZE, view(100, 200))!.todayX).toBe(596);
    expect(
      buildChart(run([100, 200]), range, new Date(2026, 1, 20), SIZE, view(100, 200))!.todayX,
    ).toBeNull();
  });

  it('should mark every month boundary inside the range', () => {
    const year = { from: new Date(2025, 8, 13), to: new Date(2027, 8, 13) };
    const chart = buildChart(run([100, 200]), year, new Date(2026, 8, 13), SIZE, view(100, 200))!;

    // The first of each month from October 2025 through September 2027: a range opening on the
    // 13th has no boundary to mark in the month it starts in.
    expect(chart.monthTicks).toHaveLength(24);
    expect(chart.monthTicks[0].date).toEqual(new Date(2025, 9, 1));
    expect(chart.monthTicks.at(-1)!.date).toEqual(new Date(2027, 8, 1));
  });

  it('should thin the month labels to what fits, keeping January labelled', () => {
    const year = { from: new Date(2025, 8, 13), to: new Date(2027, 8, 13) };
    const narrow = buildChart(
      run([100, 200]),
      year,
      new Date(2026, 8, 13),
      { width: 500, height: 348 },
      view(100, 200),
    )!;

    const labelled = narrow.monthTicks.filter((tick) => tick.labelled).map((tick) => tick.date);

    // Two years across 386 pixels of plot leaves the months some 17 apart, which rounds up to the
    // half-year -- and every stride is a divisor of twelve, so the months named are the same ones
    // each year and January is always among them.
    expect(labelled.map((date) => `${date.getFullYear()}-${date.getMonth()}`)).toEqual([
      '2026-0',
      '2026-6',
      '2027-0',
      '2027-6',
    ]);
  });

  it('should draw the savings as a line of their own under the balance', () => {
    // A balance of 300 holding 100 in savings, rising to 500 holding 200.
    const chart = buildChart(
      savedRun([300, 400, 500], [100, 100, 200]),
      range,
      today,
      SIZE,
      view(100, 500),
    )!;

    expect(chart.lines).toHaveLength(1);
    expect(chart.savingsLines).toHaveLength(1);
    // The savings take the same x's as the balance stroke, at the heights the savings alone reach
    // -- always under it, being a part of it.
    expect(chart.savingsLines[0]).toBe('M 96 318 L 196 318 L 296 243');
    expect(chart.lines[0].path).toBe('M 96 168 L 196 93 L 296 18');
  });

  /** Settled and predicted mean nothing to a saving, so its line takes one stroke throughout. */
  it('should draw the savings through the change from settled to predicted', () => {
    const chart = buildChart(
      [
        ...savedRun([300, 400], [100, 100]),
        { date: '2026-01-03', balance: 500, saved: 100, predicted: true },
      ],
      range,
      today,
      SIZE,
      view(100, 500),
    )!;

    expect(chart.lines).toHaveLength(2);
    expect(chart.savingsLines).toHaveLength(1);
  });

  it('should break the savings line at a gap, as the balance breaks', () => {
    const chart = buildChart(
      [
        { date: '2026-01-01', balance: 300, saved: 100, predicted: false },
        { date: '2026-01-02', balance: 400, saved: 100, predicted: false },
        { date: '2026-01-05', balance: 500, saved: 200, predicted: false },
      ],
      range,
      today,
      SIZE,
      view(100, 500),
    )!;

    expect(chart.savingsLines).toHaveLength(2);
  });

  it('should draw no savings line where nothing was put by', () => {
    const chart = buildChart(run([200_000, 300_000]), range, today, SIZE, view(200_000, 300_000))!;

    expect(chart.savingsLines).toEqual([]);
  });

  it('should draw nothing where there is nothing to draw, or nowhere to draw it', () => {
    const band = view(100, 200);

    expect(buildChart([], range, today, SIZE, band)).toBeNull();
    expect(
      buildChart(run([100, 200]), { from: range.from, to: range.from }, today, SIZE, band),
    ).toBeNull();
    expect(buildChart(run([100, 200]), range, today, { width: 120, height: 348 }, band)).toBeNull();
    expect(buildChart(run([100, 200]), range, today, { width: 1096, height: 60 }, band)).toBeNull();
  });

  describe('the value grid', () => {
    const ticks = (low: number, high: number): number[] =>
      buildChart(run([low, high]), range, today, SIZE, view(low, high))!.valueTicks.map(
        (tick) => tick.value,
      );

    const labelled = (low: number, high: number): number[] =>
      buildChart(run([low, high]), range, today, SIZE, view(low, high))!
        .valueTicks.filter((tick) => tick.labelled)
        .map((tick) => tick.value);

    it('should rule a line every hundred thousand and mark the millions', () => {
      const chart = buildChart(run([0, 1_000_000]), range, today, SIZE, view(0, 1_000_000))!;

      expect(chart.valueTicks).toHaveLength(11);
      expect(chart.valueTicks.map((tick) => tick.value)).toEqual([
        0, 100_000, 200_000, 300_000, 400_000, 500_000, 600_000, 700_000, 800_000, 900_000,
        1_000_000,
      ]);
      expect(chart.valueTicks.filter((tick) => tick.major).map((tick) => tick.value)).toEqual([
        0, 1_000_000,
      ]);
      // A hundred thousand stands 30 pixels up this band, which is room enough for every figure.
      expect(chart.valueTicks.every((tick) => tick.labelled)).toBe(true);
    });

    it('should start the lines at the first round figure inside the band', () => {
      expect(ticks(340_000, 1_250_000)).toEqual([
        400_000, 500_000, 600_000, 700_000, 800_000, 900_000, 1_000_000, 1_100_000, 1_200_000,
      ]);
    });

    /** Ten pixels apart is a grid one can still read past; the figures on it are not. */
    it('should leave the figures to the millions once the lines crowd', () => {
      expect(ticks(0, 3_000_000)).toHaveLength(31);
      expect(labelled(0, 3_000_000)).toEqual([0, 1_000_000, 2_000_000, 3_000_000]);
    });

    /** Three pixels apart is a hatch, not a scale, so the hundred thousands go altogether. */
    it('should drop the minor lines on a band too deep to fit them', () => {
      expect(ticks(0, 10_000_000)).toEqual([
        0, 1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000, 6_000_000, 7_000_000, 8_000_000,
        9_000_000, 10_000_000,
      ]);
    });
  });

  describe('the scroll bar', () => {
    /** Opened on 200 000 .. 1 500 000, which leaves 200 000 of axis below to be scrolled to. */
    const initial = { low: 200_000, high: 1_500_000 };

    const bar = (window: { low: number; high: number }) =>
      buildChart(run([100, 200]), range, today, SIZE, { window, initial })!.scrollBar;

    it('should stand at the top of the track on the band the view opened on', () => {
      expect(bar(initial)).toEqual({
        x: PLOT.left + PLOT.width + 5,
        width: 4,
        top: PLOT.top,
        // 1 300 000 of the 1 500 000 that can be reached is on show.
        height: PLOT.height,
        thumbTop: PLOT.top,
        thumbHeight: 260,
      });
    });

    it('should stand at the foot of it once the view is down at nought', () => {
      expect(bar({ low: 0, high: 1_300_000 })!.thumbTop).toBe(PLOT.top + PLOT.height - 260);
    });

    it('should not be drawn where the whole of the axis is already on show', () => {
      // A view opening under nought is its own floor: there is nothing below it to scroll to.
      const deep = view(-100_000, 500_000);

      expect(buildChart(run([100, 200]), range, today, SIZE, deep)!.scrollBar).toBeNull();
    });
  });
});

describe('initialValueWindow', () => {
  const today = new Date(2026, 0, 6);

  const day = (date: string, amount: number): DayFigure => ({
    date,
    balance: amount,
    saved: 0,
    predicted: false,
  });

  it('should open on the days still to come, a margin under the lowest of them', () => {
    const window = initialValueWindow(
      [day('2026-01-07', 845_000), day('2026-01-08', 1_234_567), day('2026-01-09', 900_000)],
      today,
    );

    // 845 000 less the 300 000 of headroom, rounded down to the ten thousand; and the highest day
    // rounded up to the hundred thousand.
    expect(window).toEqual({ low: 540_000, high: 1_300_000 });
  });

  it('should leave the days behind today out of it', () => {
    const window = initialValueWindow(
      [
        day('2026-01-02', 9_000_000),
        day('2026-01-03', -5_000_000),
        // Today itself is behind the forecast as much as yesterday is.
        day('2026-01-06', 8_000_000),
        day('2026-01-07', 845_000),
        day('2026-01-08', 1_234_567),
      ],
      today,
    );

    expect(window).toEqual({ low: 540_000, high: 1_300_000 });
  });

  /** A database not yet projected has no days ahead to frame, so it is framed by what it has. */
  it('should fall back to every day it holds when nothing is ahead', () => {
    expect(initialValueWindow([day('2026-01-02', 845_000)], today)).toEqual({
      low: 540_000,
      high: 900_000,
    });
  });

  /** The headroom is wider than either rounding, so even a flat run has a band to sit in. */
  it('should give a flat run a band to sit in', () => {
    const window = initialValueWindow(
      [day('2026-01-07', 500_000), day('2026-01-08', 500_000)],
      today,
    )!;

    expect(window.low).toBeLessThan(window.high);
    expect(window).toEqual({ low: 200_000, high: 500_000 });
  });

  it('should have no band to offer for no days at all', () => {
    expect(initialValueWindow([], today)).toBeNull();
  });
});

describe('scrolling the value axis', () => {
  const initial = { low: 200_000, high: 1_500_000 };

  it('should let the view down as far as nought and no further', () => {
    expect(scrollFloor(initial)).toBe(0);
    expect(maxScroll(initial)).toBe(200_000);
    expect(scrolledWindow(initial, 50_000)).toEqual({ low: 150_000, high: 1_450_000 });
    expect(scrolledWindow(initial, 999_999)).toEqual({ low: 0, high: 1_300_000 });
  });

  it('should not let it above the band it opened on', () => {
    expect(scrolledWindow(initial, -500_000)).toEqual(initial);
  });

  /** Ten presses cover the band on show, whether that band is a million tall or five. */
  it('should step a key press by a tenth of the band, on a gridline', () => {
    expect(keyScrollStep({ low: 0, high: 5_000_000 })).toBe(500_000);
    expect(keyScrollStep({ low: 1_200_000, high: 2_200_000 })).toBe(100_000);
    // A tenth of a short band rounds away to nothing, so one gridline is the least it may be.
    expect(keyScrollStep({ low: 1_200_000, high: 1_500_000 })).toBe(100_000);
  });

  /** What is on show from the start is never scrolled out of reach, nought or no nought. */
  it('should take a view opening under nought as its own floor', () => {
    const deep = { low: -100_000, high: 500_000 };

    expect(scrollFloor(deep)).toBe(-100_000);
    expect(maxScroll(deep)).toBe(0);
    expect(scrolledWindow(deep, 300_000)).toEqual(deep);
  });
});

describe('nearestPoint', () => {
  const range = { from: new Date(2026, 0, 1), to: new Date(2026, 0, 11) };
  const chart = buildChart(
    [1, 2, 3].map((day) => ({
      date: `2026-01-0${day}`,
      balance: day * 100,
      saved: 0,
      predicted: false,
    })),
    range,
    new Date(2026, 0, 6),
    { width: 1114, height: 348 },
    { window: { low: 100, high: 300 }, initial: { low: 100, high: 300 } },
  )!;

  // The three days sit at x = 96, 196 and 296.
  it('should snap to the day the pointer is nearest', () => {
    expect(nearestPoint(chart, 140)!.key).toBe('2026-01-01');
    expect(nearestPoint(chart, 160)!.key).toBe('2026-01-02');
  });

  it('should snap to the end nearest a pointer past either of them', () => {
    expect(nearestPoint(chart, -50)!.key).toBe('2026-01-01');
    expect(nearestPoint(chart, 900)!.key).toBe('2026-01-03');
  });
});

describe('withSavings', () => {
  const day = (date: string, amount: number): DailyBalance => ({
    date,
    balance: amount,
    balanceSetManually: false,
    predicted: false,
    reviewed: false,
    unpairedSpend: 0,
  });

  const saving = (from: string, to: string | null, amount: number): Saving => ({
    id: 1,
    from,
    to,
    amount,
    comment: 'Megtakarítás',
  });

  const days = [day('2026-01-01', 1000), day('2026-01-02', 2000), day('2026-01-03', 3000)];

  const balances = (result: DayFigure[]): number[] => result.map((one) => one.balance);
  const saved = (result: DayFigure[]): number[] => result.map((one) => one.saved);

  it('should add what was held that day to the day it was held on', () => {
    expect(balances(withSavings(days, [saving('2026-01-02', null, 500)]))).toEqual([
      1000, 2500, 3500,
    ]);
  });

  /** The savings are kept apart as well as added in: the chart draws a line of each. */
  it('should carry the savings alone beside the sum', () => {
    const result = withSavings(days, [saving('2026-01-02', null, 500)]);

    expect(saved(result)).toEqual([0, 500, 500]);
    expect(result[1]).toEqual({ date: '2026-01-02', balance: 2500, saved: 500, predicted: false });
  });

  /** The end is the first day the amount no longer counts. */
  it('should stop counting a saving on its closing date', () => {
    expect(balances(withSavings(days, [saving('2026-01-01', '2026-01-03', 500)]))).toEqual([
      1500, 2500, 3000,
    ]);
  });

  /**
   * Which is what makes a ladder of figures work: the legacy export writes a figure that changed
   * as two rows meeting on one date, and that date carries the later figure alone.
   */
  it('should carry the later figure alone on the day two spans meet', () => {
    const result = withSavings(days, [
      saving('2026-01-01', '2026-01-02', 500),
      saving('2026-01-02', null, 900),
    ]);

    expect(balances(result)).toEqual([1500, 2900, 3900]);
  });

  it('should add up savings held at the same time', () => {
    const result = withSavings(days, [
      saving('2026-01-01', null, 500),
      saving('2026-01-01', null, 300),
    ]);

    expect(balances(result)).toEqual([1800, 2800, 3800]);
  });

  /** A gap between two savings is a day nothing was put by, not one to carry the figure forward. */
  it('should leave a day no span covers as the account alone', () => {
    const result = withSavings(days, [
      saving('2026-01-01', '2026-01-02', 500),
      saving('2026-01-03', null, 700),
    ]);

    expect(balances(result)).toEqual([1500, 2000, 3700]);
  });

  it('should leave the balances as they are when nothing is saved', () => {
    expect(balances(withSavings(days, []))).toEqual([1000, 2000, 3000]);
    expect(saved(withSavings(days, []))).toEqual([0, 0, 0]);
  });
});
