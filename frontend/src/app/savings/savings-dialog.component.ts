import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { FORMATS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Saving, SavingFields } from './saving.model';
import { SavingService } from './saving.service';

/**
 * The `savings` table, as a modal opened from the rail.
 *
 * A modal rather than a page, for the reason the matching rules are one: savings are money held
 * outside the account the rest of the app is about, so looking after them is an errand one arrives
 * at from wherever one happened to notice the curve, and it ends by going back there.
 *
 * One form writes a saving whether it is new or already stored, as the correction form does: a
 * saving says the same four things either way, and the pencil at the end of a row fills the form
 * from it rather than opening a second one.
 *
 * Every write goes through `DataRefreshService` afterwards: the balance curve adds these figures to
 * the balances it draws, and it is on another page.
 */
@Component({
  selector: 'app-savings-dialog',
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './savings-dialog.component.html',
  styleUrl: './savings-dialog.component.css',
})
export class SavingsDialogComponent {
  readonly closed = output<void>();

  protected readonly formats = FORMATS;

  private readonly savingService = inject(SavingService);
  private readonly dataRefresh = inject(DataRefreshService);

  protected readonly savings = signal<Saving[]>([]);
  protected readonly loading = signal(false);
  protected readonly loadFailed = signal(false);

  /** The saving the form is rewriting, or null while it is adding one. */
  protected readonly editing = signal<Saving | null>(null);

  protected readonly from = signal('');
  protected readonly to = signal('');
  /** Held as typed rather than as a number: an empty or half-typed field is not one yet. */
  protected readonly amount = signal('');
  protected readonly comment = signal('');

  protected readonly writing = signal(false);
  /** Why the last write was refused, in the words the dialog shows; null while none was. */
  protected readonly writeError = signal<string | null>(null);

  /** The saving whose removal is in flight, so only its own row goes quiet. */
  protected readonly removingId = signal<number | null>(null);
  protected readonly removeFailed = signal(false);

  /**
   * Whether the span covers any day at all. The end is the first day the amount no longer counts,
   * so one that is not after the start counts nowhere -- the server refuses such a row, and saying
   * so here is what keeps a person from having to be told by a failed request.
   *
   * Both fields hold `YYYY-MM-DD`, where comparing as text is comparing as dates.
   */
  protected readonly spanCoversNoDay = computed(
    () => !!this.from() && !!this.to() && this.to() <= this.from(),
  );

  protected readonly complete = computed(
    () => !!this.from() && this.amount().trim() !== '' && !this.spanCoversNoDay(),
  );

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  private loadRequest: Subscription | null = null;
  private writeRequest: Subscription | null = null;

  constructor() {
    this.load();

    // Modal rather than rendered open, so it takes the focus and dims the page behind. Guarded for
    // jsdom's sake, where there is nothing to dim and no focus to take.
    afterNextRender(() => this.dialog()?.nativeElement.showModal?.());

    inject(DestroyRef).onDestroy(() => {
      this.loadRequest?.unsubscribe();
      this.writeRequest?.unsubscribe();
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);

    this.loadRequest = this.savingService.getAll().subscribe({
      next: (savings) => {
        this.savings.set(savings);
        this.loading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.loading.set(false);
      },
    });
  }

  /** The text an input carries, so no template has to cast the event target itself. */
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  /** Any answer to the previous write stops applying the moment the form is edited again. */
  protected touched(): void {
    this.writeError.set(null);
  }

  protected close(): void {
    this.closed.emit();
  }

  /** Fills the form from a stored saving, which is what the pencil at the end of its row does. */
  protected edit(saving: Saving): void {
    this.editing.set(saving);
    this.from.set(saving.from);
    this.to.set(saving.to ?? '');
    this.amount.set(String(saving.amount));
    this.comment.set(saving.comment);
    this.writeError.set(null);
  }

  /** Empties the form back to adding a new saving, leaving the stored row as it stands. */
  protected cancelEdit(): void {
    this.editing.set(null);
    this.from.set('');
    this.to.set('');
    this.amount.set('');
    this.comment.set('');
    this.writeError.set(null);
  }

  /**
   * Writes what the form holds: a new saving, or the one being rewritten. The list is not reloaded
   * either way -- a new row is appended and an edited one replaces itself, the sort then carrying
   * it to its place among the spans, which is where a changed start date moves it to.
   */
  protected submit(event: Event): void {
    // A real form, for the Enter key and the browser's own validation; the submit itself is ours,
    // so the page is never left.
    event.preventDefault();

    if (!this.complete() || this.writing()) {
      return;
    }

    const fields: SavingFields = {
      from: this.from(),
      // An empty field is a saving that has not ended, stored as no end at all rather than as a
      // date far enough off to look like one.
      to: this.to() || null,
      amount: Number(this.amount()),
      comment: this.comment().trim(),
    };

    const edited = this.editing();

    this.writing.set(true);
    this.writeError.set(null);

    const request = edited
      ? this.savingService.update(edited.id, fields)
      : this.savingService.add(fields);

    this.writeRequest = request.subscribe({
      next: (stored) => {
        this.writing.set(false);
        this.savings.update((savings) => sorted(replaced(savings, stored)));
        this.cancelEdit();

        // The curve adds these figures to the balances it draws, and it is on another page.
        this.dataRefresh.refresh();
      },
      error: (failure: unknown) => {
        this.writing.set(false);
        this.writeError.set(reason(failure));
      },
    });
  }

  /** Removes a saving, and empties the form if that is the row it was rewriting. */
  protected remove(saving: Saving): void {
    if (this.removingId() !== null) {
      return;
    }

    this.removingId.set(saving.id);
    this.removeFailed.set(false);

    this.writeRequest = this.savingService.remove(saving.id).subscribe({
      next: () => {
        this.removingId.set(null);
        this.savings.update((savings) => savings.filter((stored) => stored.id !== saving.id));
        if (this.editing()?.id === saving.id) {
          this.cancelEdit();
        }

        this.dataRefresh.refresh();
      },
      error: () => {
        this.removingId.set(null);
        this.removeFailed.set(true);
      },
    });
  }
}

/** The stored row in place of the one it replaces, or appended when it is a new one. */
function replaced(savings: readonly Saving[], stored: Saving): Saving[] {
  return savings.some((saving) => saving.id === stored.id)
    ? savings.map((saving) => (saving.id === stored.id ? stored : saving))
    : [...savings, stored];
}

/** Earliest span first, which is the order the server lists them in and the ladder reads in. */
function sorted(savings: readonly Saving[]): Saving[] {
  return [...savings].sort((one, other) => one.from.localeCompare(other.from) || one.id - other.id);
}

/**
 * Why the saving was refused. The server's own words are English and not written to be shown, so
 * the one thing it can say that the form does not already check for -- a row deleted in another
 * window -- gets a message of ours, and everything else falls back to one.
 */
function reason(failure: unknown): string {
  if (failure instanceof HttpErrorResponse && failure.status === 404) {
    return 'Ez a megtakarítás már nem létezik.';
  }

  return 'A megtakarítás mentése nem sikerült.';
}
