import { Component, inject } from '@angular/core';
import { ToastService } from './toast.service';

/**
 * Draws whatever the {@link ToastService} is holding, over the bottom-right of the shell. Lives in
 * the app shell rather than in any page, so a message raised on one screen survives navigating
 * away from it.
 */
@Component({
  selector: 'app-toast-stack',
  templateUrl: './toast-stack.component.html',
  styleUrl: './toast-stack.component.css',
})
export class ToastStackComponent {
  private readonly service = inject(ToastService);

  protected readonly toasts = this.service.toasts;

  protected dismiss(id: number): void {
    this.service.dismiss(id);
  }
}
