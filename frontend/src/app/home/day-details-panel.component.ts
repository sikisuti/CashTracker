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
import { groupByCategory } from './category-group.util';
import { DayCorrection, DayDetails, DayTransaction } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';

/**
 * A day's stored rows, shown beside the month list rather than over it. The same instance serves
 * every selection, so the load is driven by an effect rather than by `ngOnInit`. It deliberately
 * reacts to the day's key and not to the entry object: that object is rebuilt whenever any
 * balance changes, and a review tick elsewhere in the list must not re-request the open day.
 */
@Component({
  selector: 'app-day-details-panel',
  imports: [CurrencyPipe, DatePipe],
  providers: [CurrencyPipe],
  templateUrl: './day-details-panel.component.html',
  styleUrl: './day-details-panel.component.css',
})
export class DayDetailsPanelComponent {
  readonly day = input.required<DayEntry>();
  readonly closed = output<void>();

  protected readonly formats = FORMATS;

  private readonly dailyBalanceService = inject(DailyBalanceService);
  /** Formats amounts outside the template, so a label built in code reads like the ones in it. */
  private readonly currency = inject(CurrencyPipe);

  protected readonly details = signal<DayDetails | null>(null);
  protected readonly loading = signal(false);
  protected readonly loadFailed = signal(false);

  /** Both lists are shown grouped by category, with every row still on show under its heading. */
  protected readonly transactionGroups = computed(() =>
    groupByCategory(this.details()?.transactions ?? [], (transaction) => transaction.category),
  );
  protected readonly correctionGroups = computed(() =>
    groupByCategory(this.details()?.corrections ?? [], (correction) => correction.category),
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

  /** The correction whose pairing is in flight, so its controls can be held disabled. */
  protected readonly pairing = signal<number | null>(null);
  /** Which way the last pairing change failed, so the message can say which. */
  protected readonly pairError = signal<'pair' | 'unpair' | null>(null);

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
  private pairRequest: Subscription | null = null;

  constructor() {
    effect(() => {
      this.retries();
      this.load(this.key(), this.hasBalance());
    });

    inject(DestroyRef).onDestroy(() => {
      this.pending?.unsubscribe();
      this.pairRequest?.unsubscribe();
    });
  }

  protected retry(): void {
    this.retries.update((count) => count + 1);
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
      ...(this.details()?.transactions ?? []).filter((row) => paired.has(row.id)).map((row) => row.id),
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

    this.change(
      this.dailyBalanceService.setPairedTransactions(this.key(), correction.id, transactionIds),
      correction.id,
      'pair',
    );
  }

  /** Releases every transaction a correction claims, leaving the correction itself in the day. */
  protected unpair(correction: DayCorrection): void {
    this.change(
      this.dailyBalanceService.clearPairedTransactions(this.key(), correction.id),
      correction.id,
      'unpair',
    );
  }

  /**
   * Runs one pairing change. The answer replaces that one correction in place rather than
   * triggering a reload: the rest of the day is unchanged, and the stored row is what comes back.
   */
  private change(
    request: Observable<DayCorrection>,
    correctionId: number,
    kind: 'pair' | 'unpair',
  ): void {
    this.pairing.set(correctionId);
    this.pairError.set(null);

    this.pairRequest = request.subscribe({
      next: (stored) => {
        this.pairing.set(null);
        this.details.update((details) =>
          details
            ? {
                ...details,
                corrections: details.corrections.map((row) => (row.id === stored.id ? stored : row)),
              }
            : details,
        );
      },
      // Nothing was stored, so the listbox keeps its selection and the change can be tried again.
      error: () => {
        this.pairing.set(null);
        this.pairError.set(kind);
      },
    });
  }

  private load(key: string, hasBalance: boolean): void {
    // A quick run of clicks down the list would otherwise let an earlier day's answer land last.
    this.pending?.unsubscribe();
    // Likewise a pairing still in flight, whose answer would land in the newly opened day.
    this.pairRequest?.unsubscribe();
    this.pairing.set(null);
    this.pairError.set(null);
    this.details.set(null);
    this.loadFailed.set(false);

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
