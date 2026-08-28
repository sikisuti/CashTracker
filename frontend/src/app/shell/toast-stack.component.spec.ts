import { TestBed } from '@angular/core/testing';
import { ToastStackComponent } from './toast-stack.component';
import { ToastService } from './toast.service';

describe('ToastStackComponent', () => {
  let service: ToastService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ToastStackComponent] }).compileComponents();
    service = TestBed.inject(ToastService);
  });

  function render() {
    const fixture = TestBed.createComponent(ToastStackComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('should draw nothing while there is nothing to say', () => {
    expect(render().nativeElement.querySelectorAll('.toast').length).toBe(0);
  });

  it('should announce toasts politely, marking the failures', () => {
    service.success('5 tranzakció importálva.');
    service.error('A fájl importálása nem sikerült.');
    const fixture = render();

    expect(fixture.nativeElement.querySelector('.toasts').getAttribute('aria-live')).toBe('polite');
    const toasts = [...fixture.nativeElement.querySelectorAll('.toast')];
    expect(
      toasts.map((toast: Element) => toast.querySelector('.text')!.textContent!.trim()),
    ).toEqual(['5 tranzakció importálva.', 'A fájl importálása nem sikerült.']);
    expect(toasts.map((toast: Element) => toast.classList.contains('error'))).toEqual([
      false,
      true,
    ]);
  });

  it('should let a toast be dismissed by hand', () => {
    service.success('5 tranzakció importálva.');
    const fixture = render();

    fixture.nativeElement.querySelector('.toast .dismiss').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('.toast').length).toBe(0);
    expect(service.toasts()).toEqual([]);
  });
});
