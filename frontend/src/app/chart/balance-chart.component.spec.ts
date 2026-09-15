import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DailyBalance } from '../home/daily-balance.model';
import { toDateKey } from '../home/month.util';
import { LOCALE_PROVIDERS } from '../locale';
import { Saving } from '../savings/saving.model';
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

  const saving = (overrides: Partial<Saving> = {}): Saving => ({
    id: 1,
    from: dayKey(-30),
    to: null,
    amount: 500_000,
    comment: 'Megtakarítás',
    ...overrides,
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BalanceChartComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  // The two loads are one `forkJoin`, so either failing cancels the other: a cancelled request is
  // what a failed load is expected to leave behind, not a missed answer.
  afterEach(() => httpMock.verify({ ignoreCancelled: true }));

  /** Both of the loads the chart makes, answered. Most tests are about days, not savings. */
  function answer(balances: DailyBalance[], savings: Saving[] = []): void {
    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush(balances);
    httpMock.expectOne('/api/savings').flush(savings);
  }

  function render(
    balances: DailyBalance[],
    savings: Saving[] = [],
  ): ComponentFixture<BalanceChartComponent> {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();

    answer(balances, savings);
    fixture.detectChanges();

    return fixture;
  }

  const curves = (fixture: ComponentFixture<BalanceChartComponent>): SVGPathElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.curve'));

  const savingsCurves = (fixture: ComponentFixture<BalanceChartComponent>): SVGPathElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.savings-curve'));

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

  /** One turn of the wheel over the plot; answers whether the chart took the gesture. */
  const wheel = (fixture: ComponentFixture<BalanceChartComponent>, deltaY: number): boolean => {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
    fixture.nativeElement.querySelector('.plot-box').dispatchEvent(event);
    fixture.detectChanges();

    return event.defaultPrevented;
  };

  const valueLabels = (fixture: ComponentFixture<BalanceChartComponent>): string[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.value-label')).map((label) =>
      (label as SVGTextElement).textContent!.trim(),
    );

  const thumbTop = (fixture: ComponentFixture<BalanceChartComponent>): number =>
    Number(fixture.nativeElement.querySelector('.scrollbar .thumb').getAttribute('y'));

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
    httpMock.expectOne('/api/savings').flush([]);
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

  describe('the value axis', () => {
    /** A day ahead worth 1 500 000, which opens the view on 1 200 000 .. 1 500 000. */
    const tall = (): ComponentFixture<BalanceChartComponent> =>
      render([balanceOn(0, { balance: 1_400_000 }), balanceOn(1, { balance: 1_500_000 })]);

    it('should open a margin under the lowest day still to come', () => {
      expect(valueLabels(tall())).toEqual([
        `1${NBSP}200${NBSP}000${NBSP}Ft`,
        `1${NBSP}300${NBSP}000${NBSP}Ft`,
        `1${NBSP}400${NBSP}000${NBSP}Ft`,
        `1${NBSP}500${NBSP}000${NBSP}Ft`,
      ]);
    });

    it('should scroll down to nought and no further', () => {
      const fixture = tall();

      expect(wheel(fixture, 4000)).toBe(true);
      // The lines run up the axis, so the first of them is the foot of the shown band.
      expect(valueLabels(fixture)[0]).toBe(`0${NBSP}Ft`);
      // Nought is the floor: the wheel has nothing left to take, so the page may have the gesture.
      expect(wheel(fixture, 4000)).toBe(false);
      expect(valueLabels(fixture).at(-1)).toBe(`300${NBSP}000${NBSP}Ft`);
    });

    it('should not scroll above the band it opened on', () => {
      const fixture = tall();
      const before = valueLabels(fixture);

      expect(wheel(fixture, -4000)).toBe(false);
      expect(valueLabels(fixture)).toEqual(before);
    });

    it('should move the view by a gridline on the up and down arrows', () => {
      const fixture = tall();

      press(fixture, 'ArrowDown');

      expect(valueLabels(fixture)[0]).toBe(`1${NBSP}100${NBSP}000${NBSP}Ft`);

      press(fixture, 'ArrowUp');

      expect(valueLabels(fixture)[0]).toBe(`1${NBSP}200${NBSP}000${NBSP}Ft`);
    });

    it('should say where the shown band sits in what can be scrolled to', () => {
      const fixture = tall();
      const top = thumbTop(fixture);

      wheel(fixture, 4000);

      expect(thumbTop(fixture)).toBeGreaterThan(top);
    });

    /** A view that already reaches under nought has the whole axis on show. */
    it('should offer no scroll bar where there is nothing to scroll', () => {
      const fixture = render([balanceOn(0), balanceOn(1)]);

      expect(fixture.nativeElement.querySelector('.scrollbar')).toBeNull();
      expect(wheel(fixture, 4000)).toBe(false);
    });
  });

  it('should load again when data changes underneath it', () => {
    const fixture = render([balanceOn(0)]);

    TestBed.inject(DataRefreshService).refresh();
    fixture.detectChanges();

    answer([balanceOn(0), balanceOn(1)]);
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
    // The first load's savings request was cancelled when its sibling failed, and stays on the
    // books beside the retry's own; the retry's is the later of the two.
    const savings = httpMock.match('/api/savings');
    savings[savings.length - 1].flush([]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeNull();
    expect(curves(fixture)).toHaveLength(1);
  });
  it('should ask for the savings alongside the balances', () => {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();

    httpMock.expectOne('/api/savings').flush([]);
    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush([]);
  });

  it('should add the savings held that day to the balance it draws', () => {
    const fixture = render([balanceOn(0)], [saving({ from: dayKey(-10), to: null })]);

    press(fixture, 'End');

    // 100 000 stored, 500 000 put by.
    expect(readout(fixture)!.textContent).toContain(`600${NBSP}000${NBSP}Ft`);
  });

  it('should leave a day no saving covers as the account alone', () => {
    const fixture = render([balanceOn(0)], [saving({ from: dayKey(-10), to: dayKey(-1) })]);

    press(fixture, 'End');

    expect(readout(fixture)!.textContent).toContain(`100${NBSP}000${NBSP}Ft`);
  });

  it('should draw the savings as a line of their own, and name it', () => {
    const fixture = render(
      [balanceOn(-1), balanceOn(0)],
      [saving({ from: dayKey(-10), to: null })],
    );

    expect(savingsCurves(fixture)).toHaveLength(1);
    expect(fixture.nativeElement.textContent).toContain('Megtakarítás');
  });

  it('should draw no savings line, and name none, where nothing was put by', () => {
    const fixture = render([balanceOn(-1), balanceOn(0)]);

    expect(savingsCurves(fixture)).toHaveLength(0);
    expect(fixture.nativeElement.textContent).not.toContain('Megtakarítás');
  });

  /** The balance is the sum; the reading says how much of it is money the account never held. */
  it('should read both figures at once', () => {
    const fixture = render([balanceOn(0)], [saving({ from: dayKey(-10), to: null })]);

    press(fixture, 'End');

    expect(readout(fixture)!.textContent).toContain(`600${NBSP}000${NBSP}Ft`);
    expect(readout(fixture)!.querySelector('.saved')!.textContent).toContain(
      `500${NBSP}000${NBSP}Ft`,
    );
  });

  it('should fail the load when the savings cannot be read', () => {
    const fixture = TestBed.createComponent(BalanceChartComponent);
    fixture.detectChanges();
    httpMock.expectOne('/api/savings').error(new ProgressEvent('error'));
    fixture.detectChanges();

    // A curve missing its savings is not a smaller answer but a different one, so nothing is drawn.
    expect(fixture.nativeElement.querySelector('.status.error')).toBeTruthy();
    expect(curves(fixture)).toHaveLength(0);
  });
});
