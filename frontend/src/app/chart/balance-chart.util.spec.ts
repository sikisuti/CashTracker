import { DailyBalance } from '../home/daily-balance.model';
import { Saving } from '../savings/saving.model';
import { DayFigure, buildChart, nearestPoint, withSavings } from './balance-chart.util';

describe('buildChart', () => {
  /** Round numbers either way, so the geometry in an expectation is worked out rather than read. */
  const SIZE = { width: 1114, height: 348 };
  /** Which leaves a 1000x300 plot at (96, 18) -- the margins are constants of the module. */
  const PLOT = { left: 96, top: 18, width: 1000, height: 300 };

  const range = { from: new Date(2026, 0, 1), to: new Date(2026, 0, 11) };
  const today = new Date(2026, 0, 6);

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
    const chart = buildChart(run([0, 0, 0]), range, today, SIZE)!;

    expect(chart.points.map((point) => point.x)).toEqual([96, 196, 296]);
  });

  it('should draw one stroke through consecutive days of the same kind', () => {
    const chart = buildChart(run([100, 200, 300]), range, today, SIZE)!;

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
    )!;

    expect(chart.lines.map((line) => ({ path: line.path, predicted: line.predicted }))).toEqual([
      { path: 'M 96 318 L 196 168', predicted: false },
      // Opens on the settled run's last point, so the change of kind leaves no day-wide hole.
      { path: 'M 196 168 L 296 18', predicted: true },
    ]);
  });

  it('should round the value band out to whole steps', () => {
    const chart = buildChart(run([120_000, 480_000]), range, today, SIZE)!;

    // A spread of 360 000 over five ticks rounds the step up to 100 000, and the band out to
    // 100 000 .. 500 000 -- every gridline a figure worth printing.
    expect(chart.valueTicks.map((tick) => tick.value)).toEqual([
      100_000, 200_000, 300_000, 400_000, 500_000,
    ]);
    expect(chart.valueTicks[0].y).toBe(318);
    expect(chart.valueTicks.at(-1)!.y).toBe(18);
  });

  it('should still give a flat run a band to sit in', () => {
    const chart = buildChart(run([200_000, 200_000]), range, today, SIZE)!;

    expect(chart.valueTicks.length).toBeGreaterThan(1);
    expect(chart.points[0].y).toBeGreaterThan(PLOT.top);
    expect(chart.points[0].y).toBeLessThan(PLOT.top + PLOT.height);
  });

  it('should rule the zero line only where the band reaches it', () => {
    expect(buildChart(run([-100, 300]), range, today, SIZE)!.zeroY).toBe(243);
    expect(buildChart(run([200_000, 300_000]), range, today, SIZE)!.zeroY).toBeNull();
  });

  it('should rule today only while it falls inside the range', () => {
    expect(buildChart(run([100, 200]), range, today, SIZE)!.todayX).toBe(596);
    expect(buildChart(run([100, 200]), range, new Date(2026, 1, 20), SIZE)!.todayX).toBeNull();
  });

  it('should mark every month boundary inside the range', () => {
    const year = { from: new Date(2025, 8, 13), to: new Date(2027, 8, 13) };
    const chart = buildChart(run([100, 200]), year, new Date(2026, 8, 13), SIZE)!;

    // The first of each month from October 2025 through September 2027: a range opening on the
    // 13th has no boundary to mark in the month it starts in.
    expect(chart.monthTicks).toHaveLength(24);
    expect(chart.monthTicks[0].date).toEqual(new Date(2025, 9, 1));
    expect(chart.monthTicks.at(-1)!.date).toEqual(new Date(2027, 8, 1));
  });

  it('should thin the month labels to what fits, keeping January labelled', () => {
    const year = { from: new Date(2025, 8, 13), to: new Date(2027, 8, 13) };
    const narrow = buildChart(run([100, 200]), year, new Date(2026, 8, 13), {
      width: 500,
      height: 348,
    })!;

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
    const chart = buildChart(savedRun([300, 400, 500], [100, 100, 200]), range, today, SIZE)!;

    expect(chart.lines).toHaveLength(1);
    expect(chart.savingsLines).toHaveLength(1);
    // A band of 100 .. 500 over a 300-tall plot. The savings take the same x's as the balance
    // stroke, at the heights the savings alone reach -- always under it, being a part of it.
    expect(chart.savingsLines[0]).toBe('M 96 318 L 196 318 L 296 243');
    expect(chart.lines[0].path).toBe('M 96 168 L 196 93 L 296 18');
  });

  it('should fit both lines in the band, the savings included', () => {
    const chart = buildChart(savedRun([300, 400, 500], [100, 100, 200]), range, today, SIZE)!;

    // The band has to reach down to the savings, or the second line would be drawn off the plot.
    expect(chart.valueTicks[0].value).toBeLessThanOrEqual(100);
    expect(chart.valueTicks.at(-1)!.value).toBeGreaterThanOrEqual(500);
    expect(chart.points.every((point) => point.savedY <= PLOT.top + PLOT.height)).toBe(true);
    expect(chart.points.every((point) => point.savedY >= PLOT.top)).toBe(true);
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
    )!;

    expect(chart.savingsLines).toHaveLength(2);
  });

  /** Nothing put by is no second line, and no run of noughts dragging the axis to the floor. */
  it('should draw no savings line where nothing was put by', () => {
    const chart = buildChart(run([200_000, 300_000]), range, today, SIZE)!;

    expect(chart.savingsLines).toEqual([]);
    expect(chart.valueTicks[0].value).toBeGreaterThan(0);
  });

  it('should draw nothing where there is nothing to draw, or nowhere to draw it', () => {
    expect(buildChart([], range, today, SIZE)).toBeNull();
    expect(
      buildChart(run([100, 200]), { from: range.from, to: range.from }, today, SIZE),
    ).toBeNull();
    expect(buildChart(run([100, 200]), range, today, { width: 120, height: 348 })).toBeNull();
    expect(buildChart(run([100, 200]), range, today, { width: 1096, height: 60 })).toBeNull();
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
