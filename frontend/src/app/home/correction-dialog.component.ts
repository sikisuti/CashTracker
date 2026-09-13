import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { CategoryService } from '../categories/category.service';
import { FORMATS } from '../locale';
import { DayCorrection, DayTransaction, UpcomingCorrection } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';

/**
 * The form for one correction of a day -- the same form whether the correction is being added or
 * one already stored is being rewritten, since a correction says the same four things either way.
 * A modal, unlike the day panel behind it: the panel is a view of the day that the month list
 * keeps its place beside, while this is one task with an answer, and it holds the focus until it
 * is finished or dropped.
 *
 * <p>It owns the write as well as the fields -- the saving and failed states belong to the form,
 * not to the panel -- and hands the stored correction back for the panel to list. What a
 * correction claims is no part of it: pairing is edited in the panel, beside the transactions it
 * would point at, and an edit made here leaves it alone.
 *
 * <p>The one exception is a correction opened against a transaction, from the button at the end of
 * that transaction's row: there the claim is the reason the form was opened at all, so it is sent
 * with the fields and the correction is written already claiming it. The fields open filled from
 * the transaction -- its category and its amount, which is what a correction accounting for it
 * usually says -- and both stay editable: a correction may be filed elsewhere than the transaction
 * it re-categorises, and may be worth less than it.
 *
 * <p>That same opening also offers the corrections already standing on the days ahead under the
 * transaction's own category, and a form opened on nothing offers none: the list is for the case
 * where the movement was expected and has now landed, which is only a question a transaction can
 * raise. Choosing one brings it back to this day against the transaction rather than writing a
 * second correction beside it -- the write is the other one, and the form is left as it was, so a
 * refused bring-forward can still be finished by hand.
 */
@Component({
  selector: 'app-correction-dialog',
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './correction-dialog.component.html',
  styleUrl: './correction-dialog.component.css',
})
export class CorrectionDialogComponent {
  readonly day = input.required<DayEntry>();
  /** The correction being rewritten, or null while one is being added. */
  readonly correction = input<DayCorrection | null>(null);
  /**
   * The transaction a correction being added will claim, or null when it will claim nothing. Read
   * only while one is being added: what a stored correction claims is edited in the panel.
   */
  readonly pairWith = input<DayTransaction | null>(null);
  /** The correction as the server stored it, once it is written. */
  readonly saved = output<DayCorrection>();
  readonly cancelled = output<void>();

  protected readonly formats = FORMATS;

  private readonly categoryService = inject(CategoryService);
  private readonly dailyBalanceService = inject(DailyBalanceService);

  protected readonly categories = signal<string[]>([]);
  protected readonly loadingCategories = signal(false);
  protected readonly categoriesFailed = signal(false);

  /**
   * The corrections already standing on the days ahead under the transaction's category, any of
   * which this transaction may turn out to have been. Empty whenever the form was not opened
   * against a transaction, and whenever that transaction is filed under nothing: there is no
   * category to match, so nothing is asked for.
   */
  protected readonly upcoming = signal<UpcomingCorrection[]>([]);
  protected readonly loadingUpcoming = signal(false);
  protected readonly upcomingFailed = signal(false);
  /** The correction being brought forward, so the list can be held while the write is in flight. */
  protected readonly bringing = signal<number | null>(null);
  protected readonly bringFailed = signal(false);

  /**
   * The category the form opens on: the one the correction being rewritten is filed under, or the
   * one the transaction it is being written against carries. Null when it opens on neither, which
   * is a new correction from the day's summary.
   */
  private readonly filedUnder = computed(
    () => this.correction()?.category ?? this.pairWith()?.category ?? null,
  );

  // Seeded from the correction being rewritten, or from the transaction a new one is being written
  // against, and empty otherwise. Linked rather than plain signals so the seed is read once the
  // input is there, which is after the fields are declared.
  protected readonly category = linkedSignal(() => this.filedUnder() ?? '');
  // Not seeded from the transaction: the bank's own wording is what the row beside it already
  // says, and what this field is for is what the money was actually for.
  protected readonly comment = linkedSignal(() => this.correction()?.comment ?? '');
  /** Held as typed rather than as a number: an empty or half-typed field is not one yet. */
  protected readonly amount = linkedSignal(() => {
    const editing = this.correction();
    if (editing) {
      return String(editing.amount);
    }

    const claimed = this.pairWith();
    return claimed ? String(claimed.amount) : '';
  });
  protected readonly onlyMove = linkedSignal(() => this.correction()?.onlyMove ?? false);

  protected readonly saving = signal(false);
  protected readonly saveFailed = signal(false);

  /**
   * What the dialog is doing, said in the heading and on its button. The one difference between
   * adding and rewriting that the form itself makes: everything else about it is the same.
   */
  protected readonly title = computed(() =>
    this.correction() ? 'Korrekció szerkesztése' : 'Új korrekció',
  );
  protected readonly saveLabel = computed(() => (this.correction() ? 'Mentés' : 'Hozzáadás'));

  /** The amount in whole forints, or null while the field does not hold one. */
  private readonly parsedAmount = computed(() => {
    const raw = this.amount().trim();
    const value = Number(raw);

    return raw && Number.isInteger(value) ? value : null;
  });

  /**
   * Whether the form is worth sending. Everything is required: the server rejects a correction
   * missing any of it, and an amount of nought is not the omission it would look like here.
   */
  protected readonly complete = computed(
    () => !!this.category() && !!this.comment().trim() && this.parsedAmount() !== null,
  );

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  private categoryRequest: Subscription | null = null;
  private saveRequest: Subscription | null = null;
  private upcomingRequest: Subscription | null = null;
  private bringRequest: Subscription | null = null;

  constructor() {
    this.loadCategories();

    // The list belongs to the transaction the form was opened against, and this form serves every
    // opening of it: an effect rather than a call here, so a second press on another row's button
    // re-asks rather than leaving the first row's answer on screen.
    effect(() => this.loadUpcoming());

    // Opened as a modal rather than rendered open, so it takes the focus and dims what is behind.
    // Guarded for jsdom's sake, where there is nothing to dim and no focus to take.
    afterNextRender(() => {
      const dialog = this.dialog()?.nativeElement;
      dialog?.showModal?.();
    });

    inject(DestroyRef).onDestroy(() => {
      this.categoryRequest?.unsubscribe();
      this.saveRequest?.unsubscribe();
      this.upcomingRequest?.unsubscribe();
      this.bringRequest?.unsubscribe();
    });
  }

  protected loadCategories(): void {
    this.loadingCategories.set(true);
    this.categoriesFailed.set(false);

    this.categoryRequest = this.categoryService.getAll().subscribe({
      next: (categories) => {
        this.categories.set(categories.map((category) => category.name));
        this.loadingCategories.set(false);
      },
      error: () => {
        this.categoriesFailed.set(true);
        this.loadingCategories.set(false);
      },
    });
  }

  /**
   * What the picker offers: every category, plus the one the form opened on if that is not among
   * them. A category the table no longer holds is still what the row says, and a picker that
   * quietly showed something else would misreport the stored correction -- or file a transaction's
   * correction under a category the transaction is not in.
   */
  protected readonly options = computed(() => {
    const categories = this.categories();
    const filed = this.filedUnder();

    return !filed || categories.includes(filed) ? categories : [filed, ...categories];
  });

  /**
   * Asks for the corrections standing on the days after this one under the transaction's category.
   * Nothing is asked for when the form was not opened against a transaction, or when that
   * transaction is filed under nothing -- an unfiled row matches no category, so there is no
   * question to put. Also the retry button, which is why it reads the inputs rather than taking
   * them.
   */
  protected loadUpcoming(): void {
    const category = this.pairWith()?.category;

    this.upcomingRequest?.unsubscribe();
    this.bringRequest?.unsubscribe();
    this.upcoming.set([]);
    this.upcomingFailed.set(false);
    this.bringing.set(null);
    this.bringFailed.set(false);

    if (!category) {
      this.loadingUpcoming.set(false);
      return;
    }

    this.loadingUpcoming.set(true);
    this.upcomingRequest = this.dailyBalanceService
      .getUpcomingCorrections(this.day().key, category)
      .subscribe({
        next: (corrections) => {
          this.upcoming.set(corrections);
          this.loadingUpcoming.set(false);
        },
        error: () => {
          this.upcomingFailed.set(true);
          this.loadingUpcoming.set(false);
        },
      });
  }

  /**
   * Brings one of the listed corrections back to this day against the transaction the form was
   * opened on: it is filed here, claims the transaction and comes to be worth what the transaction
   * is. That is the whole write -- nothing the form holds is sent, since the correction being
   * moved already says what it is for -- so the stored row goes straight back to the panel and the
   * form closes with it.
   *
   * <p>A double click, as the list says: a single one only moves the selection along it, and a row
   * that moved money the moment it was touched would be a hard thing to have touched by accident.
   */
  protected bringForward(correction: UpcomingCorrection): void {
    const transaction = this.pairWith();
    if (!transaction || this.saving() || this.bringing() !== null) {
      return;
    }

    this.bringing.set(correction.id);
    this.bringFailed.set(false);

    this.bringRequest = this.dailyBalanceService
      .claimTransaction(correction.date, correction.id, transaction.id)
      .subscribe({
        next: (stored) => {
          this.bringing.set(null);
          this.saved.emit(stored);
        },
        // Nothing was written, so the list stands and the form can still be filled in by hand.
        error: () => {
          this.bringing.set(null);
          this.bringFailed.set(true);
        },
      });
  }

  /** The text an input carries, so no template has to cast the event target itself. */
  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected cancel(): void {
    this.cancelled.emit();
  }

  /**
   * Writes the correction, adding it or rewriting the one being edited. The form is left as typed
   * while the request is in flight and if it fails, so a rejected save can be corrected and sent
   * again rather than typed out afresh.
   */
  protected submit(event: Event): void {
    // The form is a real one, for the Enter key and the browser's own validation; the submit
    // itself is ours, so the page is never left.
    event.preventDefault();

    const amount = this.parsedAmount();
    if (!this.complete() || amount === null || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.saveFailed.set(false);

    const editing = this.correction();
    const claimed = editing ? null : this.pairWith();
    const fields = {
      category: this.category(),
      comment: this.comment().trim(),
      amount,
      onlyMove: this.onlyMove(),
      // Sent only when there is one to send: an edit that named a transaction is refused, and a
      // correction added from the day's summary claims nothing until the panel pairs it.
      ...(claimed ? { pairedTransactionIds: [claimed.id] } : {}),
    };

    this.saveRequest = (
      editing
        ? this.dailyBalanceService.updateCorrection(this.day().key, editing.id, fields)
        : this.dailyBalanceService.addCorrection(this.day().key, fields)
    ).subscribe({
      next: (stored) => {
        this.saving.set(false);
        this.saved.emit(stored);
      },
      error: () => {
        this.saving.set(false);
        this.saveFailed.set(true);
      },
    });
  }
}
