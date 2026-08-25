import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { CategoryService } from '../categories/category.service';
import { FORMATS } from '../locale';
import { DayCorrection } from './daily-balance.model';
import { DailyBalanceService } from './daily-balance.service';
import { DayEntry } from './month.model';

/**
 * The form for a correction being added to one day. A modal, unlike the day panel behind it: the
 * panel is a view of the day that the month list keeps its place beside, while this is one task
 * with an answer, and it holds the focus until it is finished or dropped.
 *
 * It owns the write as well as the fields -- the saving and failed states belong to the form, not
 * to the panel -- and hands the stored correction back for the panel to list.
 */
@Component({
  selector: 'app-new-correction-dialog',
  imports: [DatePipe],
  templateUrl: './new-correction-dialog.component.html',
  styleUrl: './new-correction-dialog.component.css',
})
export class NewCorrectionDialogComponent {
  readonly day = input.required<DayEntry>();
  /** The correction as the server stored it, once it is written. */
  readonly added = output<DayCorrection>();
  readonly cancelled = output<void>();

  protected readonly formats = FORMATS;

  private readonly categoryService = inject(CategoryService);
  private readonly dailyBalanceService = inject(DailyBalanceService);

  protected readonly categories = signal<string[]>([]);
  protected readonly loadingCategories = signal(false);
  protected readonly categoriesFailed = signal(false);

  protected readonly category = signal('');
  protected readonly comment = signal('');
  /** Held as typed rather than as a number: an empty or half-typed field is not one yet. */
  protected readonly amount = signal('');
  protected readonly onlyMove = signal(false);

  protected readonly saving = signal(false);
  protected readonly saveFailed = signal(false);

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
   * Writes the correction. The form is left as typed while the request is in flight and if it
   * fails, so a rejected save can be corrected and sent again rather than typed out afresh.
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

    this.saveRequest = this.dailyBalanceService
      .addCorrection(this.day().key, {
        category: this.category(),
        comment: this.comment().trim(),
        amount,
        onlyMove: this.onlyMove(),
      })
      .subscribe({
        next: (stored) => {
          this.saving.set(false);
          this.added.emit(stored);
        },
        error: () => {
          this.saving.set(false);
          this.saveFailed.set(true);
        },
      });
  }
}
