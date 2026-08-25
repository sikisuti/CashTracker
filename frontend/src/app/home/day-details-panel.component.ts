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

  /** A day with no transactions -- a predicted one, typically -- has nothing to offer in the list. */
  protected readonly canPair = computed(
    () => this.dayOpen() && (this.details()?.transactions.length ?? 0) > 0,
  );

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
        this.details()
          ?.corrections.map((correction) => correction.pairedTransactionId)
          .filter((id) => id !== null) ?? [],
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
   * The transaction a correction re-categorises, or undefined when it is unpaired -- or paired
   * with one that is not among the day's own, which the stored data has no way to show here.
   */
  protected pairedWith(correction: DayCorrection): DayTransaction | undefined {
    return correction.pairedTransactionId
      ? this.transactionsById().get(correction.pairedTransactionId)
      : undefined;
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

  /** Pairs a correction with the transaction picked from its dropdown. */
  protected pair(correction: DayCorrection, event: Event): void {
    const select = event.target as HTMLSelectElement;
    const transactionId = Number(select.value);

    if (!transactionId) {
      return;
    }

    this.change(
      this.dailyBalanceService.pairCorrection(this.key(), correction.id, transactionId),
      correction.id,
      'pair',
      // Nothing was stored, so put the dropdown back to its unchosen state.
      () => (select.value = ''),
    );
  }

  /** Drops a correction's link to its transaction, leaving the correction itself in the day. */
  protected unpair(correction: DayCorrection): void {
    this.change(
      this.dailyBalanceService.unpairCorrection(this.key(), correction.id),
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
    revert?: () => void,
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
      error: () => {
        this.pairing.set(null);
        this.pairError.set(kind);
        revert?.();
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
