import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'error';

export interface Toast {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
}

/** How long a toast stays up before it takes itself off. */
const LIFETIME_MS = 6000;

/**
 * The app's transient messages, held apart from whatever raised them: an import is started from
 * the sidebar, which is not where the user is looking when it finishes, so the message outlives
 * the click and is drawn once, by the shell, wherever the user happens to be.
 *
 * Failures stay up as long as successes rather than for ever -- the reason is worth reading, but
 * the toast is not the only way to reach it, and a stack of dismissed-by-hand errors is worse.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly items = signal<readonly Toast[]>([]);
  readonly toasts = this.items.asReadonly();

  private nextId = 0;

  success(text: string): void {
    this.show(text, 'success');
  }

  error(text: string): void {
    this.show(text, 'error');
  }

  dismiss(id: number): void {
    this.items.update((toasts) => toasts.filter((toast) => toast.id !== id));
  }

  private show(text: string, tone: ToastTone): void {
    const id = ++this.nextId;
    this.items.update((toasts) => [...toasts, { id, text, tone }]);
    setTimeout(() => this.dismiss(id), LIFETIME_MS);
  }
}
