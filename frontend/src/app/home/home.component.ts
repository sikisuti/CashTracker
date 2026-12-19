import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { FORMATS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Connector, buildConnector } from './connector.util';
import { CorrectionDragService } from './correction-drag.service';
import { DailyBalance } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayDetailsPanelComponent } from './day-details-panel.component';
import { DayEntry, MonthEntry, MonthRange } from './month.model';
import {
  buildMonths,
  isMonthKey,
  monthKey,
  monthRangeBounds,
  monthsInRange,
  toDateKey,
} from './month.util';

/** Where the list opens before anyone touches the pickers, counted from the current month. */
const MONTHS_BACK = 2;
const MONTHS_FORWARD = 1;

/**
 * The widest span the pickers will accept. Nothing in the data forbids more; the page does --
 * every month in the range is a rendered row whether or not it is expanded, so a range measured
 * in centuries would build tens of thousands of them before the browser drew anything.
 */
const MAX_MONTHS = 120;

@Component({
  selector: 'app-home',
  imports: [CurrencyPipe, DatePipe, DayDetailsPanelComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css',
})
export class HomeComponent {
  protected readonly formats = FORMATS;

  private readonly dailyBalanceService = inject(DailyBalanceService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly correctionDrag = inject(CorrectionDragService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly today = new Date();
  private readonly todayKey = toDateKey(this.today);

  /** What the pickers hold on a first visit, and only then: the range is not stored anywhere. */
  private readonly defaultRange: MonthRange = {
    start: monthKey(this.today, -MONTHS_BACK),
    end: monthKey(this.today, MONTHS_FORWARD),
  };

  /** The range the list is actually showing. Only Alkalmaz moves it. */
  private readonly appliedRange = signal<MonthRange>(this.defaultRange);

  /**
   * What stands in the pickers, which is not yet what the list shows -- that is the whole point of
   * the button between them. Two signals rather than one range, since the two inputs write
   * separately and a half-edited pair is a state the form has to be able to hold.
   */
  protected readonly draftStart = signal(this.defaultRange.start);
  protected readonly draftEnd = signal(this.defaultRange.end);

  /** Why the drafted range cannot be applied, or null when it can. Shown, and disables Alkalmaz. */
  protected readonly rangeError = computed<string | null>(() => {
    const range = { start: this.draftStart(), end: this.draftEnd() };
    if (!isMonthKey(range.start) || !isMonthKey(range.end)) {
      return 'Adj meg kezdő és záró hónapot.';
    }

    const months = monthsInRange(range);
    if (months < 1) {
      return 'A záró hónap nem lehet korábbi a kezdőnél.';
    }
    if (months > MAX_MONTHS) {
      return `Egyszerre legfeljebb ${MAX_MONTHS} hónap jeleníthető meg.`;
    }

    return null;
  });

  private readonly bounds = computed(() => monthRangeBounds(this.appliedRange()));

  /** First and last day on show: the opening month's first day, the closing month's last. */
  protected readonly rangeStart = computed(() => this.bounds().from);
  protected readonly rangeEnd = computed(() => this.bounds().to);

  private readonly balances = signal<ReadonlyMap<string, DailyBalance>>(new Map());
  protected readonly loading = signal(true);
  protected readonly loadFailed = signal(false);
  protected readonly reviewFailed = signal(false);
  protected readonly moveFailed = signal(false);

  protected readonly months = computed(() => buildMonths(this.appliedRange(), this.balances()));

  /** Keys of the months currently expanded; the current month starts open. */
  private readonly expandedKeys = signal<ReadonlySet<string>>(new Set([this.todayKey.slice(0, 7)]));

  /**
   * The day shown in the detail panel, held as a key rather than as an entry: the entries are
   * rebuilt whenever a balance changes, and the panel has to follow that day's new data.
   */
  protected readonly selectedKey = signal<string | null>(null);

  protected readonly selectedDay = computed<DayEntry | null>(() => {
    const key = this.selectedKey();
    if (!key) {
      return null;
    }

    const month = this.months().find((entry) => entry.key === key.slice(0, 7));
    return month?.days.find((day) => day.key === key) ?? null;
  });

  private readonly layout = viewChild<ElementRef<HTMLElement>>('layout');
  private readonly detail = viewChild<ElementRef<HTMLElement>>('detail');

  /** The line drawn from the selected row to the panel, or null when there is none to draw. */
  protected readonly connector = signal<Connector | null>(null);

  private frame: number | null = null;
  private pending: Subscription | null = null;

  constructor() {
    // The first load and every reload after a write made off this page -- an import, a
    // projection -- in one place: the effect runs once on creation, which is what ngOnInit used
    // to do, and again whenever the revision changes. The
    // selection and the open months are signals of their own, so they survive the reload.
    effect(() => {
      this.dataRefresh.revision();
      // Read here too, though load() reads it as well: which months are on show decides which
      // balances to ask for, so applying a new range reloads the list exactly as an import does.
      this.appliedRange();
      this.load();
    });

    afterRenderEffect(() => {
      // Everything that can move either end of the line: the selection, the rows themselves and
      // which months are open.
      this.selectedKey();
      this.months();
      this.expandedKeys();
      this.measureConnector();
    });

    afterNextRender(() => this.watchViewport());
    this.watchGesture();
    this.destroyRef.onDestroy(() => this.pending?.unsubscribe());
  }

  /** Reads the range, saying so on screen: the first load, a new range, the retry button. */
  protected load(): void {
    this.fetch(false);
  }

  /**
   * Reads the range again without announcing it -- what every write made from this page leaves
   * behind. A correction written, edited, moved or deleted, and a day ticked reviewed, each have
   * the server work out the balance of every day nobody has checked again, so the figures on
   * screen go stale well beyond the row the write was made on.
   *
   * <p>Quiet because the rows stay where they are while it runs: they are a moment behind rather
   * than missing, and swapping them for a loading line would move the list under the pointer that
   * has just clicked in it.
   */
  protected reload(): void {
    this.fetch(true);
  }

  private fetch(quiet: boolean): void {
    // A write and the read that follows it can be quick enough to overlap the one before, and the
    // answer that lands last would be the one shown.
    this.pending?.unsubscribe();
    this.loading.set(!quiet);
    this.loadFailed.set(false);

    this.pending = this.dailyBalanceService
      .getInRange(toDateKey(this.rangeStart()), toDateKey(this.rangeEnd()))
      .subscribe({
        next: (balances) => {
          this.balances.set(new Map(balances.map((balance) => [balance.date, balance])));
          this.loading.set(false);
        },
        error: () => {
          this.loadFailed.set(true);
          this.loading.set(false);
        },
      });
  }

  /**
   * Puts the drafted range on the list, which reloads it. Nothing happens for a range that cannot
   * be applied, or for one already on show -- re-pressing the button should not re-fetch a year of
   * balances. The submit is the form's, so Enter in either picker applies as the button does.
   */
  protected apply(event: Event): void {
    event.preventDefault();

    const range = { start: this.draftStart(), end: this.draftEnd() };
    const current = this.appliedRange();
    if (this.rangeError() || (range.start === current.start && range.end === current.end)) {
      return;
    }

    this.appliedRange.set(range);
  }

  protected setDraftStart(event: Event): void {
    this.draftStart.set((event.target as HTMLInputElement).value);
  }

  protected setDraftEnd(event: Event): void {
    this.draftEnd.set((event.target as HTMLInputElement).value);
  }

  protected isExpanded(month: MonthEntry): boolean {
    return this.expandedKeys().has(month.key);
  }

  protected toggle(month: MonthEntry): void {
    this.expandedKeys.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(month.key)) {
        next.add(month.key);
      }
      return next;
    });
  }

  protected isCurrentMonth(month: MonthEntry): boolean {
    return month.key === this.todayKey.slice(0, 7);
  }

  protected isToday(key: string): boolean {
    return key === this.todayKey;
  }

  /**
   * Only a settled balance can be confirmed: a predicted day is model output with nothing to
   * review yet, and a day the database holds no row for has nothing at all.
   */
  protected isReviewable(day: DayEntry): boolean {
    return !!day.balance && !day.balance.predicted;
  }

  /**
   * Applies the new reviewed flag straight away so the checkbox never lags behind the pointer,
   * then rolls the row back to what it was if the write does not land. A tick that lands reads
   * the list again: it decides whether the week ending on this day is sampled as history, which
   * moves what every projected day after it is expected to cost.
   */
  protected setReviewed(day: DayEntry, event: Event): void {
    const previous = day.balance;
    if (!previous) {
      return;
    }

    const reviewed = (event.target as HTMLInputElement).checked;
    this.reviewFailed.set(false);
    this.store({ ...previous, reviewed });

    this.dailyBalanceService.setReviewed(day.key, reviewed).subscribe({
      next: (stored) => {
        this.store(stored);
        // A tick decides whether the week ending on this day is sampled as history, so the server
        // has just worked the projected days out again, and the rest of the list is now behind.
        this.reload();
      },
      error: () => {
        this.store(previous);
        this.reviewFailed.set(true);
      },
    });
  }

  protected select(day: DayEntry): void {
    this.selectedKey.set(day.key);
  }

  /** The day the pointer is over while a correction is being dragged across the list. */
  private readonly hoveredKey = signal<string | null>(null);

  /** The correction travelling under the pointer, for the label that follows it. */
  protected readonly dragged = this.correctionDrag.dragged;

  private readonly ghost = viewChild<ElementRef<HTMLElement>>('ghost');

  /**
   * Whether the correction being dragged can be dropped on this day: it needs a balance row to be
   * counted against, one not yet settled, and it must not be the day the correction already sits
   * on. False whenever nothing is being dragged, which is what keeps the whole list inert until
   * something is.
   */
  protected isDropTarget(day: DayEntry): boolean {
    const dragged = this.correctionDrag.dragged();

    return !!dragged && !!day.balance && !day.balance.reviewed && day.key !== dragged.fromKey;
  }

  /** Whether this is the day the drop would land on, so the row can show itself as such. */
  protected isDropHovered(day: DayEntry): boolean {
    return this.isDropTarget(day) && this.hoveredKey() === day.key;
  }

  /** Pointer over a row: only the days that will take the correction light up. */
  protected enterDropTarget(day: DayEntry): void {
    if (this.isDropTarget(day)) {
      this.hoveredKey.set(day.key);
    }
  }

  /** Unlike its drag-event predecessor, this does not fire crossing between the row's own cells. */
  protected leaveDropTarget(day: DayEntry): void {
    if (this.hoveredKey() === day.key) {
      this.hoveredKey.set(null);
    }
  }

  /**
   * Files the dragged correction under the day the pointer was released over. The panel it came
   * from is told once the move is stored, so a row only leaves its day when it has joined another.
   * A release over any other row, or anywhere off the list, only ends the gesture.
   */
  protected dropOn(day: DayEntry): void {
    this.hoveredKey.set(null);

    const dragged = this.correctionDrag.dragged();
    if (!dragged || !this.isDropTarget(day)) {
      return;
    }

    this.correctionDrag.end();
    this.moveFailed.set(false);

    this.dailyBalanceService.moveCorrection(dragged.fromKey, dragged.id, day.key).subscribe({
      next: () => {
        this.correctionDrag.moved(dragged);
        // The correction now counts against another day, so both days' balances and every day
        // after them have been worked out again.
        this.reload();
      },
      // Nothing was written, so the correction stays listed under the day it was dragged from.
      error: () => this.moveFailed.set(true),
    });
  }

  /**
   * Everything the gesture needs that no single row can give: the label that follows the pointer,
   * a release anywhere off the list, and Escape to think better of it. The listeners are added
   * here rather than bound in the template, and only while a correction is actually in hand --
   * bound in the template they would run change detection over the whole month list on every
   * pointer move, and be listening for one the whole time the page is open.
   */
  private watchGesture(): void {
    effect((onCleanup) => {
      if (!this.correctionDrag.dragged()) {
        return;
      }

      const follow = (event: PointerEvent) => this.moveGhost(event);
      const give = () => this.correctionDrag.end();
      const abandon = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          this.correctionDrag.end();
        }
      };

      // Bubble phase, so a release over a day row reaches that row's own handler first.
      window.addEventListener('pointermove', follow);
      window.addEventListener('pointerup', give);
      window.addEventListener('pointercancel', give);
      window.addEventListener('keydown', abandon);

      onCleanup(() => {
        window.removeEventListener('pointermove', follow);
        window.removeEventListener('pointerup', give);
        window.removeEventListener('pointercancel', give);
        window.removeEventListener('keydown', abandon);
        this.hoveredKey.set(null);
      });
    });
  }

  /**
   * Carries the label with the pointer. Written straight to the element rather than through a
   * signal: this runs on every pointer move, and the position is the one thing on the page that
   * change detection has no reason to hear about. It is also what first places the label, which
   * is why the label is hidden until then rather than flashing at the corner of the screen.
   */
  private moveGhost(event: PointerEvent): void {
    const ghost = this.ghost()?.nativeElement;
    if (!ghost) {
      return;
    }

    ghost.style.transform = `translate(${event.clientX + 14}px, ${event.clientY + 14}px)`;
    ghost.style.visibility = 'visible';
  }

  private store(balance: DailyBalance): void {
    this.balances.update((balances) => new Map(balances).set(balance.date, balance));
  }

  /**
   * The panel is pinned while the list scrolls under it, so the line has to be re-measured on
   * every scroll, resize and change of the panel's own height.
   */
  private watchViewport(): void {
    const schedule = () => this.scheduleMeasure();

    // Capture phase: the list scrolls inside the shell's <main>, and scroll events from an inner
    // element never reach the window by bubbling.
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule, { passive: true });

    // ResizeObserver is missing under jsdom, where there is no geometry to react to anyway.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    const layout = this.layout()?.nativeElement;
    const detail = this.detail()?.nativeElement;
    if (layout) {
      observer?.observe(layout);
    }
    if (detail) {
      observer?.observe(detail);
    }

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      if (this.frame !== null) {
        cancelAnimationFrame(this.frame);
      }
    });
  }

  private scheduleMeasure(): void {
    if (this.frame !== null) {
      return;
    }

    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.measureConnector();
    });
  }

  private measureConnector(): void {
    const layout = this.layout()?.nativeElement;
    const key = this.selectedKey();
    const row = key ? layout?.querySelector(`[data-day="${key}"]`) : null;
    const panel = layout?.querySelector('.day-panel');

    if (!layout || !row || !panel) {
      this.connector.set(null);
      return;
    }

    this.connector.set(
      buildConnector(
        row.getBoundingClientRect(),
        panel.getBoundingClientRect(),
        layout.getBoundingClientRect(),
        window.innerHeight,
      ),
    );
  }
}
