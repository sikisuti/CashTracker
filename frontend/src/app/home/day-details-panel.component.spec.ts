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
            pairedTransactionId: 7,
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
    expect([...flags].map((flag: Element) => flag.textContent!.trim())).toEqual([
      'csak átsorolás',
      'párosított',
    ]);
  });

  /** A correction standing on its own is the one to look at, so it is picked out of the list. */
  it('should mark only the unpaired corrections', () => {
    const correction = (id: number, pairedTransactionId: number | null) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      pairedTransactionId,
    });

    const fixture = render(
      details({ corrections: [correction(1, 7), correction(2, null), correction(3, 9)] }),
    );

    const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr:not(.group-heading)');
    expect([...rows].map((row: Element) => row.classList.contains('unpaired'))).toEqual([
      false,
      true,
      false,
    ]);
  });

  describe('pairing an unpaired correction', () => {
    const correction = (id: number, pairedTransactionId: number | null = null) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      pairedTransactionId,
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
        balance: { date: key, balance: 4818549, balanceSetManually: false, predicted: false, reviewed: false },
        transactions: [transaction(7, 'Bolt'), transaction(9, 'Benzinkút')],
        corrections: [correction(3), correction(4, 7)],
        ...overrides,
      });

    const selects = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLSelectElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .pair'),
    ];

    it('should offer the dropdown on the unpaired correction only', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll(
        '.corrections tbody tr:not(.group-heading)',
      );
      expect(rows).toHaveLength(2);
      expect(rows[0].querySelector('.pair')).not.toBeNull();
      expect(rows[1].querySelector('.pair')).toBeNull();
    });

    it('should list the transactions of the day under a Hungarian placeholder', () => {
      const fixture = render(openDay());

      const options = [...selects(fixture)[0].options].map((option) => option.textContent!.trim());
      expect(options[0]).toBe('Párosítás…');
      expect(options[1]).toContain('Bolt');
      expect(options[1]).not.toContain('10:30');
      expect(options[2]).toContain('Benzinkút');
      expect([...selects(fixture)[0].options].map((option) => option.value)).toEqual(['', '7', '9']);
    });

    /** A reviewed day is settled -- its pairings are not up for editing. */
    it('should offer no dropdown on a reviewed day', () => {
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
    });

    /** Predicted days carry corrections but no transactions, so there is nothing to pair to. */
    it('should offer no dropdown when the day has no transactions', () => {
      const fixture = render(openDay({ transactions: [] }));

      expect(selects(fixture)).toHaveLength(0);
    });

    it('should pair the correction with the chosen transaction', () => {
      const fixture = render(openDay());

      const select = selects(fixture)[0];
      select.value = '9';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      const request = httpMock.expectOne(`/api/daily-balances/${key}/corrections/3`);
      expect(request.request.method).toBe('PATCH');
      expect(request.request.body).toEqual({ pairedTransactionId: 9 });

      request.flush(correction(3, 9));
      fixture.detectChanges();

      // Paired now: the row loses its highlight and its dropdown, and names the transaction.
      expect(selects(fixture)).toHaveLength(0);
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(0);
      expect(textOf(fixture, '.corrections tbody .paired')).toBe(`Benzinkút · -3${NBSP}200${NBSP}Ft`);
    });

    /** The dropdown and the row it produces must describe the same transaction the same way. */
    it('should name the paired transaction the way its dropdown option did', () => {
      const fixture = render(openDay());

      const chosen = [...selects(fixture)[0].options].find((option) => option.value === '7')!;
      const summaries = [...fixture.nativeElement.querySelectorAll('.corrections .paired')];

      expect(summaries).toHaveLength(1);
      expect(summaries[0].textContent!.trim()).toBe(chosen.textContent!.trim());
      expect(summaries[0].textContent!.trim()).toBe(`Bolt · -3${NBSP}200${NBSP}Ft`);
    });

    /** Legacy rows can point at a transaction the day does not hold; the flag still says so. */
    it('should fall back to the flag when the paired transaction is not the day\'s', () => {
      const fixture = render(openDay({ corrections: [correction(4, 999)] }));

      expect(fixture.nativeElement.querySelector('.corrections .paired')).toBeNull();
      expect(textOf(fixture, '.corrections tbody .flag.predicted')).toBe('párosított');
    });

    const unpairButtons = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .unpair'),
    ];

    /** Transaction 7 is spoken for by correction 4; transaction 9 is not. */
    const fadedOwners = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.transactions tbody tr.recategorised')].map(
        (row: Element) => row.querySelector('.owner')!.textContent!.trim(),
      );

    it('should fade the transactions a correction already re-categorises', () => {
      const fixture = render(openDay());

      expect(fadedOwners(fixture)).toEqual(['Bolt']);
    });

    it('should fade the transaction as soon as it is paired', () => {
      const fixture = render(openDay());

      const select = selects(fixture)[0];
      select.value = '9';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      httpMock.expectOne(`/api/daily-balances/${key}/corrections/3`).flush(correction(3, 9));
      fixture.detectChanges();

      expect(fadedOwners(fixture)).toEqual(['Bolt', 'Benzinkút']);
    });

    it('should un-fade the transaction when its correction is unpaired', () => {
      const fixture = render(openDay());

      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/4/paired-transaction`)
        .flush(correction(4, null));
      fixture.detectChanges();

      expect(fadedOwners(fixture)).toEqual([]);
    });

    it('should offer the unpair button on the paired correction only', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll(
        '.corrections tbody tr:not(.group-heading)',
      );
      expect(rows[0].querySelector('.unpair')).toBeNull();
      expect(rows[1].querySelector('.unpair')).not.toBeNull();
      expect(rows[1].querySelector('.unpair svg')).not.toBeNull();
    });

    /** Reachable without sight of the icon, and named for the row it belongs to. */
    it('should label the unpair button in Hungarian', () => {
      const fixture = render(openDay());

      expect(unpairButtons(fixture)[0].getAttribute('aria-label')).toBe(
        'Párosítás megszüntetése – korrekció 4',
      );
    });

    /** Symmetric with pairing: a settled day offers neither control. */
    it('should offer no unpair button on a reviewed day', () => {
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

      expect(unpairButtons(fixture)).toHaveLength(0);
    });

    /** A day with no transactions still shows the button: the link can be dropped either way. */
    it('should still offer the unpair button when the day has no transactions', () => {
      const fixture = render(openDay({ transactions: [] }));

      expect(selects(fixture)).toHaveLength(0);
      expect(unpairButtons(fixture)).toHaveLength(1);
    });

    it('should drop the link and give the correction its dropdown back', () => {
      const fixture = render(openDay());

      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(
        `/api/daily-balances/${key}/corrections/4/paired-transaction`,
      );
      expect(request.request.method).toBe('DELETE');

      request.flush(correction(4, null));
      fixture.detectChanges();

      // Unpaired now: highlighted again, offered a dropdown, and no longer naming a transaction.
      expect(unpairButtons(fixture)).toHaveLength(0);
      expect(selects(fixture)).toHaveLength(2);
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(2);
      expect(fixture.nativeElement.querySelector('.corrections .paired')).toBeNull();
    });

    it('should report a failed unpairing in its own Hungarian wording', () => {
      const fixture = render(openDay());

      unpairButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/4/paired-transaction`)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.pair-error')).toBe('A párosítás megszüntetése nem sikerült.');
      // The row is untouched, so it still names its transaction and can be tried again.
      expect(unpairButtons(fixture)).toHaveLength(1);
      expect(fixture.nativeElement.querySelector('.corrections .paired')).not.toBeNull();
    });

    it('should leave the day alone when nothing is chosen', () => {
      const fixture = render(openDay());

      const select = selects(fixture)[0];
      select.value = '';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      httpMock.expectNone(`/api/daily-balances/${key}/corrections/3`);
    });

    it('should report a failed pairing in Hungarian and keep the dropdown', () => {
      const fixture = render(openDay());

      const select = selects(fixture)[0];
      select.value = '7';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3`)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.pair-error')).toBe('A párosítás mentése nem sikerült.');
      expect(selects(fixture)).toHaveLength(1);
      expect(selects(fixture)[0].value).toBe('');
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
