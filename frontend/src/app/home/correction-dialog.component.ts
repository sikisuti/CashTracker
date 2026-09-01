import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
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
import { DayCorrection, DayTransaction } from './daily-balance.model';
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

  constructor() {
    this.loadCategories();

    // Opened as a modal rather than rendered open, so it takes the focus and dims what is behind.
    // Guarded for jsdom's sake, where there is nothing to dim and no focus to take.
    afterNextRender(() => {
      const dialog = this.dialog()?.nativeElement;
      dialog?.showModal?.();
    });

    inject(DestroyRef).onDestroy(() => {
      this.categoryRequest?.unsubscribe();
      this.saveRequest?.unsubscribe();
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
