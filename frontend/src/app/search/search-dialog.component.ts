import { CurrencyPipe, DatePipe } from '@angular/common';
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
import { SearchHit } from './search-hit.model';
import { SearchService } from './search.service';

/**
 * Looks for a word across everything stored, as a modal opened from the rail.
 *
 * A modal rather than a page: one searches from wherever the question came up -- a figure on the
 * month list that wants explaining -- and goes back there with the answer. It reads and shows;
 * nothing here writes, so it hands its host nothing back but the fact that it was closed.
 *
 * Transactions and corrections are listed together, newest day first, because which of the two a
 * half-remembered amount ended up in is exactly what one does not know when searching for it.
 */
@Component({
  selector: 'app-search-dialog',
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './search-dialog.component.html',
  styleUrl: './search-dialog.component.css',
})
export class SearchDialogComponent {
  readonly closed = output<void>();

  protected readonly formats = FORMATS;

  private readonly searchService = inject(SearchService);

  protected readonly text = signal('');

  protected readonly hits = signal<SearchHit[]>([]);
  protected readonly searching = signal(false);
  protected readonly failed = signal(false);

  /**
   * The term the listed hits answer to, so the empty result can name it. Null until a search has
   * come back, which is what tells "nothing found" apart from "nothing asked yet".
   */
  protected readonly searched = signal<string | null>(null);

  protected readonly complete = computed(() => !!this.text().trim());

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  private request: Subscription | null = null;

  constructor() {
    // Modal rather than rendered open, so it takes the focus and dims the page behind, and the
    // field is ready to type in -- the dialog is a question and nothing else. Guarded for jsdom's
    // sake, where there is nothing to dim and no focus to take.
    afterNextRender(() => {
      this.dialog()?.nativeElement.showModal?.();
      this.field()?.nativeElement.focus();
    });

    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  /** The text an input carries, so no template has to cast the event target itself. */
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected close(): void {
    this.closed.emit();
  }

  /**
   * Runs the search. A real form, so Enter in the field submits it the way the button does; the
   * submit itself is ours, so the page is never left.
   */
  protected submit(event: Event): void {
    event.preventDefault();

    const term = this.text().trim();
    if (!term || this.searching()) {
      return;
    }

    this.searching.set(true);
    this.failed.set(false);

    this.request = this.searchService.find(term).subscribe({
      next: (hits) => {
        this.searching.set(false);
        this.hits.set(hits);
        this.searched.set(term);
      },
      error: () => {
        this.searching.set(false);
        this.failed.set(true);
        // The previous hits go with the failed search: leaving them under a new term would say
        // they answer to it.
        this.hits.set([]);
        this.searched.set(null);
      },
    });
  }
}
