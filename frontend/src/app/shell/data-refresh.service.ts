import { Injectable, signal } from '@angular/core';

/**
 * A count of the times stored data has changed underneath whatever is on screen.
 *
 * <p>It exists for writes made from outside the view that shows their result: the .xlsx import and
 * the balance projection are both started from the sidebar, which is on every page and part of
 * none of them, and what they store lands in the month list and the day panel. Rather than have
 * the rail reach into those, every view that reads from the backend reads this number too, and so
 * loads again whenever it changes.
 *
 * <p>Deliberately a counter and not a boolean: a view reacts to the value changing, and a flag
 * would have to be set and then cleared by somebody, with the question of who and when.
 *
 * <p>Ordinary edits a view makes itself -- ticking a day reviewed, adding a correction -- do not go
 * through here, although the server works every unreviewed day's balance out again for them: the
 * page that made the edit reads back what it needs (the month list re-reads its range quietly, and
 * hands the figures down to the day panel), and refreshing everything for them would throw away
 * work in progress elsewhere -- the panel would reload a day it already knows.
 */
@Injectable({ providedIn: 'root' })
export class DataRefreshService {
  private readonly count = signal(0);

  /** Read this inside an effect to have that effect run again after every refresh. */
  readonly revision = this.count.asReadonly();

  refresh(): void {
    this.count.update((revision) => revision + 1);
  }
}
