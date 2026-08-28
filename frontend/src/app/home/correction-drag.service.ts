import { Injectable, signal } from '@angular/core';

/** A correction picked up in the day panel, on its way to another day in the month list. */
export interface DraggedCorrection {
  id: number;
  /** ISO `YYYY-MM-DD` of the day it is being dragged out of. */
  fromKey: string;
}

/**
 * The correction being dragged from one day to another, shared by the two components at either
 * end of the drag: the day panel, where the row is picked up, and the month list, where it is
 * dropped.
 *
 * <p>The drag's own `dataTransfer` cannot serve here. What it carries is unreadable until the
 * drop, and the list has to know while the drag is still going on -- that is when it shades the
 * days that will take the row and refuses the ones that will not.
 *
 * <p>The move itself is stored by the list, which is where the drop happens and where a failure
 * is reported; {@link movedAway} is how the panel hears of it, so the row leaves the day it came
 * from once it is actually filed under another one.
 */
@Injectable({ providedIn: 'root' })
export class CorrectionDragService {
  private readonly picked = signal<DraggedCorrection | null>(null);
  private readonly gone = signal<DraggedCorrection | null>(null);

  /** The correction under the pointer, or null while nothing is being dragged. */
  readonly dragged = this.picked.asReadonly();

  /** The correction last moved off its day. Read inside an effect by the panel showing that day. */
  readonly movedAway = this.gone.asReadonly();

  start(correction: DraggedCorrection): void {
    this.picked.set(correction);
  }

  /** The drag is over, dropped or not: nothing is under the pointer any more. */
  end(): void {
    this.picked.set(null);
  }

  /** Announces a stored move, so the day the correction came from stops listing it. */
  moved(correction: DraggedCorrection): void {
    this.gone.set(correction);
  }
}
