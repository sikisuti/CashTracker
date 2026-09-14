import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Subscription } from 'rxjs';
import { MatchingRulesDialogComponent } from '../categories/matching-rules-dialog.component';
import { PredictionResult, PredictionService } from '../predictions/prediction.service';
import { SavingsDialogComponent } from '../savings/savings-dialog.component';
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
  imports: [
    RouterLink,
    RouterLinkActive,
    MatchingRulesDialogComponent,
    SavingsDialogComponent,
    SearchDialogComponent,
  ],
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
    {
      route: '/chart',
      label: 'Egyenleggörbe',
      // A closed silhouette rather than the bare rising line the projection button at the foot of
      // the rail already wears: the two would otherwise be one icon in two places.
      iconPath: 'M3 16.5 9 10l3.5 3.5L21 5v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.5Z',
    },
  ];

  private readonly importService = inject(TransactionImportService);
  private readonly predictionService = inject(PredictionService);
  private readonly toasts = inject(ToastService);
  private readonly dataRefresh = inject(DataRefreshService);

  protected readonly importing = signal(false);
  protected readonly predicting = signal(false);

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

  /**
   * Whether the savings dialog is up. Held here as the other two are: savings are money kept
   * outside the account the rest of the app is about, so looking after them is an errand, not a
   * place to go.
   */
  protected readonly savingsOpen = signal(false);

  /** The real file inputs, kept out of sight so the rail buttons can stand in for them. */
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private readonly predictionsInput = viewChild<ElementRef<HTMLInputElement>>('predictionsInput');

  private request: Subscription | null = null;

  /** The projection request in flight, dropped if the rail goes while one is running. */
  private prediction: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.request?.unsubscribe();
      this.prediction?.unsubscribe();
    });
  }

  protected chooseFile(): void {
    this.fileInput()?.nativeElement.click();
  }

  /** Opens the picker the button stands in for; nothing runs until a file comes back from it. */
  protected choosePredictionsFile(): void {
    this.predictionsInput()?.nativeElement.click();
  }

  protected openRules(): void {
    this.rulesOpen.set(true);
  }

  protected openSearch(): void {
    this.searchOpen.set(true);
  }

  protected openSavings(): void {
    this.savingsOpen.set(true);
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
        this.toasts.success(importOutcome(result));

        // Only when something was actually stored. An import that recognised every row changed
        // nothing, and reloading the page's data to show the same figures is pure churn.
        if (result.imported > 0) {
          this.dataRefresh.refresh();
        }
      },
      error: (failure: unknown) => {
        this.importing.set(false);
        this.toasts.error(importReason(failure));
      },
    });
  }

  /**
   * Projects the days ahead from the chosen predictions file and reports the outcome as a toast,
   * as the import does -- the rail is on every page and none of them is about projecting.
   *
   * <p>A run rewrites a year of balances, so nothing short of a reload would show what it did, and
   * the list it rewrites is on another view: it goes through `DataRefreshService` rather than
   * reloading anything itself. A run that projected nothing wrote nothing, so it tells no one.
   */
  protected predict(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];

    // Cleared before anything else: the input holding the same file would make picking it a second
    // time no change at all, and a rejected file is exactly what one wants to retry after editing.
    input.value = '';

    if (!file || this.predicting()) {
      return;
    }

    this.predicting.set(true);
    this.prediction = this.predictionService.predict(file).subscribe({
      next: (result) => {
        this.predicting.set(false);
        this.toasts.success(predictionOutcome(result));

        if (result.days > 0) {
          this.dataRefresh.refresh();
        }
      },
      error: (failure: unknown) => {
        this.predicting.set(false);
        this.toasts.error(predictionReason(failure));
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
function importOutcome({ imported, skipped }: TransactionImportResult): string {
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
function importReason(failure: unknown): string {
  const message = failure instanceof HttpErrorResponse ? failure.error?.message : null;

  return typeof message === 'string' && message ? message : 'A fájl importálása nem sikerült.';
}

/**
 * What the projection did, in a sentence. The correction count only appears when the file placed
 * any: a file whose lines all ran out before today projects days and no corrections, and saying
 * "0 korrekció" every time would be noise.
 */
function predictionOutcome({ days, corrections }: PredictionResult): string {
  if (days === 0) {
    return 'Nincs előrejelezhető nap: minden nap ellenőrzött vagy már elmúlt.';
  }

  return corrections > 0
    ? `${days} nap egyenlege előrejelezve, ${corrections} korrekcióval.`
    : `${days} nap egyenlege előrejelezve.`;
}

/**
 * What went wrong, as the server put it: a rejected predictions file says which line is at fault
 * and why, and is written to be read. Anything else -- an unreachable server, a body of another
 * shape -- falls back to a message of our own.
 */
function predictionReason(failure: unknown): string {
  const message = failure instanceof HttpErrorResponse ? failure.error?.message : null;

  return typeof message === 'string' && message ? message : 'Az előrejelzés nem sikerült.';
}
