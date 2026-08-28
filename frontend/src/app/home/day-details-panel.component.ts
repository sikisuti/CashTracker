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
import { FORMATS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { sortByCategory } from './category-sort.util';
import { CorrectionDragService } from './correction-drag.service';
import { DayCorrection, DayDetails, DayTransaction } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';
import { NewCorrectionDialogComponent } from './new-correction-dialog.component';

/** The edits a single correction row offers, named so a failed one can be reported as itself. */
type RowEdit = 'pair' | 'unpair' | 'delete';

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

  constructor() {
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

  /**
   * Picks a correction up. What is stored is the move's target, decided by the month list once the
   * row is dropped on a day -- so all this does is say which row is travelling.
   */
  protected startMove(correction: DayCorrection, row: HTMLElement, event: DragEvent): void {
    this.correctionDrag.start({ id: correction.id, fromKey: this.key() });

    const transfer = event.dataTransfer;
    if (!transfer) {
      return;
    }

    transfer.effectAllowed = 'move';
    // Firefox starts no drag at all unless something is written here. The month list reads the
    // correction from the drag service instead, which it can do while the drag is still going on.
    transfer.setData('text/plain', correction.comment);
    // Grabbed by the handle but dragged as the whole row: what travels is the correction, and the
    // row under the pointer is what says so.
    transfer.setDragImage?.(row, 0, 0);
  }

  /** The drag is over, dropped or not; whether anything was stored is the list's to report. */
  protected endMove(): void {
    this.correctionDrag.end();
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
    this.editing.set(null);
    this.rowError.set(null);
    this.details.set(null);
    this.loadFailed.set(false);
    // The form is for the day that was open, so it goes with it rather than following the panel.
    this.adding.set(false);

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
