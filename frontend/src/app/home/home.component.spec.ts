import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { CorrectionDragService } from './correction-drag.service';
import { DailyBalance } from './daily-balance.model';
import { HomeComponent } from './home.component';
import { toDateKey } from './month.util';

/** Non-breaking space -- what the `hu` locale uses to group thousands. */
const NBSP = ' ';

describe('HomeComponent', () => {
  let httpMock: HttpTestingController;

  const today = new Date();
  const monthKey = toDateKey(today).slice(0, 7);
  const daysThisMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();

  /** The range nobody has touched the pickers on: current month - 2 through current month + 1. */
  const defaultFrom = new Date(today.getFullYear(), today.getMonth() - 2, 1);
  const defaultTo = new Date(today.getFullYear(), today.getMonth() + 2, 0);
  const monthValue = (offset: number): string =>
    toDateKey(new Date(today.getFullYear(), today.getMonth() + offset, 1)).slice(0, 7);

  const balanceOn = (day: number, overrides: Partial<DailyBalance> = {}): DailyBalance => ({
    date: toDateKey(new Date(today.getFullYear(), today.getMonth(), day)),
    balance: 1000 * day,
    balanceSetManually: false,
    predicted: false,
    reviewed: false,
    unpairedSpend: -100 * day,
    ...overrides,
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  /** Creates the component, answers its one request, and returns the rendered fixture. */
  function render(balances: DailyBalance[]) {
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush(balances);
    fixture.detectChanges();

    return fixture;
  }

  const textOf = (fixture: { nativeElement: Element }, selector: string): string =>
    fixture.nativeElement.querySelector(selector)!.textContent!.trim();

  /**
   * Answers the quiet read of the range that follows every write made from this page. Each of them
   * has the server work out the balance of every projected day again, so the whole list is behind
   * and not only the row the write was made on.
   */
  function flushReload(
    fixture: ComponentFixture<HomeComponent>,
    balances: DailyBalance[] = [],
  ): void {
    httpMock.expectOne((request) => request.url === '/api/daily-balances').flush(balances);
    fixture.detectChanges();
  }

  it('should read the balances again when the app is told data changed', () => {
    const fixture = render([balanceOn(1)]);

    TestBed.inject(DataRefreshService).refresh();
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.url === '/api/daily-balances')
      .flush([balanceOn(1, { balance: 999 })]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('999');
  });

  it('should open on the two months before the current one and the one after it', () => {
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    const request = httpMock.expectOne((r) => r.url === '/api/daily-balances');

    expect(request.request.params.get('from')).toBe(toDateKey(defaultFrom));
    expect(request.request.params.get('to')).toBe(toDateKey(defaultTo));

    request.flush([]);
  });

  it('should list the four default months with the current one third', () => {
    const fixture = render([]);

    const months = fixture.nativeElement.querySelectorAll('.month');
    expect(months.length).toBe(4);
    expect(months[2].classList.contains('current')).toBe(true);
  });

  it('should render the months as an unnumbered list', () => {
    const fixture = render([]);

    expect(fixture.nativeElement.querySelector('.month-list').tagName).toBe('UL');
  });

  it('should expand the current month by default', () => {
    const fixture = render([]);

    const expanded = fixture.nativeElement.querySelectorAll('.month-header[aria-expanded="true"]');
    expect(expanded.length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('.day-list .day').length).toBe(daysThisMonth);
  });

  it('should label the covered range as "yyyy MMM dd" in Hungarian', () => {
    const fixture = render([]);

    const months = [
      'jan.',
      'febr.',
      'márc.',
      'ápr.',
      'máj.',
      'jún.',
      'júl.',
      'aug.',
      'szept.',
      'okt.',
      'nov.',
      'dec.',
    ];
    const format = (date: Date) =>
      `${date.getFullYear()} ${months[date.getMonth()]} ${String(date.getDate()).padStart(2, '0')}`;
    expect(textOf(fixture, '.page-title p')).toBe(`${format(defaultFrom)} – ${format(defaultTo)}`);
  });

  it('should head each month with the Hungarian month name', () => {
    const fixture = render([]);

    expect(textOf(fixture, '.month.current .month-name')).toMatch(
      /^\d{4} (január|február|március|április|május|június|július|augusztus|szeptember|október|november|december)$/,
    );
  });

  it('should group thousands with a space and put Ft after the amount', () => {
    const fixture = render([balanceOn(1, { balance: 4818549 })]);

    expect(textOf(fixture, '.day-list .day .balance')).toBe(`4${NBSP}818${NBSP}549${NBSP}Ft`);
  });

  it('should mark days the database has no row for', () => {
    const fixture = render([balanceOn(1)]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[1].classList.contains('empty')).toBe(true);
    expect(days[1].querySelector('.balance').textContent).toContain('—');
  });

  it('should lay a day row out as date, balance, reviewed checkbox, spend and details button', () => {
    const fixture = render([balanceOn(1)]);

    const columns = fixture.nativeElement.querySelector('.day-list .day').children;
    expect([...columns].map((column: Element) => column.className)).toEqual([
      'date',
      'balance',
      'review',
      'spend',
      'details',
    ]);
  });

  it('should show what a reviewed day cost that no correction accounts for', () => {
    const fixture = render([balanceOn(1, { reviewed: true, unpairedSpend: -2538 })]);

    const spend = fixture.nativeElement.querySelector('.day-list .day .spend');
    expect(spend.textContent.trim()).toBe(`-2${NBSP}538${NBSP}Ft`);
    expect(spend.getAttribute('title')).toBe('Korrekcióval nem fedett költés');
  });

  it('should say the spend of a settled day nobody has reviewed includes the forecast', () => {
    const fixture = render([balanceOn(1, { reviewed: false, unpairedSpend: -12538 })]);

    const spend = fixture.nativeElement.querySelector('.day-list .day .spend');
    expect(spend.classList.contains('predicted')).toBe(false);
    expect(spend.getAttribute('title')).toBe(
      'Korrekcióval nem fedett költés és az előrejelzett napi költés, amíg a nap nincs ellenőrizve',
    );
  });

  it('should mark the spend of a predicted day as the projection it is', () => {
    const fixture = render([balanceOn(1, { predicted: true, unpairedSpend: -4107 })]);

    const spend = fixture.nativeElement.querySelector('.day-list .day .spend');
    expect(spend.classList.contains('predicted')).toBe(true);
    expect(spend.getAttribute('title')).toBe('Előrejelzett napi költés');
  });

  it('should dash a day that spent nothing rather than writing out a zero', () => {
    const fixture = render([balanceOn(1, { unpairedSpend: 0 })]);

    const spend = fixture.nativeElement.querySelector('.day-list .day .spend');
    expect(spend.textContent.trim()).toBe('—');
    expect(spend.classList.contains('none')).toBe(true);
  });

  it('should dash the spend of a day the database has no row for', () => {
    const fixture = render([balanceOn(1)]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[1].querySelector('.spend').textContent.trim()).toBe('—');
  });

  it('should date a day row in full, without the weekday', () => {
    const fixture = render([balanceOn(1)]);

    const months = [
      'jan.',
      'febr.',
      'márc.',
      'ápr.',
      'máj.',
      'jún.',
      'júl.',
      'aug.',
      'szept.',
      'okt.',
      'nov.',
      'dec.',
    ];
    expect(textOf(fixture, '.day-list .day .date')).toBe(
      `${today.getFullYear()} ${months[today.getMonth()]} 01`,
    );
  });

  it('should show the reviewed flag as a checkbox rather than a label', () => {
    const fixture = render([balanceOn(1, { reviewed: true }), balanceOn(2, { reviewed: false })]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[0].querySelector('.review').checked).toBe(true);
    expect(days[1].querySelector('.review').checked).toBe(false);
    expect(fixture.nativeElement.querySelector('.day-list .day .flag')).toBeNull();
  });

  it('should shade weekends and reviewed days', () => {
    // Any Saturday past the 1st, so it cannot collide with the reviewed day below.
    const saturday = [...Array(daysThisMonth).keys()]
      .map((index) => index + 1)
      .find(
        (day) => day > 1 && new Date(today.getFullYear(), today.getMonth(), day).getDay() === 6,
      )!;
    const fixture = render([balanceOn(1, { reviewed: true }), balanceOn(saturday)]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[0].classList.contains('reviewed')).toBe(true);
    expect(days[saturday - 1].classList.contains('weekend')).toBe(true);
    expect(days[saturday - 1].classList.contains('reviewed')).toBe(false);
  });

  it('should only show the checkbox on days with a settled balance', () => {
    const fixture = render([balanceOn(1), balanceOn(2, { predicted: true })]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    const hidden = (index: number) =>
      days[index].querySelector('.review').classList.contains('hidden');

    expect(hidden(0)).toBe(false); // stored and settled
    expect(hidden(1)).toBe(true); // predicted
    expect(hidden(2)).toBe(true); // no row at all
  });

  it('should keep the columns aligned on a day whose checkbox is hidden', () => {
    const fixture = render([balanceOn(1), balanceOn(2, { predicted: true })]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect([...days[1].children].map((column: Element) => column.tagName)).toEqual(
      [...days[0].children].map((column: Element) => column.tagName),
    );
  });

  it('should not offer to review a day the database has no row for', () => {
    const fixture = render([balanceOn(1)]);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[0].querySelector('.review').disabled).toBe(false);
    expect(days[1].querySelector('.review').disabled).toBe(true);
  });

  it('should patch the day when its checkbox is ticked', () => {
    const fixture = render([balanceOn(1)]);

    const checkbox: HTMLInputElement =
      fixture.nativeElement.querySelector('.day-list .day .review');
    checkbox.click();
    fixture.detectChanges();

    const request = httpMock.expectOne(`/api/daily-balances/${balanceOn(1).date}`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ reviewed: true });

    request.flush(balanceOn(1, { reviewed: true }));
    fixture.detectChanges();
    flushReload(fixture, [balanceOn(1, { reviewed: true })]);

    expect(fixture.nativeElement.querySelector('.day-list .day .review').checked).toBe(true);
  });

  /**
   * A tick is what lets the week ending on that day be sampled as history, so the server works
   * every projected day's balance out again -- the figures further down the list move with it.
   */
  it('should read the balances again when a day is ticked reviewed', () => {
    const fixture = render([balanceOn(1), balanceOn(2, { predicted: true })]);

    fixture.nativeElement.querySelector('.day-list .day .review').click();
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.method === 'PATCH')
      .flush(balanceOn(1, { reviewed: true }));
    fixture.detectChanges();

    flushReload(fixture, [
      balanceOn(1, { reviewed: true }),
      balanceOn(2, { predicted: true, balance: 987000 }),
    ]);

    expect(fixture.nativeElement.textContent).toContain(`987${NBSP}000`);
  });

  /** Nothing was written, so there is nothing to read back. */
  it('should not read the balances again when the tick does not land', () => {
    const fixture = render([balanceOn(1)]);

    fixture.nativeElement.querySelector('.day-list .day .review').click();
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.method === 'PATCH')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    httpMock.expectNone((request) => request.url === '/api/daily-balances');
  });

  it('should untick the checkbox again and say so when the patch fails', () => {
    const fixture = render([balanceOn(1)]);

    fixture.nativeElement.querySelector('.day-list .day .review').click();
    fixture.detectChanges();

    httpMock
      .expectOne(`/api/daily-balances/${balanceOn(1).date}`)
      .flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.day-list .day .review').checked).toBe(false);
    expect(textOf(fixture, '.review-error')).toContain('nem sikerült');
  });

  /** Selects the first day of the month and answers the requests the panel then makes. */
  function openFirstDay(fixture: ComponentFixture<HomeComponent>): void {
    fixture.nativeElement.querySelector('.day-list .day .details').click();
    fixture.detectChanges();

    // The panel reads the categories its transaction pickers offer as soon as it is drawn.
    httpMock.expectOne('/api/categories').flush([]);
    httpMock.expectOne(`/api/daily-balances/${balanceOn(1).date}`).flush({
      balance: balanceOn(1),
      transactions: [],
      corrections: [],
    });
    fixture.detectChanges();
  }

  it('should invite the user to pick a day while nothing is selected', () => {
    const fixture = render([balanceOn(1)]);

    expect(fixture.nativeElement.querySelector('.day-panel')).toBeNull();
    expect(textOf(fixture, '.detail-placeholder')).toContain('nyílra');
  });

  it('should show the day details beside the list, not in a modal', () => {
    const fixture = render([balanceOn(1)]);

    openFirstDay(fixture);

    expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
    // The panel sits inside the layout's own column, not over the list.
    expect(fixture.nativeElement.querySelector('.layout .detail-column .day-panel')).not.toBeNull();
    expect(textOf(fixture, '.detail-column .panel-header h2')).toContain('01');
  });

  it('should mark the row the details were opened from', () => {
    const fixture = render([balanceOn(1), balanceOn(2)]);

    openFirstDay(fixture);

    const days = fixture.nativeElement.querySelectorAll('.day-list .day');
    expect(days[0].classList.contains('selected')).toBe(true);
    expect(days[0].getAttribute('data-day')).toBe(balanceOn(1).date);
    expect(days[1].classList.contains('selected')).toBe(false);
  });

  /**
   * The panel stays on the day but reads it again: settling the day changes which edits it may
   * offer, and the rows on screen were drawn for a day that still took them.
   */
  it('should read the open day again when it is reviewed', () => {
    const fixture = render([balanceOn(1)]);

    openFirstDay(fixture);

    fixture.nativeElement.querySelector('.day-list .day .review').click();
    fixture.detectChanges();

    httpMock
      .expectOne((request) => request.method === 'PATCH')
      .flush(balanceOn(1, { reviewed: true }));
    fixture.detectChanges();

    httpMock.expectOne(`/api/daily-balances/${balanceOn(1).date}`).flush({
      balance: balanceOn(1, { reviewed: true }),
      transactions: [],
      corrections: [],
    });
    fixture.detectChanges();
    flushReload(fixture, [balanceOn(1, { reviewed: true })]);

    expect(fixture.nativeElement.querySelector('.day-panel')).not.toBeNull();
    // A settled day takes no correction, so the button the open day offered is gone with the tick.
    expect(fixture.nativeElement.querySelector('.day-panel .add-correction')).toBeNull();
  });

  /** The refresh is not a one-off: every tick after the first has to read the day again too. */
  it('should read it again on every toggle, not only the first', () => {
    const fixture = render([balanceOn(1)]);

    openFirstDay(fixture);

    for (const reviewed of [true, false, true]) {
      fixture.nativeElement.querySelector('.day-list .day .review').click();
      fixture.detectChanges();

      httpMock.expectOne((request) => request.method === 'PATCH').flush(balanceOn(1, { reviewed }));
      fixture.detectChanges();

      httpMock.expectOne(`/api/daily-balances/${balanceOn(1).date}`).flush({
        balance: balanceOn(1, { reviewed }),
        transactions: [],
        corrections: [],
      });
      fixture.detectChanges();
      flushReload(fixture, [balanceOn(1, { reviewed })]);

      expect(!!fixture.nativeElement.querySelector('.day-panel .add-correction')).toBe(!reviewed);
    }
  });

  /**
   * A correction written, edited, moved or deleted in the panel moves this day's balance and every
   * projected day's after it, so the panel says as much and the list reads its figures again.
   */
  it('should read the balances again when the panel says a correction moved them', () => {
    const fixture = render([balanceOn(1), balanceOn(2, { predicted: true })]);
    openFirstDay(fixture);

    fixture.debugElement
      .query((node) => node.name === 'app-day-details-panel')
      .componentInstance.balancesChanged.emit();
    fixture.detectChanges();

    flushReload(fixture, [balanceOn(1), balanceOn(2, { predicted: true, balance: 654000 })]);

    expect(fixture.nativeElement.textContent).toContain(`654${NBSP}000`);
  });

  it('should close the panel and go back to the placeholder', () => {
    const fixture = render([balanceOn(1)]);

    openFirstDay(fixture);

    fixture.nativeElement.querySelector('.day-panel .close').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.day-panel')).toBeNull();
    expect(fixture.nativeElement.querySelector('.detail-placeholder')).not.toBeNull();
  });

  it('should not ask for details of a day the database has no row for', () => {
    const fixture = render([balanceOn(1)]);

    fixture.nativeElement.querySelectorAll('.day-list .day .details')[1].click();
    fixture.detectChanges();

    httpMock.expectOne('/api/categories').flush([]);

    expect(textOf(fixture, '.day-panel .status')).toBe('Ehhez a naphoz nincs tárolt adat.');
  });

  it('should summarise each month with its opening balance and no day count', () => {
    const fixture = render([balanceOn(1, { balance: 777000 }), balanceOn(2)]);

    const header = fixture.nativeElement.querySelector('.month.current .month-header');
    expect(header.querySelector('.balance').textContent.trim()).toBe(`777${NBSP}000${NBSP}Ft`);
    expect(header.textContent).not.toMatch(/\d+\s*\/\s*\d+/);
    expect(header.querySelector('.no-data')).toBeNull();
  });

  it('should say so in Hungarian when a month holds no data', () => {
    const fixture = render([]);

    expect(textOf(fixture, '.month .month-header .no-data')).toBe('nincs adat');
  });

  it('should collapse and re-expand a month on click', () => {
    const fixture = render([]);

    const header: HTMLButtonElement = fixture.nativeElement.querySelector(
      `.month-header[aria-controls="days-${monthKey}"]`,
    );

    header.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.day-list').length).toBe(0);

    header.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.day-list').length).toBe(1);
  });

  it('should allow several months to be open at once', () => {
    const fixture = render([]);

    const collapsed: HTMLButtonElement = fixture.nativeElement.querySelector(
      '.month-header[aria-expanded="false"]',
    );
    collapsed.click();
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelectorAll('.month-header[aria-expanded="true"]').length,
    ).toBe(2);
  });

  it('should offer a Hungarian retry when the request fails', () => {
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();

    httpMock
      .expectOne((r) => r.url === '/api/daily-balances')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(textOf(fixture, '.status.error')).toContain('nem sikerült');
    expect(textOf(fixture, '.retry')).toBe('Újrapróbálkozás');

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();

    httpMock.expectOne((r) => r.url === '/api/daily-balances').flush([]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeNull();
  });

  describe('picking the months on show', () => {
    const pickerOf = (fixture: ComponentFixture<HomeComponent>, which: 0 | 1): HTMLInputElement =>
      fixture.nativeElement.querySelectorAll('.range-picker input[type="month"]')[which];

    /** Types a month into one of the pickers, as choosing one in the browser does. */
    const pick = (fixture: ComponentFixture<HomeComponent>, which: 0 | 1, value: string): void => {
      const input = pickerOf(fixture, which);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };

    const applyButton = (fixture: ComponentFixture<HomeComponent>): HTMLButtonElement =>
      fixture.nativeElement.querySelector('.range-picker .apply');

    const apply = (fixture: ComponentFixture<HomeComponent>): void => {
      applyButton(fixture).click();
      fixture.detectChanges();
    };

    it('should seed the pickers with the default range', () => {
      const fixture = render([]);

      expect(pickerOf(fixture, 0).value).toBe(monthValue(-2));
      expect(pickerOf(fixture, 1).value).toBe(monthValue(1));
    });

    it('should leave the list alone until the range is applied', () => {
      const fixture = render([]);

      pick(fixture, 0, monthValue(0));

      expect(fixture.nativeElement.querySelectorAll('.month').length).toBe(4);
      httpMock.expectNone((request) => request.url === '/api/daily-balances');
    });

    it('should ask for the picked range and show exactly its months', () => {
      const fixture = render([]);

      pick(fixture, 0, monthValue(0));
      pick(fixture, 1, monthValue(0));
      apply(fixture);

      const request = httpMock.expectOne((r) => r.url === '/api/daily-balances');
      expect(request.request.params.get('from')).toBe(
        toDateKey(new Date(today.getFullYear(), today.getMonth(), 1)),
      );
      expect(request.request.params.get('to')).toBe(
        toDateKey(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
      );

      request.flush([]);
      fixture.detectChanges();

      const months = fixture.nativeElement.querySelectorAll('.month');
      expect(months.length).toBe(1);
      expect(months[0].classList.contains('current')).toBe(true);
    });

    /** The opening month's first day through the closing month's last, which the header names. */
    it('should cover whole months, however the range was picked', () => {
      const fixture = render([]);

      pick(fixture, 0, '2026-02');
      pick(fixture, 1, '2026-04');
      apply(fixture);

      const request = httpMock.expectOne((r) => r.url === '/api/daily-balances');
      expect(request.request.params.get('from')).toBe('2026-02-01');
      expect(request.request.params.get('to')).toBe('2026-04-30');

      request.flush([]);
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelectorAll('.month').length).toBe(3);
    });

    it('should refuse a range that ends before it starts, saying so in Hungarian', () => {
      const fixture = render([]);

      pick(fixture, 1, monthValue(-3));

      expect(applyButton(fixture).disabled).toBe(true);
      expect(textOf(fixture, '.range-error')).toBe('A záró hónap nem lehet korábbi a kezdőnél.');

      apply(fixture);
      httpMock.expectNone((request) => request.url === '/api/daily-balances');
    });

    it('should refuse an emptied picker', () => {
      const fixture = render([]);

      pick(fixture, 0, '');

      expect(applyButton(fixture).disabled).toBe(true);
      expect(textOf(fixture, '.range-error')).toBe('Adj meg kezdő és záró hónapot.');
    });

    it('should refuse a range too wide to draw', () => {
      const fixture = render([]);

      pick(fixture, 0, '2000-01');
      pick(fixture, 1, '2099-12');

      expect(applyButton(fixture).disabled).toBe(true);
      expect(textOf(fixture, '.range-error')).toContain('legfeljebb 120 hónap');
    });

    it('should not read the balances again for the range already on show', () => {
      const fixture = render([]);

      apply(fixture);

      httpMock.expectNone((request) => request.url === '/api/daily-balances');
    });
  });

  describe('dropping a correction on a day', () => {
    /** The day the correction is dragged out of; every drop below lands on another one. */
    const from = balanceOn(1);

    const dragCorrection = (fixture: ComponentFixture<HomeComponent>): void => {
      TestBed.inject(CorrectionDragService).start({
        id: 3,
        fromKey: from.date,
        comment: 'készpénz',
      });
      // Lets the effect that watches the gesture attach its listeners.
      fixture.detectChanges();
    };

    const rowOf = (fixture: ComponentFixture<HomeComponent>, day: number): HTMLElement =>
      fixture.nativeElement.querySelectorAll('.day-list .day')[day - 1];

    /** jsdom raises no PointerEvent, so a press is a mouse event carrying what the code reads. */
    const pointer = (type: string, x = 0, y = 0): Event =>
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });

    /** Carries the pointer over a day, as crossing into that row does. */
    const over = (fixture: ComponentFixture<HomeComponent>, day: number): void => {
      rowOf(fixture, day).dispatchEvent(pointer('pointerenter'));
      fixture.detectChanges();
    };

    /** Carries the correction over a day and lets it go there. */
    const dropOn = (fixture: ComponentFixture<HomeComponent>, day: number): void => {
      over(fixture, day);
      rowOf(fixture, day).dispatchEvent(pointer('pointerup'));
      fixture.detectChanges();
    };

    const isDropTarget = (fixture: ComponentFixture<HomeComponent>, day: number): boolean =>
      rowOf(fixture, day).classList.contains('drop-target');

    it('should take a correction on a stored day that is still open', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);

      over(fixture, 2);

      expect(rowOf(fixture, 2).classList.contains('droppable')).toBe(true);
      expect(isDropTarget(fixture, 2)).toBe(true);
    });

    it('should refuse the day the correction already sits on', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);

      over(fixture, 1);

      expect(rowOf(fixture, 1).classList.contains('droppable')).toBe(false);
      expect(isDropTarget(fixture, 1)).toBe(false);
    });

    /** A settled day takes no edit to its corrections, and a day with no row has none to take. */
    it('should refuse a reviewed day and a day the database has no row for', () => {
      const fixture = render([from, balanceOn(2, { reviewed: true })]);
      dragCorrection(fixture);

      over(fixture, 2);
      over(fixture, 3);

      expect(isDropTarget(fixture, 2)).toBe(false);
      expect(isDropTarget(fixture, 3)).toBe(false);
    });

    it('should mark nothing droppable while no correction is being dragged', () => {
      const fixture = render([from, balanceOn(2)]);

      over(fixture, 2);

      expect(fixture.nativeElement.querySelectorAll('.day-list .day.droppable')).toHaveLength(0);
      expect(isDropTarget(fixture, 2)).toBe(false);
    });

    /** Let go anywhere but on a day: the gesture is over and nothing has moved. */
    it('should end the gesture when the pointer is released off the list', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);
      over(fixture, 2);

      window.dispatchEvent(pointer('pointerup'));
      fixture.detectChanges();

      expect(TestBed.inject(CorrectionDragService).dragged()).toBeNull();
      expect(isDropTarget(fixture, 2)).toBe(false);
      httpMock.expectNone(`/api/daily-balances/${from.date}/corrections/3/day`);
    });

    it('should abandon the move on Escape', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);
      over(fixture, 2);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();

      expect(TestBed.inject(CorrectionDragService).dragged()).toBeNull();
      httpMock.expectNone(`/api/daily-balances/${from.date}/corrections/3/day`);
    });

    /** With no drag image to carry it, this label is what says which row is in hand. */
    it('should name the travelling correction under the pointer', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);

      expect(textOf(fixture, '.drag-ghost')).toBe('készpénz');

      window.dispatchEvent(pointer('pointerup'));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.drag-ghost')).toBeNull();
    });

    it('should file the correction under the day it was dropped on', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);

      dropOn(fixture, 2);

      const request = httpMock.expectOne(`/api/daily-balances/${from.date}/corrections/3/day`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ date: balanceOn(2).date });
    });

    /** The panel showing the day it left reads this, and only then stops listing the row. */
    it('should report the move only once it is stored', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);
      dropOn(fixture, 2);

      const drag = TestBed.inject(CorrectionDragService);
      expect(drag.movedAway()).toBeNull();

      httpMock.expectOne(`/api/daily-balances/${from.date}/corrections/3/day`).flush({
        id: 3,
        category: 'Élelmiszer',
        comment: 'készpénz',
        amount: -500,
        onlyMove: false,
        generated: false,
        pairedTransactionIds: [],
      });
      fixture.detectChanges();

      expect(drag.movedAway()).toEqual({ id: 3, fromKey: from.date, comment: 'készpénz' });
      // The gesture is over as soon as the row was let go, whatever the answer turns out to be.
      expect(drag.dragged()).toBeNull();

      // The correction counts against another day now, and every projected day after either of
      // them has been worked out again.
      flushReload(fixture, [from, balanceOn(2)]);
    });

    it('should say so in Hungarian when the move fails, leaving the correction where it is', () => {
      const fixture = render([from, balanceOn(2)]);
      dragCorrection(fixture);
      dropOn(fixture, 2);

      httpMock
        .expectOne(`/api/daily-balances/${from.date}/corrections/3/day`)
        .flush('boom', { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(textOf(fixture, '.move-error')).toContain('nem sikerült');
      expect(TestBed.inject(CorrectionDragService).movedAway()).toBeNull();
    });

    it('should store nothing when the row is dropped on a day that refuses it', () => {
      const fixture = render([from, balanceOn(2, { reviewed: true })]);
      dragCorrection(fixture);

      dropOn(fixture, 2);

      httpMock.expectNone(`/api/daily-balances/${from.date}/corrections/3/day`);
    });
  });
});
