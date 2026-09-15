import { CurrencyPipe, DatePipe, formatDate } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { forkJoin } from 'rxjs';
import { DailyBalanceService } from '../home/daily-balance.service';
import { toDateKey } from '../home/month.util';
import { FORMATS, LOCALE } from '../locale';
import { SavingService } from '../savings/saving.service';
import { DataRefreshService } from '../shell/data-refresh.service';
import {
  BalanceChart,
  ChartPoint,
  DateRange,
  DayFigure,
  Size,
  buildChart,
  nearestPoint,
  withSavings,
} from './balance-chart.util';

/** How far either side of today the curve reaches. */
const YEARS = 1;

/**
 * What the drawing box is taken to be until it has been measured. The measurement lands in the
 * render right after the first, so this is what the first paint uses; it is also the whole of it
 * under jsdom, where an element has no geometry to measure at all.
 */
const FALLBACK_SIZE: Size = { width: 960, height: 360 };

@Component({
  selector: 'app-balance-chart',
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './balance-chart.component.html',
  styleUrl: './balance-chart.component.css',
})
export class BalanceChartComponent {
  protected readonly formats = FORMATS;

  private readonly dailyBalanceService = inject(DailyBalanceService);
  private readonly savingService = inject(SavingService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly today = new Date();

  /**
   * A year back to a year ahead of today, and fixed: the view is one question -- where the balance
   * has been and where it is going -- and a range picker would only ask it differently. The month
   * list is where a chosen span is read.
   */
  protected readonly range: DateRange = {
    from: new Date(this.today.getFullYear() - YEARS, this.today.getMonth(), this.today.getDate()),
    to: new Date(this.today.getFullYear() + YEARS, this.today.getMonth(), this.today.getDate()),
  };

  /** The stored days, each already carrying its savings and their sum -- see `withSavings`. */
  private readonly figures = signal<readonly DayFigure[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadFailed = signal(false);

  private readonly plotBox = viewChild<ElementRef<HTMLElement>>('plotBox');
  private readonly size = signal<Size>(FALLBACK_SIZE);

  protected readonly chart = computed(() =>
    buildChart(this.figures(), this.range, this.today, this.size()),
  );

  /** Whichever of the kinds the range actually holds -- a legend names no absent one. */
  protected readonly hasSettled = computed(
    () => this.chart()?.lines.some((line) => !line.predicted) ?? false,
  );
  protected readonly hasPredicted = computed(
    () => this.chart()?.lines.some((line) => line.predicted) ?? false,
  );
  protected readonly hasSavings = computed(() => (this.chart()?.savingsLines.length ?? 0) > 0);

  /**
   * The day the crosshair is reading, held by key rather than as a point: the points are rebuilt
   * on every resize, and the reading should follow the same day across one.
   */
  private readonly hoveredKey = signal<string | null>(null);

  protected readonly hovered = computed<ChartPoint | null>(() => {
    const key = this.hoveredKey();

    return (key && this.chart()?.points.find((point) => point.key === key)) || null;
  });

  /**
   * Where the readout sits: it follows the crosshair across the plot but is held clear of either
   * end, so it never hangs off the chart. It keeps to the top of the plot rather than riding the
   * point, which would have it jumping up and down the curve and covering the very line it is
   * reading.
   */
  protected readonly readoutX = computed(() => {
    const chart = this.chart();
    const point = this.hovered();
    if (!chart || !point) {
      return 0;
    }

    const margin = READOUT_WIDTH / 2;

    return Math.min(
      Math.max(point.x, chart.plot.left + margin),
      chart.plot.left + chart.plot.width - margin,
    );
  });

  /**
   * Whether the readout drops to the foot of the plot: it sits at the top while the curve is low
   * there, and moves out of the way when the curve is what the top holds.
   */
  protected readonly readoutAtBottom = computed(() => {
    const chart = this.chart();
    const point = this.hovered();

    return !!chart && !!point && point.y < chart.plot.top + chart.plot.height / 2;
  });

  /**
   * The edge of the plot the readout is hung from: its top while it sits at the top, its foot when
   * it has dropped. Which of its own edges is pinned there is the stylesheet's to say -- a dropped
   * readout is lifted by its own height, so however many lines it is carrying (the savings, the
   * projected tag) it ends on the plot's floor rather than over the month labels beneath it.
   */
  protected readonly readoutTop = computed(() => {
    const chart = this.chart();
    if (!chart) {
      return 0;
    }

    return this.readoutAtBottom() ? chart.plot.top + chart.plot.height : chart.plot.top;
  });

  /**
   * What the chart is, for a reader who is not looking at it. The second line is named only when
   * it is drawn: with no savings stored there is nothing to go looking for.
   */
  protected readonly summary = computed(
    () =>
      `Napi egyenlegek görbéje ${formatDate(this.range.from, FORMATS.date, LOCALE)} és ` +
      `${formatDate(this.range.to, FORMATS.date, LOCALE)} között, a megtakarításokkal együtt.` +
      (this.hasSavings() ? ' A megtakarítások külön vonalon is szerepelnek.' : ''),
  );

  constructor() {
    // The first load and every reload after a write made off this page -- an import, a projection,
    // which rewrites a year of exactly these balances -- in the one place.
    effect(() => {
      this.dataRefresh.revision();
      this.load();
    });

    afterNextRender(() => this.watchSize());
  }

  /**
   * The balances and the savings together, in one go: a day's figure is the two added, so a curve
   * drawn from whichever arrived first would be wrong until the other did, and drawn twice for
   * every visit. Either request failing fails the load -- a curve missing its savings is not a
   * smaller answer but a different one.
   */
  protected load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);

    forkJoin({
      balances: this.dailyBalanceService.getInRange(
        toDateKey(this.range.from),
        toDateKey(this.range.to),
      ),
      savings: this.savingService.getAll(),
    }).subscribe({
      next: ({ balances, savings }) => {
        this.figures.set(withSavings(balances, savings));
        this.loading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }

  /** The day under the pointer, snapped to the nearest one: nobody aims at a two-pixel line. */
  protected readAt(event: PointerEvent): void {
    const chart = this.chart();
    const box = this.plotBox()?.nativeElement;
    if (!chart || !box) {
      return;
    }

    const point = nearestPoint(chart, event.clientX - box.getBoundingClientRect().left);
    this.hoveredKey.set(point?.key ?? null);
  }

  protected clearReading(): void {
    this.hoveredKey.set(null);
  }

  /**
   * The same reading by keyboard, so the figures are not held behind a pointer: the arrows step a
   * day at a time and Home and End go to either end of the curve. A first press with nothing read
   * yet starts at the day nearest today, which is the day one is looking for.
   */
  protected step(event: KeyboardEvent): void {
    const points = this.chart()?.points;
    if (!points?.length) {
      return;
    }

    const current = this.hoveredKey();
    const index = current ? points.findIndex((point) => point.key === current) : -1;
    const next = stepTo(event.key, index, points.length, () => this.nearestToToday(points));
    if (next === null) {
      return;
    }

    event.preventDefault();
    this.hoveredKey.set(points[next].key);
  }

  /** Which end of the axis a month label may reach towards before it would be cut off. */
  protected labelAnchor(x: number): 'start' | 'middle' | 'end' {
    const chart = this.chart();
    if (!chart) {
      return 'middle';
    }

    if (x - LABEL_REACH < 0) {
      return 'start';
    }

    return x + LABEL_REACH > chart.width ? 'end' : 'middle';
  }

  private nearestToToday(points: readonly ChartPoint[]): number {
    const key = toDateKey(this.today);
    const index = points.findIndex((point) => point.key >= key);

    return index === -1 ? points.length - 1 : index;
  }

  /**
   * The box is measured rather than given a viewBox to scale into: scaling one would stretch the
   * labels and the strokes with the plot, and the whole point of a curve this wide is that it uses
   * whatever width the window has.
   */
  private watchSize(): void {
    const box = this.plotBox()?.nativeElement;
    if (!box) {
      return;
    }

    const measure = (): void => {
      // Zero under jsdom, where there is no layout: the fallback size stands instead, so the chart
      // is still built and still testable.
      if (box.clientWidth > 0 && box.clientHeight > 0) {
        this.size.set({ width: box.clientWidth, height: box.clientHeight });
      }
    };

    measure();

    // Missing under jsdom, where there is no geometry to react to anyway.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(box);
    this.destroyRef.onDestroy(() => observer?.disconnect());
  }
}

/** Half the width the readout is kept clear of the plot's ends by, near enough for the clamp. */
const READOUT_WIDTH = 168;

/** How far a month label reaches either side of its tick, for deciding where to anchor it. */
const LABEL_REACH = 34;

/**
 * Where a key press moves the reading to, or null for a key that is none of ours. Wrapping is
 * deliberately not offered: the ends of the curve are where one stops, not where one comes round.
 */
function stepTo(key: string, index: number, count: number, fallback: () => number): number | null {
  switch (key) {
    case 'ArrowLeft':
      return index < 0 ? fallback() : Math.max(index - 1, 0);
    case 'ArrowRight':
      return index < 0 ? fallback() : Math.min(index + 1, count - 1);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
