import { TestBed } from '@angular/core/testing';
import { ToastService } from './toast.service';

describe('ToastService', () => {
  let service: ToastService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({});
    service = TestBed.inject(ToastService);
  });

  afterEach(() => vi.useRealTimers());

  it('should hold what it is given, newest last', () => {
    service.success('kész');
    service.error('nem sikerült');

    expect(service.toasts().map((toast) => [toast.text, toast.tone])).toEqual([
      ['kész', 'success'],
      ['nem sikerült', 'error'],
    ]);
  });

  it('should take a toast off by itself', () => {
    service.success('kész');

    vi.advanceTimersByTime(6000);

    expect(service.toasts()).toEqual([]);
  });

  it('should drop only the toast whose time is up', () => {
    service.success('első');
    vi.advanceTimersByTime(3000);
    service.success('második');

    vi.advanceTimersByTime(3000);

    expect(service.toasts().map((toast) => toast.text)).toEqual(['második']);
  });

  it('should drop one on request, leaving the rest', () => {
    service.success('első');
    service.success('második');

    service.dismiss(service.toasts()[0].id);

    expect(service.toasts().map((toast) => toast.text)).toEqual(['második']);
  });
});
