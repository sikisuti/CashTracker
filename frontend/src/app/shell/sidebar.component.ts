import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Subscription } from 'rxjs';
import { MatchingRulesDialogComponent } from '../categories/matching-rules-dialog.component';
import { SearchDialogComponent } from '../search/search-dialog.component';
import {
  TransactionImportResult,
  TransactionImportService,
} from '../transactions/transaction-import.service';
import { DataRefreshService } from './data-refresh.service';
import { NavItem } from './nav-item.model';
import { ToastService } from './toast.service';

@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, MatchingRulesDialogComponent, SearchDialogComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.css',
})
export class SidebarComponent {
  protected readonly items: NavItem[] = [
    {
      route: '/home',
      label: 'Kezdőlap',
      iconPath: 'M3 9.6 12 3l9 6.6V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1V9.6Z',
    },
  ];

  private readonly importService = inject(TransactionImportService);
  private readonly toasts = inject(ToastService);
  private readonly dataRefresh = inject(DataRefreshService);

  protected readonly importing = signal(false);

  /**
   * Whether the matching-rules dialog is up. Held here rather than routed to: the rail is on every
   * page and part of none of them, and editing the rules is an errand that ends by going back to
   * whatever page one was reading.
   */
  protected readonly rulesOpen = signal(false);

  /**
   * Whether the search dialog is up. Held here for the same reason as the rules: the rail is on
   * every page and part of none of them, and a search ends by going back to whatever one was
   * reading with the answer in hand.
   */
  protected readonly searchOpen = signal(false);

  /** The real file input, kept out of sight so the rail button can stand in for it. */
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  private request: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  protected chooseFile(): void {
    this.fileInput()?.nativeElement.click();
  }

  protected openRules(): void {
    this.rulesOpen.set(true);
  }

  protected openSearch(): void {
    this.searchOpen.set(true);
  }

  /**
   * Uploads the chosen export and reports the outcome as a toast -- the only sign the import
   * leaves, since the rail is on every page and none of them is about importing.
   */
  protected importChosenFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    // Cleared before anything else: the input holding the same file would make picking it a second
    // time no change at all, and a rejected import is exactly what one wants to retry.
    input.value = '';

    if (!file || this.importing()) {
      return;
    }

    this.importing.set(true);
    this.request = this.importService.upload(file).subscribe({
      next: (result) => {
        this.importing.set(false);
        this.toasts.success(outcome(result));

        // Only when something was actually stored. An import that recognised every row changed
        // nothing, and reloading the page's data to show the same figures is pure churn.
        if (result.imported > 0) {
          this.dataRefresh.refresh();
        }
      },
      error: (failure: unknown) => {
        this.importing.set(false);
        this.toasts.error(reason(failure));
      },
    });
  }
}

/**
 * What the import did, in a sentence. The skipped count only appears when there is one to report:
 * on a first import there is nothing already stored, and saying so every time would be noise. An
 * import that took nothing has to say which kind of nothing it was -- a file with no rows for this
 * account reads quite differently from one whose rows are all here already.
 */
function outcome({ imported, skipped }: TransactionImportResult): string {
  if (imported > 0) {
    return skipped > 0
      ? `${imported} tranzakció importálva, ${skipped} már szerepelt.`
      : `${imported} tranzakció importálva.`;
  }

  return skipped > 0
    ? 'A fájl minden tranzakciója szerepel már.'
    : 'A fájl nem tartalmazott importálható tranzakciót.';
}

/**
 * What went wrong, as the server put it: the import errors say which row of which column is at
 * fault, and are written to be read. Anything else -- an unreachable server, a body of another
 * shape -- falls back to a message of our own.
 */
function reason(failure: unknown): string {
  const message = failure instanceof HttpErrorResponse ? failure.error?.message : null;

  return typeof message === 'string' && message ? message : 'A fájl importálása nem sikerült.';
}
