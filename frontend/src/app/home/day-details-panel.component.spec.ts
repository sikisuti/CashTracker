import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DayDetails } from './daily-balance.model';
import { DayDetailsPanelComponent } from './day-details-panel.component';
import { DayEntry } from './month.model';

/** Non-breaking space -- what the `hu` locale uses to group thousands. */
const NBSP = ' ';

describe('DayDetailsPanelComponent', () => {
  let httpMock: HttpTestingController;

  const key = '2026-08-19';
  const url = `/api/daily-balances/${key}`;

  const day = (hasBalance = true): DayEntry => ({
    key,
    date: new Date(2026, 7, 19),
    weekend: false,
    balance: hasBalance
      ? { date: key, balance: 4818549, balanceSetManually: false, predicted: false, reviewed: true }
      : null,
  });

  const details = (overrides: Partial<DayDetails> = {}): DayDetails => ({
    balance: day().balance!,
    transactions: [],
    corrections: [],
    ...overrides,
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DayDetailsPanelComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  /** Creates the panel for a day with a stored balance and answers its one request. */
  function render(response: DayDetails): ComponentFixture<DayDetailsPanelComponent> {
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', day());
    fixture.detectChanges();

    httpMock.expectOne(url).flush(response);
    fixture.detectChanges();

    return fixture;
  }

  const textOf = (fixture: ComponentFixture<DayDetailsPanelComponent>, selector: string): string =>
    fixture.nativeElement.querySelector(selector)!.textContent!.trim();

  it('should render in place rather than as a modal, headed with the date and weekday', () => {
    const fixture = render(details());

    expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
    expect(fixture.nativeElement.querySelector('.day-panel')).not.toBeNull();
    expect(textOf(fixture, '.panel-header h2')).toBe('2026 aug. 19');
    expect(textOf(fixture, '.panel-header .weekday')).toBe('szerda');
  });

  it('should summarise the balance with its Hungarian flags', () => {
    const fixture = render(
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: true,
          predicted: true,
          reviewed: true,
        },
      }),
    );

    expect(textOf(fixture, '.summary .balance')).toBe(`4${NBSP}818${NBSP}549${NBSP}Ft`);
    const flags = fixture.nativeElement.querySelectorAll('.summary .flag');
    expect([...flags].map((flag: Element) => flag.textContent!.trim())).toEqual([
      'becsült',
      'kézi',
      'ellenőrzött',
    ]);
  });

  it('should list the transactions of the day', () => {
    const fixture = render(
      details({
        transactions: [
          {
            id: 7,
            date: key,
            type: 'kártyás vásárlás',
            transactionDateTime: '2026-08-19T10:30:00',
            amount: -3200,
            accountNumber: '1234',
            owner: 'Bolt',
            comment: 'kenyér',
            category: 'Élelmiszer',
          },
        ],
      }),
    );

    // The category names the group heading rather than a column of its own.
    expect(textOf(fixture, '.transactions .group-heading th')).toBe('Élelmiszer');

    // One line per row: the comment is a column of its own, not a second line under the name.
    const cells = fixture.nativeElement.querySelectorAll('.transactions tbody td');
    expect(cells[0].textContent.trim()).toBe('Bolt');
    expect(cells[1].textContent.trim()).toBe('kenyér');
    expect(cells[2].textContent.trim()).toBe(`-3${NBSP}200${NBSP}Ft`);
  });

  /** The columns are too narrow for a long comment, so the whole string hangs off the title. */
  it('should keep the full comment on the title of its cell', () => {
    const fixture = render(
      details({
        transactions: [
          {
            id: 7,
            date: key,
            type: 'kártyás vásárlás',
            transactionDateTime: '2026-08-19T10:30:00',
            amount: -3200,
            accountNumber: '1234',
            owner: 'Bolt',
            comment: 'ALDI 32.SZ.2026.08.15 6207387929 ALDI 32.SZ. -ÉRINTŐ',
            category: 'Élelmiszer',
          },
        ],
      }),
    );

    const note = fixture.nativeElement.querySelector('.transactions tbody .note');
    expect(note.getAttribute('title')).toBe('ALDI 32.SZ.2026.08.15 6207387929 ALDI 32.SZ. -ÉRINTŐ');
  });

  /** With no owner the bank's own wording stands in, so the row is never left blank. */
  it('should fall back to the type of an uncategorised transaction without an owner', () => {
    const fixture = render(
      details({
        transactions: [
          {
            id: 7,
            date: key,
            type: 'átutalás',
            transactionDateTime: null,
            amount: 1000,
            accountNumber: '',
            owner: '',
            comment: '',
            category: null,
          },
        ],
      }),
    );

    expect(textOf(fixture, '.transactions tbody .what')).toBe('átutalás');
    expect(textOf(fixture, '.transactions tbody .uncategorised')).toBe('nincs kategória');
  });

  /** Grouped, not merged: two shopping trips stay two rows under one heading. */
  it('should group the transactions by category without dropping any row', () => {
    const transaction = (id: number, category: string | null, amount: number) => ({
      id,
      date: key,
      type: 'kártyás vásárlás',
      transactionDateTime: null,
      amount,
      accountNumber: '',
      owner: `Bolt ${id}`,
      comment: '',
      category,
    });

    const fixture = render(
      details({
        transactions: [
          transaction(1, 'Lakás', -50000),
          transaction(2, null, -700),
          transaction(3, 'Élelmiszer', -3200),
          transaction(4, 'Élelmiszer', -1800),
        ],
      }),
    );

    const headings = fixture.nativeElement.querySelectorAll('.transactions .group-heading th');
    expect([...headings].map((heading: Element) => heading.textContent!.trim())).toEqual([
      'Élelmiszer',
      'Lakás',
      'nincs kategória',
    ]);

    const owners = fixture.nativeElement.querySelectorAll('.transactions .owner');
    expect([...owners].map((owner: Element) => owner.textContent!.trim())).toEqual([
      'Bolt 3',
      'Bolt 4',
      'Bolt 1',
      'Bolt 2',
    ]);
  });

  it('should list the corrections of the day', () => {
    const fixture = render(
      details({
        corrections: [
          {
            id: 3,
            category: 'Élelmiszer',
            comment: 'készpénz',
            amount: -500,
            onlyMove: true,
            pairedTransactionIds: [7],
          },
        ],
      }),
    );

    expect(textOf(fixture, '.corrections .group-heading th')).toBe('Élelmiszer');

    const cells = fixture.nativeElement.querySelectorAll('.corrections tbody td');
    expect(cells[0].textContent.trim()).toBe('készpénz');
    expect(cells[2].textContent.trim()).toBe(`-500${NBSP}Ft`);

    // The badges are the row's own column, so the comment cell holds nothing but the comment.
    const flags = fixture.nativeElement.querySelectorAll('.corrections tbody .marks .flag');
    expect([...flags].map((flag: Element) => flag.textContent!.trim())).toEqual(['csak átsorolás']);
    // This day carries no transactions, so its one pairing cannot be named -- only stated.
    expect(textOf(fixture, '.corrections tbody .paired-list .paired')).toBe('párosított');
  });

  /** A correction standing on its own is the one to look at, so it is picked out of the list. */
  it('should mark only the unpaired corrections', () => {
    const correction = (id: number, pairedTransactionIds: number[]) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      pairedTransactionIds,
    });

    const fixture = render(
      details({ corrections: [correction(1, [7]), correction(2, []), correction(3, [9])] }),
    );

    const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr:not(.group-heading)');
    expect([...rows].map((row: Element) => row.classList.contains('unpaired'))).toEqual([
      false,
      true,
      false,
    ]);
  });

  describe('pairing corrections with transactions', () => {
    const correction = (id: number, pairedTransactionIds: number[] = []) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      pairedTransactionIds,
    });

    const transaction = (id: number, owner: string) => ({
      id,
      date: key,
      type: 'kártyás vásárlás',
      transactionDateTime: '2026-08-19T10:30:00',
      amount: -3200,
      accountNumber: '',
      owner,
      comment: '',
      category: 'Élelmiszer',
    });

    const openDay = (overrides: Partial<DayDetails> = {}) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
        },
        transactions: [transaction(7, 'Bolt'), transaction(9, 'Benzinkút')],
        corrections: [correction(3), correction(4, [7])],
        ...overrides,
      });

    const selects = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLSelectElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .pair'),
    ];

    const unpairButtons = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .unpair'),
    ];

    const confirmButtons = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .confirm-pair'),
    ];

    const optionValues = (select: HTMLSelectElement): string[] =>
      [...select.options].map((option) => option.value);

    /** Selects several options the way a listbox does. */
    const choose = (listbox: HTMLSelectElement, ...values: string[]): void => {
      for (const option of listbox.options) {
        option.selected = values.includes(option.value);
      }
    };

    const pairedTexts = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.corrections .paired-list .paired')].map(
        (row: Element) => row.textContent!.trim(),
      );

    /** Transaction 7 is spoken for by correction 4; transaction 9 is not. */
    const fadedOwners = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.transactions tbody tr.recategorised')].map(
        (row: Element) => row.querySelector('.owner')!.textContent!.trim(),
      );

    it('should offer a listbox only on the corrections that claim nothing yet', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll(
        '.corrections tbody tr:not(.group-heading)',
      );
      expect(rows[0].querySelector('.pair')).not.toBeNull();
      expect(rows[1].querySelector('.pair')).toBeNull();
    });

    /** A listbox, not a dropdown: several transactions are chosen before anything is stored. */
    it('should let several transactions be selected at once', () => {
      const fixture = render(openDay());

      expect(selects(fixture)[0].multiple).toBe(true);
      expect(optionValues(selects(fixture)[0])).toEqual(['7', '9']);
    });

    it('should stand as tall as the day is long, up to five rows', () => {
      const fixture = render(openDay());

      expect(selects(fixture)[0].size).toBe(2);
    });

    /** A reviewed day is settled -- its pairings are not up for editing. */
    it('should offer neither listbox nor unpair button on a reviewed day', () => {
      const fixture = render(
        openDay({
          balance: {
            date: key,
            balance: 4818549,
            balanceSetManually: false,
            predicted: false,
            reviewed: true,
          },
        }),
      );

      expect(selects(fixture)).toHaveLength(0);
      expect(unpairButtons(fixture)).toHaveLength(0);
    });

    /** Predicted days carry corrections but no transactions, so there is nothing to pair to. */
    it('should offer no listbox when the day has no transactions', () => {
      const fixture = render(openDay({ transactions: [] }));

      expect(selects(fixture)).toHaveLength(0);
    });

    it('should store nothing until the selection is confirmed', () => {
      const fixture = render(openDay());

      choose(selects(fixture)[0], '7', '9');
      selects(fixture)[0].dispatchEvent(new Event('change'));
      fixture.detectChanges();

      httpMock.expectNone(`/api/daily-balances/${key}/corrections/3/paired-transactions`);
    });

    it('should pair every selected transaction in one request', () => {
      // This day holds the one correction, so the list below is unambiguously its own.
      const fixture = render(openDay({ corrections: [correction(3)] }));

      choose(selects(fixture)[0], '7', '9');
      confirmButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(
        `/api/daily-balances/${key}/corrections/3/paired-transactions`,
      );
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ transactionIds: [7, 9] });

      request.flush(correction(3, [7, 9]));
      fixture.detectChanges();

      // Paired now: the listbox gives way to a plain list of what was chosen.
      expect(selects(fixture)[0]).toBeUndefined();
      expect(pairedTexts(fixture)).toEqual([
        `Bolt · -3${NBSP}200${NBSP}Ft`,
        `Benzinkút · -3${NBSP}200${NBSP}Ft`,
      ]);
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(0);
    });

    it('should do nothing when the button is pressed with nothing selected', () => {
      const fixture = render(openDay());

      confirmButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock.expectNone(`/api/daily-balances/${key}/corrections/3/paired-transactions`);
    });

    /** The listbox and the list it turns into must describe a transaction the same way. */
    it('should name a paired transaction the way its listbox option did', () => {
      const fixture = render(openDay());

      const offered = [...selects(fixture)[0].options].find((option) => option.value === '7')!;

      expect(pairedTexts(fixture)).toEqual([offered.textContent!.trim()]);
      expect(pairedTexts(fixture)).toEqual([`Bolt · -3${NBSP}200${NBSP}Ft`]);
    });

    /** Legacy rows can point at a transaction the day does not hold; it still gets a line. */
    it('should fall back to the bare word when the paired transaction is not the day\'s', () => {
      const fixture = render(openDay({ corrections: [correction(4, [999])] }));

      expect(pairedTexts(fixture)).toEqual(['párosított']);
      expect(fixture.nativeElement.querySelector('.corrections .paired.unnamed')).not.toBeNull();
    });

    /** The nameable ones first, in the day's order, with the stray pointer after them. */
    it('should list every pairing when only some are the day\'s', () => {
      const fixture = render(openDay({ corrections: [correction(4, [999, 7])] }));

      expect(pairedTexts(fixture)).toEqual([`Bolt · -3${NBSP}200${NBSP}Ft`, 'párosított']);
    });

    it('should fade the transactions a correction already re-categorises', () => {
      const fixture = render(openDay());

      expect(fadedOwners(fixture)).toEqual(['Bolt']);
    });

    it('should fade every transaction as soon as the selection is paired', () => {
      const fixture = render(openDay());

      choose(selects(fixture)[0], '9');
      confirmButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3/paired-transactions`)
        .flush(correction(3, [9]));
      fixture.detectChanges();

      expect(fadedOwners(fixture)).toEqual(['Bolt', 'Benzinkút']);
    });

    /** Sharing is allowed, so one transaction claimed by two corrections stays faded just once. */
    it('should fade a transaction claimed by two corrections without counting it twice', () => {
      const fixture = render(openDay({ corrections: [correction(3, [7]), correction(4, [7])] }));

      expect(fadedOwners(fixture)).toEqual(['Bolt']);
    });

    it('should offer one unpair button per paired correction, whatever it claims', () => {
      const fixture = render(openDay({ corrections: [correction(3), correction(4, [7, 9])] }));

      const rows = fixture.nativeElement.querySelectorAll(
        '.corrections tbody tr:not(.group-heading)',
      );
      expect(rows[0].querySelectorAll('.unpair')).toHaveLength(0);
      expect(rows[1].querySelectorAll('.unpair')).toHaveLength(1);
      expect(rows[1].querySelector('.unpair svg')).not.toBeNull();
    });

    /** Reachable without sight of the icon, and named for the row it clears. */
    it('should label the unpair button in Hungarian', () => {
      const fixture = render(openDay());

      expect(unpairButtons(fixture)[0].getAttribute('aria-label')).toBe(
        'Minden párosítás megszüntetése – korrekció 4',
      );
    });

    it('should release every transaction at once and bring the listbox back', () => {
      const fixture = render(openDay({ corrections: [correction(4, [7, 9])] }));

      expect(selects(fixture)).toHaveLength(0);
      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(
        `/api/daily-balances/${key}/corrections/4/paired-transactions`,
      );
      expect(request.request.method).toBe('DELETE');

      request.flush(correction(4, []));
      fixture.detectChanges();

      expect(pairedTexts(fixture)).toEqual([]);
      expect(unpairButtons(fixture)).toHaveLength(0);
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(1);
      expect(optionValues(selects(fixture)[0])).toEqual(['7', '9']);
      expect(fadedOwners(fixture)).toEqual([]);
    });

    /** Otherwise a pointer at a transaction that is not there could never be cleared. */
    it('should let an unnameable pairing be released too', () => {
      const fixture = render(openDay({ transactions: [], corrections: [correction(4, [7])] }));

      expect(unpairButtons(fixture)).toHaveLength(1);

      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/4/paired-transactions`)
        .flush(correction(4, []));
      fixture.detectChanges();

      expect(unpairButtons(fixture)).toHaveLength(0);
    });

    it('should report a failed unpairing in its own Hungarian wording', () => {
      const fixture = render(openDay());

      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/4/paired-transactions`)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.pair-error')).toBe('A párosítás megszüntetése nem sikerült.');
      // The row is untouched, so it still lists its transaction and can be tried again.
      expect(unpairButtons(fixture)).toHaveLength(1);
      expect(pairedTexts(fixture)).toEqual([`Bolt · -3${NBSP}200${NBSP}Ft`]);
    });

    it('should report a failed pairing in Hungarian and keep the selection', () => {
      const fixture = render(openDay());

      choose(selects(fixture)[0], '7', '9');
      confirmButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3/paired-transactions`)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.pair-error')).toBe('A párosítás mentése nem sikerült.');
      // Nothing was stored, so the listbox is still there with the choice still made.
      expect([...selects(fixture)[0].selectedOptions].map((option) => option.value)).toEqual([
        '7',
        '9',
      ]);
    });
  });

  it('should say in Hungarian when the day holds no transactions or corrections', () => {
    const fixture = render(details());

    const empty = fixture.nativeElement.querySelectorAll('.rows .status');
    expect([...empty].map((status: Element) => status.textContent!.trim())).toEqual([
      'Nincs korrekció ezen a napon.',
      'Nincs tranzakció ezen a napon.',
    ]);
  });

  it('should put the corrections above the transactions', () => {
    const fixture = render(details());

    const headings = fixture.nativeElement.querySelectorAll('.rows h3');
    expect([...headings].map((heading: Element) => heading.textContent!.trim())).toEqual([
      'Korrekciók',
      'Tranzakciók',
    ]);
  });

  it('should not request anything for a day the database has no row for', () => {
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', day(false));
    fixture.detectChanges();

    httpMock.expectNone(url);
    expect(textOf(fixture, '.status')).toBe('Ehhez a naphoz nincs tárolt adat.');
  });

  it('should load the new day when the selection moves', () => {
    const fixture = render(details());
    const other = '2026-08-20';

    fixture.componentRef.setInput('day', { ...day(), key: other, date: new Date(2026, 7, 20) });
    fixture.detectChanges();

    httpMock.expectOne(`/api/daily-balances/${other}`).flush(details());
    fixture.detectChanges();

    expect(textOf(fixture, '.panel-header h2')).toBe('2026 aug. 20');
  });

  /** The day entries are rebuilt whenever any balance changes -- that must not re-request. */
  it('should not reload when the same day arrives as a new object', () => {
    const fixture = render(details());

    fixture.componentRef.setInput('day', { ...day() });
    fixture.detectChanges();

    httpMock.expectNone(url);
    expect(fixture.nativeElement.querySelector('.summary')).not.toBeNull();
  });

  it('should offer a Hungarian retry when the request fails', () => {
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', day());
    fixture.detectChanges();

    httpMock.expectOne(url).flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(textOf(fixture, '.status.error')).toContain('nem sikerült');

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();

    httpMock.expectOne(url).flush(details());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeNull();
  });

  it('should report a close back to its host', () => {
    const fixture = render(details());
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);

    fixture.nativeElement.querySelector('.close').click();
    fixture.detectChanges();

    expect(closed).toHaveBeenCalled();
  });
});
