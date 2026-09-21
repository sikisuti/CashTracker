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
import { CorrectionDialogComponent } from './correction-dialog.component';
import { CorrectionDragService } from './correction-drag.service';
import { DayCorrection, DayDetails, DayTransaction } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';
import { nextWeekdayKey } from './month.util';

/** The edits a single correction row offers, named so a failed one can be reported as itself. */
type RowEdit = 'pair' | 'unpair' | 'delete' | 'move';

/** How far the pointer has to travel off a grip before the press counts as a drag, in pixels. */
const MOVE_THRESHOLD = 4;

/** A category as it is compared: the name a row is filed under, or the empty string for none. */
const categoryName = (category: string | null): string => category?.trim() ?? '';

/**
 * A day's stored rows, shown beside the month list rather than over it. The same instance serves
 * every selection, so the load is driven by an effect rather than by `ngOnInit`. It deliberately
 * reacts to the day's key and to its reviewed flag, not to the entry object: that object is
 * rebuilt whenever any balance changes, and a review tick elsewhere in the list must not
 * re-request the open day -- whereas one on this day changes what the panel may edit, so the day
 * is read again. The other two things that make it load for an unchanged day are the retry button
 * and a {@link DataRefreshService} refresh, each a signal the effect reads for that purpose.
 */
@Component({
  selector: 'app-day-details-panel',
  imports: [CurrencyPipe, DatePipe, CorrectionDialogComponent],
  providers: [CurrencyPipe],
  templateUrl: './day-details-panel.component.html',
  styleUrl: './day-details-panel.component.css',
})
export class DayDetailsPanelComponent {
  readonly day = input.required<DayEntry>();
  readonly closed = output<void>();

  /**
   * Said after every write to a correction, so the list beside the panel reads its balances again.
   * Every one of those writes has the server work out the balance of each day nobody has checked
   * afresh -- a correction is part of what such a day is worth -- so what changes is never only
   * this day. The panel itself has no business reloading for it: it knows what became of the row,
   * and the figures that moved are the list's to show.
   */
  readonly balancesChanged = output<void>();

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
   *
   * <p>The flag is the list's rather than the loaded day's. The list owns it -- it is set the
   * moment the checkbox is ticked and rolled back if the write does not land -- whereas the
   * loaded day is a snapshot taken before that tick, which the reload has not yet replaced. Going
   * by the list's flag is what keeps the edits on offer in step with the checkbox beside them,
   * whatever becomes of the reload: one still in flight, one answered from before the write, or
   * one never made because the day was ticked and unticked faster than the panel could read it.
   */
  protected readonly dayOpen = computed(() => !!this.details() && !this.reviewed());

  /**
   * The transactions a correction can be paired with. Offered only while it claims none: once it
   * does, the listbox gives way to the static list of what was chosen, and the way back is the
   * unlink button. Empty on a settled day, and on a day with no transactions at all -- a predicted
   * one, typically -- in which case no listbox is drawn either.
   *
   * <p>Narrowed to the rows the correction could be about: the ones filed under its own category
   * -- a pairing says the money the correction names is that transaction's, so the two are filed
   * alike -- and, of those, the ones the day's corrections do not already claim the whole of. A
   * day whose transactions are all spoken for, or all filed elsewhere, draws no listbox rather
   * than an empty one.
   */
  protected offerableTo(correction: DayCorrection): DayTransaction[] {
    if (!this.dayOpen() || correction.pairedTransactionIds.length) {
      return [];
    }

    const category = categoryName(correction.category);
    const claimed = this.claimedAmounts();

    return (this.details()?.transactions ?? []).filter(
      (transaction) =>
        categoryName(transaction.category) === category &&
        (claimed.get(transaction.id) ?? 0) < Math.abs(transaction.amount),
    );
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

  /**
   * How much of each of the day's transactions its corrections already claim, by id and as a
   * positive figure. Counted by amount rather than by row, as spending is everywhere else: a
   * correction need not be worth the whole of what it points at -- a bank charge split across two
   * categories, a withdrawal only part of which was a known expense -- and the remainder is still
   * there to be claimed. A correction pointing at several transactions is worth their sum once
   * paired from here, so what it claims of any one of them is its share of that sum, in
   * proportion to what that one is worth.
   */
  private readonly claimedAmounts = computed(() => {
    const byId = this.transactionsById();
    const claimed = new Map<number, number>();

    for (const correction of this.details()?.corrections ?? []) {
      const paired = correction.pairedTransactionIds
        .map((id) => byId.get(id))
        .filter((row) => !!row);
      const total = paired.reduce((sum, row) => sum + Math.abs(row.amount), 0);
      if (!total) {
        continue;
      }

      for (const row of paired) {
        // Multiplied before it is divided: the shares of a correction worth exactly what it claims
        // have to add back up to it, and a fraction taken first would not.
        const share = Math.round((Math.abs(correction.amount) * Math.abs(row.amount)) / total);
        claimed.set(row.id, (claimed.get(row.id) ?? 0) + share);
      }
    }

    return claimed;
  });

  private readonly key = computed(() => this.day().key);
  private readonly hasBalance = computed(() => !!this.day().balance);
  /**
   * Whether the list holds this day as reviewed -- the one answer the panel goes by, read by the
   * load effect beside the key, by {@link dayOpen} and by the summary's own flag. A day settled
   * while its panel is open takes none of the edits it took a moment ago, so the day is asked for
   * again rather than left offering buttons the server would now refuse. It is this day's own
   * flag and not the entry object, so a tick on any other row still changes nothing here.
   */
  protected readonly reviewed = computed(() => this.day().balance?.reviewed ?? false);

  /**
   * The day's stored figures as the list holds them, which is what the summary shows. The list is
   * what reads them again after a write -- every correction written here moves this day's balance
   * and that of every unreviewed day after it -- whereas the loaded day is the snapshot the panel
   * opened on, and would go on naming the balance the day had before the correction was added to
   * it. The reviewed flag is read off the list for its own version of the same reason, just
   * above.
   */
  protected readonly balance = computed(() => this.day().balance);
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
      // And a day settled or reopened from the list beside it: what the panel may edit changes
      // with that flag, so it reads the day as it now stands rather than as it was opened.
      this.reviewed();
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

  /**
   * What the correction form is open on: the row being rewritten, `'new'` while one is being
   * added, and null while the form is closed. One signal for the two, because there is one form
   * and it can only be open on one thing.
   */
  protected readonly editor = signal<DayCorrection | 'new' | null>(null);

  /**
   * The transaction a correction being added will claim, set only by the button at the end of that
   * transaction's row. Null for the day summary's own button, which opens the form on nothing, and
   * for an edit -- what a stored correction claims is edited in the panel, not in the form.
   */
  protected readonly claiming = signal<DayTransaction | null>(null);

  /** The correction the form is rewriting, or null when it is adding one -- what the form takes. */
  protected readonly edited = computed(() => {
    const open = this.editor();
    return open === 'new' ? null : open;
  });

  protected add(): void {
    this.claiming.set(null);
    this.editor.set('new');
  }

  /**
   * Opens the form on a new correction for one transaction: the same form, filled from that row
   * and claiming it once it is sent. The claim goes with the fields in the one request, so the
   * correction is never stored not claiming what it was written for -- and the amount is the one
   * typed, which pairing a stored correction from the listbox above cannot promise.
   */
  protected addAgainst(transaction: DayTransaction): void {
    this.claiming.set(transaction);
    this.editor.set('new');
  }

  /**
   * Opens the form on a stored correction. Offered on the same days that offer the delete button
   * beside it: a settled day takes no edit, and the server would refuse this one anyway.
   */
  protected openEditor(correction: DayCorrection): void {
    this.claiming.set(null);
    this.editor.set(correction);
  }

  protected closeEditor(): void {
    this.claiming.set(null);
    this.editor.set(null);
  }

  /**
   * Lists a correction just written, without reloading the day: the rest of it is unchanged, and
   * the stored row is what came back. A new one goes last, which is where the day would list it
   * -- the corrections arrive oldest first and this one is the newest; a rewritten one takes the
   * place of the row it replaces. The sort then takes either to its place among the rows of its
   * category, which is where a changed category moves it to.
   */
  protected correctionSaved(stored: DayCorrection): void {
    const edited = this.edited();
    this.editor.set(null);
    this.claiming.set(null);
    // The row is the panel's to place; what it is worth reaches the balances of this day and of
    // every projected day after it, which the list beside us shows.
    this.balancesChanged.emit();

    if (edited) {
      this.replace(stored);
      return;
    }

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
   * scroll, so one busy day cannot push the corrections below it off the panel. Never one row,
   * however few are offered: at that height the browser draws a multiple select as a closed
   * dropdown reading "1 selected" over an empty selection, which is neither true nor a list.
   */
  protected listboxRows(offerable: DayTransaction[]): number {
    return Math.min(Math.max(offerable.length, 2), 5);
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
   * How a transaction is named in one line, e.g. "Bolt · -3 200 Ft · kenyér". Shared by the
   * pairing dropdown and the paired row it produces, so the two cannot describe the same row
   * differently.
   *
   * The comment says what the money was for where the name says only whom it went to, and it is
   * what tells apart two payments alike in both the other fields. It comes last all the same: a
   * bank comment is the longest string in the panel and a listbox option is clipped rather than
   * wrapped, so a comment in the middle would push the amount out of sight -- and the amount is
   * what a correction is being matched against. Last, it takes whatever room is left over and
   * costs the two fields before it nothing. A transaction carrying no comment is named by those
   * two alone, rather than by a separator with nothing after it.
   */
  protected transactionLabel(transaction: DayTransaction): string {
    const amount = this.currency.transform(
      transaction.amount,
      FORMATS.currency,
      'symbol',
      FORMATS.currencyDigits,
    );

    const parts = [transaction.owner || transaction.type, amount, transaction.comment.trim()];

    return parts.filter(Boolean).join(' · ');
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
   * Files a correction under the next weekday, which is where a movement that did not happen today
   * is most often due instead -- one press among the row's own operations, for the move that would
   * otherwise be a drag onto a row a little further down the list. Weekends are stepped over rather than landed on: a
   * Friday's correction goes to the Monday, the bank having nothing to book in between.
   *
   * <p>Offered on exactly the rows the grip is ({@link canMove}), since it is the same move and
   * the server judges it by the same rules. What it cannot know from here is the target day: a day
   * the database holds no row for, or one already reviewed, is refused, and that is reported like
   * any other failed edit to the row rather than guessed at beforehand.
   */
  protected moveToNextWeekday(correction: DayCorrection): void {
    this.edit(
      this.dailyBalanceService.moveCorrection(
        this.key(),
        correction.id,
        nextWeekdayKey(this.day().date),
      ),
      correction.id,
      'move',
      () => this.drop(correction.id),
    );
  }

  /**
   * Whether a correction can be filed under another day at all, by either of the two gestures that
   * do it: the grip it is dragged by and the button that steps it to the next weekday. Only one
   * that claims no transaction can go: a pairing points at this day's transactions, and those stay
   * where they are. A settled day gives nothing up either, as it takes no other edit.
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
   * came back, or, for a delete, from the row no longer being there. The list is told all the same
   * ({@link balancesChanged}): the balances are not this panel's to show.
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
        this.balancesChanged.emit();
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
    this.editor.set(null);
    this.claiming.set(null);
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
