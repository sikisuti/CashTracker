import { Injectable, signal } from '@angular/core';

/** A correction picked up in the day panel, on its way to another day in the month list. */
export interface DraggedCorrection {
  id: number;
  /** ISO `YYYY-MM-DD` of the day it is being dragged out of. */
  fromKey: string;
  /** What the row says, so the list can show what is travelling under the pointer. */
  comment: string;
}

/**
 * The correction being dragged from one day to another, shared by the two components at either
 * end of the gesture: the day panel, where the row is picked up, and the month list, which the
 * pointer is carried across and where the move is stored.
 *
 * <p>The gesture is built on pointer events rather than HTML5 drag and drop. The native kind hung
 * the renderer on this page the moment a drag began -- before an event reached the app, so with
 * nothing to catch or work around -- and it brings a drag image, a `dataTransfer` unreadable until
 * the drop and, on Windows, the system's own modal drag loop, none of which this needs. Pointer
 * events are also the only kind that can be exercised in a test the way the browser raises them.
 *
 * <p>The panel does no more than say which row is travelling: the list owns the days a row can
 * land on, so from `start` onwards the gesture is the list's -- it follows the pointer, decides
 * what will take the row, and stores the move. {@link movedAway} is how the panel hears of it.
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

  /** The gesture is over, dropped on a day or let go anywhere else. */
  end(): void {
    this.picked.set(null);
  }

  /** Announces a stored move, so the day the correction came from stops listing it. */
  moved(correction: DraggedCorrection): void {
    this.gone.set(correction);
  }
}
