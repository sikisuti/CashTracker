import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { CategoryService } from '../categories/category.service';
import { FORMATS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { TransactionService } from '../transactions/transaction.service';
import { sortByCategory } from './category-sort.util';
import { CorrectionDragService } from './correction-drag.service';
import { DayCorrection, DayDetails, DayTransaction } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';
import { NewCorrectionDialogComponent } from './new-correction-dialog.component';

/** The edits a single correction row offers, named so a failed one can be reported as itself. */
type RowEdit = 'pair' | 'unpair' | 'delete';

/** How far the pointer has to travel off a grip before the press counts as a drag, in pixels. */
const MOVE_THRESHOLD = 4;

/**
 * A day's stored rows, shown beside the month list rather than over it. The same instance serves
 * every selection, so the load is driven by an effect rather than by `ngOnInit`. It deliberately
 * reacts to the day's key and not to the entry object: that object is rebuilt whenever any
 * balance changes, and a review tick elsewhere in the list must not re-request the open day. The
 * two things that do make it load again for an unchanged day are the retry button and a
 * {@link DataRefreshService} refresh, each a signal the effect reads for that purpose.
 */
@Component({
  selector: 'app-day-details-panel',
  imports: [CurrencyPipe, DatePipe, NewCorrectionDialogComponent],
  providers: [CurrencyPipe],
  templateUrl: './day-details-panel.component.html',
  styleUrl: './day-details-panel.component.css',
})
export class DayDetailsPanelComponent {
  readonly day = input.required<DayEntry>();
  readonly closed = output<void>();

  protected readonly formats = FORMATS;

  private readonly dailyBalanceService = inject(DailyBalanceService);
  private readonly transactionService = inject(TransactionService);
  private readonly categoryService = inject(CategoryService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly correctionDrag = inject(CorrectionDragService);
  /** Formats amounts outside the template, so a label built in code reads like the ones in it. */
  private readonly currency = inject(CurrencyPipe);

  protected readonly details = signal<DayDetails | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadFailed = signal(false);

  /** Both lists run in category order, each row naming its own in the first column. */
  protected readonly sortedTransactions = computed(() =>
    sortByCategory(this.details()?.transactions ?? [], (transaction) => transaction.category),
  );
  protected readonly sortedCorrections = computed(() =>
    sortByCategory(this.details()?.corrections ?? [], (correction) => correction.category),
  );

  /**
   * Whether the day's pairings are still open to editing. A reviewed day is settled: it offers
   * neither the dropdown nor the button that undoes it.
   */
  protected readonly dayOpen = computed(() => {
    const details = this.details();
    return !!details && !details.balance.reviewed;
  });

  /**
   * The transactions a correction can be paired with. Offered only while it claims none: once it
   * does, the listbox gives way to the static list of what was chosen, and the way back is the
   * unlink button. Empty on a settled day, and on a day with no transactions at all -- a predicted
   * one, typically -- in which case no listbox is drawn either.
   */
  protected offerableTo(correction: DayCorrection): DayTransaction[] {
    if (!this.dayOpen() || correction.pairedTransactionIds.length) {
      return [];
    }

    return this.details()?.transactions ?? [];
  }

  /** The correction whose own edit is in flight, so its controls can be held disabled. */
  protected readonly editing = signal<number | null>(null);
  /** Which edit to a correction failed last, so the message can say which. */
  protected readonly rowError = signal<RowEdit | null>(null);

  /** The day's transactions by id, for naming the one a paired correction points at. */
  private readonly transactionsById = computed(
    () => new Map(this.details()?.transactions.map((row) => [row.id, row]) ?? []),
  );

  /** The transactions some correction already re-categorises, read off the corrections. */
  private readonly recategorisedIds = computed(
    () =>
      new Set(
        this.details()?.corrections.flatMap((correction) => correction.pairedTransactionIds) ?? [],
      ),
  );

  private readonly key = computed(() => this.day().key);
  private readonly hasBalance = computed(() => !!this.day().balance);
  /** Bumped by the retry button, so the effect runs again for an unchanged day. */
  private readonly retries = signal(0);

  private pending: Subscription | null = null;
  private rowRequest: Subscription | null = null;
  private categoryRequest: Subscription | null = null;
  private filingRequest: Subscription | null = null;

  constructor() {
    this.loadCategories();

    effect(() => {
      this.retries();
      // An import can add transactions to the very day on screen, so the panel follows a refresh
      // as it follows the retry button: another reason to run for a day whose key has not changed.
      this.dataRefresh.revision();
      this.load(this.key(), this.hasBalance());
    });

    // A dragged correction is moved by the month list, which is where it is dropped, so this is
    // how the row hears that it now belongs to another day and leaves the list it was drawn in.
    effect(() => {
      const moved = this.correctionDrag.movedAway();
      if (moved && moved.fromKey === this.key()) {
        this.drop(moved.id);
      }
    });

    inject(DestroyRef).onDestroy(() => {
      this.pending?.unsubscribe();
      this.rowRequest?.unsubscribe();
      this.categoryRequest?.unsubscribe();
      this.filingRequest?.unsubscribe();
      this.stopWaiting();
    });
  }

  protected retry(): void {
    this.retries.update((count) => count + 1);
  }

  /** Whether the form for a new correction is open over the panel. */
  protected readonly adding = signal(false);

  protected add(): void {
    this.adding.set(true);
  }

  protected cancelAdd(): void {
    this.adding.set(false);
  }

  /**
   * Lists a correction just written, without reloading the day: the rest of it is unchanged, and
   * the stored row is what came back. It goes last, which is where the day would list it -- the
   * corrections arrive oldest first and this one is the newest -- and the sort then takes it to
   * its place among the rows of its category.
   */
  protected correctionAdded(stored: DayCorrection): void {
    this.adding.set(false);
    this.details.update((details) =>
      details ? { ...details, corrections: [...details.corrections, stored] } : details,
    );
  }

  protected close(): void {
    this.closed.emit();
  }

  /**
   * The transactions a correction re-categorises, in the order the day lists them, with any that
   * the day does not hold last. Those cannot be named, but they are still shown and still
   * droppable -- a pointer at a transaction that is not there is exactly the one worth clearing.
   */
  protected pairedIds(correction: DayCorrection): number[] {
    const paired = new Set(correction.pairedTransactionIds);
    const byId = this.transactionsById();

    return [
      ...(this.details()?.transactions ?? [])
        .filter((row) => paired.has(row.id))
        .map((row) => row.id),
      ...correction.pairedTransactionIds.filter((id) => !byId.has(id)),
    ];
  }

  protected pairedTransaction(id: number): DayTransaction | undefined {
    return this.transactionsById().get(id);
  }

  /**
   * How tall the listbox stands. Short days show every row at once; longer ones stop at five and
   * scroll, so one busy day cannot push the corrections below it off the panel.
   */
  protected listboxRows(offerable: DayTransaction[]): number {
    return Math.min(offerable.length, 5);
  }

  /** What a pairing is called on screen: the transaction's own line, or the bare flag word. */
  protected pairingLabel(id: number): string {
    const transaction = this.pairedTransaction(id);
    return transaction ? this.transactionLabel(transaction) : 'párosított';
  }

  /**
   * Whether a correction already accounts for this transaction, in which case the row is faded:
   * the money is still there, but it has been spoken for further down the panel.
   */
  protected isRecategorised(transaction: DayTransaction): boolean {
    return this.recategorisedIds().has(transaction.id);
  }

  /**
   * How a transaction is named in one line, e.g. "Bolt · -3 200 Ft". Shared by the pairing
   * dropdown and the paired row it produces, so the two cannot describe the same row differently.
   */
  protected transactionLabel(transaction: DayTransaction): string {
    const amount = this.currency.transform(
      transaction.amount,
      FORMATS.currency,
      'symbol',
      FORMATS.currencyDigits,
    );

    return `${transaction.owner || transaction.type} · ${amount}`;
  }

  /**
   * Every category the pickers offer, in name order. Read once for the panel rather than once per
   * day: the panel outlives the selection, and the categories do not change while it is open.
   * Empty until they arrive, which is what holds the pickers back -- a dropdown that does not yet
   * hold the category a row is filed under would show it as filed under nothing.
   */
  protected readonly categories = signal<string[]>([]);
  protected readonly categoriesFailed = signal(false);

  /** The transaction whose filing is in flight, so its picker can be held while it is written. */
  protected readonly filing = signal<number | null>(null);
  /** The transaction whose filing failed last, so the message can name the row it was meant for. */
  protected readonly filingFailed = signal<number | null>(null);

  protected loadCategories(): void {
    this.categoriesFailed.set(false);

    this.categoryRequest = this.categoryService.getAll().subscribe({
      next: (categories) => this.categories.set(categories.map((category) => category.name)),
      error: () => this.categoriesFailed.set(true),
    });
  }

  /**
   * What a transaction's picker offers: every category, plus the one the row is already filed
   * under if that is not among them. A category the table no longer holds is still what this row
   * says, and a picker that quietly showed something else would misreport the stored day.
   */
  protected optionsFor(transaction: DayTransaction): string[] {
    const categories = this.categories();
    const filed = transaction.category;

    return !filed || categories.includes(filed) ? categories : [filed, ...categories];
  }

  /**
   * Files a transaction under the category picked for it. Written as soon as it is chosen -- one
   * field, one answer, with nothing else on the row to save alongside it.
   *
   * <p>Nothing else in the day is reloaded: a category moves no money, so neither the balance nor
   * the spending no correction accounts for can have changed. The row does move, to its place
   * among the rows of its new category, since the list is in that order.
   */
  protected file(transaction: DayTransaction, picker: HTMLSelectElement): void {
    const chosen = picker.value || null;
    if (chosen === (transaction.category ?? null)) {
      return;
    }

    this.filing.set(transaction.id);
    this.filingFailed.set(null);
    this.filingRequest?.unsubscribe();

    this.filingRequest = this.transactionService.setCategory(transaction.id, chosen).subscribe({
      next: (stored) => {
        this.filing.set(null);
        this.replaceTransaction(stored);
      },
      // Nothing was written, and the row still says what it did -- but the picker does not, since
      // what it shows was changed by the browser rather than by the list it is drawn from.
      error: () => {
        this.filing.set(null);
        this.filingFailed.set(transaction.id);
        picker.value = transaction.category ?? '';
      },
    });
  }

  /**
   * Pairs a correction with everything picked in its listbox, in one go. The listbox is only a
   * proposal until this runs -- selecting rows stores nothing, which is what lets several be
   * chosen before anything is written.
   */
  protected pair(correction: DayCorrection, listbox: HTMLSelectElement): void {
    const transactionIds = [...listbox.selectedOptions].map((option) => Number(option.value));

    if (!transactionIds.length) {
      return;
    }

    this.edit(
      this.dailyBalanceService.setPairedTransactions(this.key(), correction.id, transactionIds),
      correction.id,
      'pair',
      (stored) => this.replace(stored),
    );
  }

  /** Releases every transaction a correction claims, leaving the correction itself in the day. */
  protected unpair(correction: DayCorrection): void {
    this.edit(
      this.dailyBalanceService.clearPairedTransactions(this.key(), correction.id),
      correction.id,
      'unpair',
      (stored) => this.replace(stored),
    );
  }

  /**
   * Removes a correction from the day, with every transaction it claims. Those transactions stay:
   * only the correction goes, so the ones it had spoken for are plain rows again.
   */
  protected remove(correction: DayCorrection): void {
    this.edit(
      this.dailyBalanceService.deleteCorrection(this.key(), correction.id),
      correction.id,
      'delete',
      () => this.drop(correction.id),
    );
  }

  /**
   * Whether a correction can be dragged onto another day. Only one that claims no transaction can:
   * a pairing points at this day's transactions, and those stay where they are. A settled day
   * gives nothing up either, as it takes no other edit.
   */
  protected canMove(correction: DayCorrection): boolean {
    return this.dayOpen() && !correction.pairedTransactionIds.length;
  }

  /** Stops watching for the movement that would turn a press on the grip into a drag. */
  private waiting: (() => void) | null = null;

  /**
   * Presses on a correction's grip. The drag does not begin here but on the first real movement:
   * a press that never moves is a click, and shading half the month list under one would be a
   * flicker and nothing else.
   *
   * <p>All this says is which row is travelling. From there the gesture belongs to the month
   * list, which owns the days a row can land on: it follows the pointer and stores the move.
   */
  protected beginMove(correction: DayCorrection, event: PointerEvent): void {
    // The left button only, and never a press something else has already claimed.
    if (event.button !== 0 || event.defaultPrevented) {
      return;
    }

    // Stops the press selecting the text it is dragged across.
    event.preventDefault();
    // Touch holds the pointer to the element the press began on; released, so that the day rows
    // the finger passes over get pointer events of their own.
    const grip = event.target as Element;
    if (grip.hasPointerCapture?.(event.pointerId)) {
      grip.releasePointerCapture(event.pointerId);
    }

    const from = { x: event.clientX, y: event.clientY };

    const move = (moved: PointerEvent) => {
      if (Math.abs(moved.clientX - from.x) + Math.abs(moved.clientY - from.y) < MOVE_THRESHOLD) {
        return;
      }

      this.stopWaiting();
      this.correctionDrag.start({
        id: correction.id,
        fromKey: this.key(),
        comment: correction.comment,
      });
    };

    const give = () => this.stopWaiting();

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', give);
    window.addEventListener('pointercancel', give);

    this.waiting = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', give);
      window.removeEventListener('pointercancel', give);
    };
  }

  private stopWaiting(): void {
    this.waiting?.();
    this.waiting = null;
  }

  /**
   * Runs one edit to a single correction. The day is not reloaded either way: the rest of it is
   * unchanged, and what became of that one row is already known -- either from the stored row that
   * came back, or, for a delete, from the row no longer being there.
   */
  private edit<T>(
    request: Observable<T>,
    correctionId: number,
    kind: RowEdit,
    apply: (answer: T) => void,
  ): void {
    this.editing.set(correctionId);
    this.rowError.set(null);

    this.rowRequest = request.subscribe({
      next: (answer) => {
        this.editing.set(null);
        apply(answer);
      },
      // Nothing was written, so the row is left as it was and the edit can be tried again.
      error: () => {
        this.editing.set(null);
        this.rowError.set(kind);
      },
    });
  }

  /** Puts the stored correction back in the list, in the place the one it replaces held. */
  private replace(stored: DayCorrection): void {
    this.details.update((details) =>
      details
        ? {
            ...details,
            corrections: details.corrections.map((row) => (row.id === stored.id ? stored : row)),
          }
        : details,
    );
  }

  /** Puts the stored transaction back in the list, in the place the one it replaces held. */
  private replaceTransaction(stored: DayTransaction): void {
    this.details.update((details) =>
      details
        ? {
            ...details,
            transactions: details.transactions.map((row) => (row.id === stored.id ? stored : row)),
          }
        : details,
    );
  }

  private drop(correctionId: number): void {
    this.details.update((details) =>
      details
        ? {
            ...details,
            corrections: details.corrections.filter((row) => row.id !== correctionId),
          }
        : details,
    );
  }

  private load(key: string, hasBalance: boolean): void {
    // A quick run of clicks down the list would otherwise let an earlier day's answer land last.
    this.pending?.unsubscribe();
    // Likewise a row edit still in flight, whose answer would land in the newly opened day.
    this.rowRequest?.unsubscribe();
    this.filingRequest?.unsubscribe();
    this.editing.set(null);
    this.rowError.set(null);
    this.filing.set(null);
    this.filingFailed.set(null);
    this.details.set(null);
    this.loadFailed.set(false);
    // The form is for the day that was open, so it goes with it rather than following the panel.
    this.adding.set(false);
    // A press waiting to become a drag was made on the day being left, not on this one.
    this.stopWaiting();

    if (!hasBalance) {
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.pending = this.dailyBalanceService.getDetails(key).subscribe({
      next: (details) => {
        this.details.set(details);
        this.loading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }
}
