import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DailyBalance } from '../home/daily-balance.model';
import { toDateKey } from '../home/month.util';
import { LOCALE_PROVIDERS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { BalanceChartComponent } from './balance-chart.component';

/** Non-breaking space -- what the `hu` locale uses to group thousands. */
const NBSP = ' ';

describe('BalanceChartComponent', () => {
  let httpMock: HttpTestingController;

  const today = new Date();

  /** `offset` days from today, which is how every balance in here is dated. */
  const dayKey = (offset: number): string =>
    toDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset));

  const balanceOn = (offset: number, overrides: Partial<DailyBalance> = {}): DailyBalance => ({
    date: dayKey(offset),
    balance: 100_000 + 1000 * offset,
    balanceSetManually: false,
    predicted: offset > 0,
    reviewed: false,
    unpairedSpend: 0,
    ...overrides,
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BalanceChartComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function render(balances: DailyBalance[]): ComponentFixture<BalanceChartComponent> {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();

    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush(balances);
    fixture.detectChanges();

    return fixture;
  }

  const curves = (fixture: ComponentFixture<BalanceChartComponent>): SVGPathElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.curve'));

  const readout = (fixture: ComponentFixture<BalanceChartComponent>): HTMLElement | null =>
    fixture.nativeElement.querySelector('.readout');

  /** jsdom raises no PointerEvent, so a move is a mouse event carrying what the code reads. */
  const pointer = (type: string, x = 0): Event =>
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 0 });

  const press = (fixture: ComponentFixture<BalanceChartComponent>, key: string): void => {
    fixture.nativeElement
      .querySelector('.plot-box')
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    fixture.detectChanges();
  };

  it('should ask for a year either side of today', () => {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();

    const request = httpMock.expectOne((candidate) => candidate.url === '/api/daily-balances');
    expect(request.request.params.get('from')).toBe(
      toDateKey(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate())),
    );
    expect(request.request.params.get('to')).toBe(
      toDateKey(new Date(today.getFullYear() + 1, today.getMonth(), today.getDate())),
    );

    request.flush([]);
  });

  it('should draw what happened and what is projected as separate strokes', () => {
    const fixture = render([balanceOn(-2), balanceOn(-1), balanceOn(0), balanceOn(1)]);

    expect(curves(fixture)).toHaveLength(2);
    expect(curves(fixture)[0].classList.contains('predicted')).toBe(false);
    expect(curves(fixture)[1].classList.contains('predicted')).toBe(true);
  });

  it('should name only the kinds of day the range actually holds', () => {
    const settled = render([balanceOn(-2), balanceOn(-1)]);

    expect(settled.nativeElement.textContent).toContain('Könyvelt egyenleg');
    expect(settled.nativeElement.textContent).not.toContain('Előrejelzett egyenleg');
  });

  it('should say so rather than drawing an empty frame when nothing is stored', () => {
    const fixture = render([]);

    expect(fixture.nativeElement.querySelector('svg')).toBeNull();
    expect(fixture.nativeElement.querySelector('.empty').textContent).toContain(
      'nincs megjeleníthető napi egyenleg',
    );
  });

  it('should read the day the pointer is nearest', () => {
    const fixture = render([balanceOn(-1), balanceOn(0)]);

    // jsdom gives the box no geometry, so the pointer's own x is the one in the plot: past the
    // left gutter is the first stored day, which is a year in and the leftmost point there is.
    fixture.nativeElement.querySelector('.plot-box').dispatchEvent(pointer('pointermove', 100));
    fixture.detectChanges();

    expect(readout(fixture)!.textContent).toContain(`99${NBSP}000${NBSP}Ft`);
  });

  it('should drop the reading when the pointer leaves', () => {
    const fixture = render([balanceOn(-1), balanceOn(0)]);

    fixture.nativeElement.querySelector('.plot-box').dispatchEvent(pointer('pointermove', 100));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.plot-box').dispatchEvent(pointer('pointerleave'));
    fixture.detectChanges();

    expect(readout(fixture)).toBeNull();
  });

  it('should read the curve by keyboard, starting at today', () => {
    const fixture = render([balanceOn(-1), balanceOn(0), balanceOn(1)]);

    press(fixture, 'ArrowRight');

    expect(readout(fixture)!.textContent).toContain(`100${NBSP}000${NBSP}Ft`);

    press(fixture, 'ArrowRight');
    expect(readout(fixture)!.textContent).toContain(`101${NBSP}000${NBSP}Ft`);

    press(fixture, 'ArrowLeft');
    expect(readout(fixture)!.textContent).toContain(`100${NBSP}000${NBSP}Ft`);
  });

  it('should stop at the ends rather than coming round them', () => {
    const fixture = render([balanceOn(-1), balanceOn(0), balanceOn(1)]);

    press(fixture, 'Home');
    expect(readout(fixture)!.textContent).toContain(`99${NBSP}000${NBSP}Ft`);

    press(fixture, 'ArrowLeft');
    expect(readout(fixture)!.textContent).toContain(`99${NBSP}000${NBSP}Ft`);

    press(fixture, 'End');
    press(fixture, 'ArrowRight');
    expect(readout(fixture)!.textContent).toContain(`101${NBSP}000${NBSP}Ft`);
  });

  it('should mark a projected reading as one', () => {
    const fixture = render([balanceOn(0), balanceOn(1)]);

    press(fixture, 'End');

    expect(readout(fixture)!.textContent).toContain('előrejelzett');
  });

  it('should load again when data changes underneath it', () => {
    const fixture = render([balanceOn(0)]);

    TestBed.inject(DataRefreshService).refresh();
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === '/api/daily-balances')
      .flush([balanceOn(0), balanceOn(1)]);
    fixture.detectChanges();

    expect(curves(fixture)).toHaveLength(2);
  });

  it('should offer a retry when the balances cannot be loaded', () => {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();
    httpMock
      .expectOne((request) => request.url === '/api/daily-balances')
      .error(new ProgressEvent('error'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeTruthy();
    // Nothing is claimed about the data while the load failed -- not even that there is none.
    expect(fixture.nativeElement.querySelector('.empty')).toBeNull();

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();
    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush([balanceOn(0)]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeNull();
    expect(curves(fixture)).toHaveLength(1);
  });
});
