import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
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
import { PredictionResult, PredictionService } from '../predictions/prediction.service';
import { DataRefreshService } from '../shell/data-refresh.service';
import { ToastService } from '../shell/toast.service';
import { Connector, buildConnector } from './connector.util';
import { CorrectionDragService } from './correction-drag.service';
import { DailyBalance } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayDetailsPanelComponent } from './day-details-panel.component';
import { DayEntry, MonthEntry } from './month.model';
import { buildMonthWindow, monthWindowBounds, toDateKey } from './month.util';

/** How far the month list reaches on either side of the current month. */
const MONTHS_BACK = 12;
const MONTHS_FORWARD = 12;

@Component({
  selector: 'app-home',
  imports: [CurrencyPipe, DatePipe, DayDetailsPanelComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css',
})
export class HomeComponent {
  protected readonly formats = FORMATS;

  private readonly dailyBalanceService = inject(DailyBalanceService);
  private readonly predictionService = inject(PredictionService);
  private readonly toasts = inject(ToastService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly correctionDrag = inject(CorrectionDragService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly today = new Date();
  private readonly todayKey = toDateKey(this.today);
  private readonly bounds = monthWindowBounds(this.today, MONTHS_BACK, MONTHS_FORWARD);

  protected readonly rangeStart = this.bounds.from;
  protected readonly rangeEnd = this.bounds.to;

  private readonly balances = signal<ReadonlyMap<string, DailyBalance>>(new Map());
  protected readonly loading = signal(true);
  protected readonly loadFailed = signal(false);
  protected readonly reviewFailed = signal(false);
  protected readonly moveFailed = signal(false);
  protected readonly predicting = signal(false);

  protected readonly months = computed(() =>
    buildMonthWindow(this.today, MONTHS_BACK, MONTHS_FORWARD, this.balances()),
  );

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

  /** The real file input, kept out of sight so the header button can stand in for it. */
  private readonly predictionsInput = viewChild<ElementRef<HTMLInputElement>>('predictionsInput');

  /** The line drawn from the selected row to the panel, or null when there is none to draw. */
  protected readonly connector = signal<Connector | null>(null);

  private frame: number | null = null;

  /** The projection request in flight, dropped if the page is left while one is running. */
  private prediction: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.prediction?.unsubscribe());

    // The first load and every reload after an import, in one place: the effect runs once on
    // creation, which is what ngOnInit used to do, and again whenever the revision changes. The
    // selection and the open months are signals of their own, so they survive the reload.
    effect(() => {
      this.dataRefresh.revision();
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
  }

  protected load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);

    this.dailyBalanceService
      .getInRange(toDateKey(this.rangeStart), toDateKey(this.rangeEnd))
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

  /** Opens the picker the button stands in for; nothing runs until a file comes back from it. */
  protected choosePredictionsFile(): void {
    this.predictionsInput()?.nativeElement.click();
  }

  /**
   * Projects the days ahead from the chosen predictions file, then reads the balances again -- the
   * run rewrites a year of them, so nothing short of a reload would show what it did.
   *
   * <p>The reload is this view's own rather than a `DataRefreshService` refresh: the button is on
   * this page and everything it changes is in the list below it, so there is no other screen to
   * tell. The outcome goes to a toast, which is where the app already reports what a job did --
   * including the reason a file was rejected, which the server writes to say which line is at
   * fault.
   */
  protected predict(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    // Cleared before anything else: the input holding the same file would make picking it a second
    // time no change at all, and a rejected file is exactly what one wants to retry after editing.
    input.value = '';

    if (!file || this.predicting()) {
      return;
    }

    this.predicting.set(true);
    this.prediction = this.predictionService.predict(file).subscribe({
      next: (result) => {
        this.predicting.set(false);
        this.toasts.success(outcome(result));

        // Only when something was written. A run that projected nothing changed nothing, and
        // re-reading the same figures would drop the panel's day for no reason.
        if (result.days > 0) {
          this.load();
        }
      },
      error: (failure: unknown) => {
        this.predicting.set(false);
        this.toasts.error(reason(failure));
      },
    });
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
   * then rolls the row back to what it was if the write does not land.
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
      next: (stored) => this.store(stored),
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
      next: () => this.correctionDrag.moved(dragged),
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

/**
 * What the projection did, in a sentence. The correction count only appears when the file placed
 * any: a file whose lines all ran out before today projects days and no corrections, and saying
 * "0 korrekció" every time would be noise.
 */
function outcome({ days, corrections }: PredictionResult): string {
  if (days === 0) {
    return 'Nincs előrejelezhető nap: minden nap ellenőrzött vagy már elmúlt.';
  }

  return corrections > 0
    ? `${days} nap egyenlege előrejelezve, ${corrections} korrekcióval.`
    : `${days} nap egyenlege előrejelezve.`;
}

/**
 * What went wrong, as the server put it: a rejected predictions file says which line is at fault
 * and why, and is written to be read. Anything else -- an unreachable server, a body of another
 * shape -- falls back to a message of our own.
 */
function reason(failure: unknown): string {
  const message = failure instanceof HttpErrorResponse ? failure.error?.message : null;

  return typeof message === 'string' && message ? message : 'Az előrejelzés nem sikerült.';
}
