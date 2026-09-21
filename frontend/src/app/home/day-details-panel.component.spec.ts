import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { CorrectionDragService } from './correction-drag.service';
import { DayDetails } from './daily-balance.model';
import { DayDetailsPanelComponent } from './day-details-panel.component';
import { DayEntry } from './month.model';
import { toDateKey } from './month.util';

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
      ? {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: true,
          unpairedSpend: 0,
        }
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

  it('should request the open day again when the app is told data changed', () => {
    const fixture = render(details());

    TestBed.inject(DataRefreshService).refresh();
    fixture.detectChanges();

    // The day's key has not changed -- a refresh is one of the two things that reloads it anyway.
    httpMock.expectOne(url).flush(details());
    fixture.detectChanges();
  });

  /** What the pickers in the transactions table offer, unless a test says otherwise. */
  const CATEGORIES = ['Élelmiszer', 'Lakás'];

  /** Answers the panel's one request for the categories its pickers offer. */
  function flushCategories(names: string[] = CATEGORIES): void {
    httpMock
      .expectOne('/api/categories')
      .flush(names.map((name, index) => ({ id: index + 1, name })));
  }

  /**
   * Creates the panel for a day with a stored balance and answers the requests it makes. The
   * entry carries the balance the day loads with, as the month list's does: the list and the
   * panel are two views of one day, and the panel goes by the list's reviewed flag.
   */
  function render(
    response: DayDetails,
    categories: string[] = CATEGORIES,
  ): ComponentFixture<DayDetailsPanelComponent> {
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', { ...day(), balance: response.balance });
    fixture.detectChanges();

    flushCategories(categories);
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
          unpairedSpend: 0,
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

  /**
   * The summary reads the list's figures, not the loaded day's, for the reason the reviewed chip
   * does: a correction written here moves this day's balance and the list reads it back, while the
   * loaded day is the snapshot the panel opened on and would go on naming the older figure.
   */
  it('should summarise the balance the list holds rather than the one it loaded with', () => {
    const fixture = render(details());

    fixture.componentRef.setInput('day', {
      ...day(),
      balance: { ...day().balance!, balance: 4321000 },
    });
    fixture.detectChanges();

    expect(textOf(fixture, '.summary .balance')).toBe(`4${NBSP}321${NBSP}000${NBSP}Ft`);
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

    // One line per row, category first: nothing is a heading over the row or a line under it.
    const cells = fixture.nativeElement.querySelectorAll('.transactions tbody td');
    expect(cells[0].textContent.trim()).toBe('Élelmiszer');
    expect(cells[1].textContent.trim()).toBe('Bolt');
    expect(cells[2].textContent.trim()).toBe('kenyér');
    expect(cells[3].textContent.trim()).toBe(`-3${NBSP}200${NBSP}Ft`);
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

  /** Sorted, not grouped: two shopping trips stay two rows, each naming the category itself. */
  it('should sort the transactions by category without dropping any row', () => {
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

    // No headings between the rows -- the category is on each row, repeated as often as it holds.
    expect(fixture.nativeElement.querySelectorAll('.transactions .group-heading')).toHaveLength(0);

    const categories = fixture.nativeElement.querySelectorAll('.transactions tbody td.category');
    expect([...categories].map((cell: Element) => cell.textContent!.trim())).toEqual([
      'Élelmiszer',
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
            generated: false,
            pairedTransactionIds: [7],
          },
        ],
      }),
    );

    // Named cells rather than counted ones: the row leads with a drag handle and ends with a
    // delete button, neither of which this is about.
    expect(textOf(fixture, '.corrections tbody td.category')).toBe('Élelmiszer');
    expect(textOf(fixture, '.corrections tbody td.what')).toBe('készpénz');
    expect(textOf(fixture, '.corrections tbody td.amount')).toBe(`-500${NBSP}Ft`);

    // The badges are the row's own column, so the comment cell holds nothing but the comment.
    const flags = fixture.nativeElement.querySelectorAll('.corrections tbody .marks .flag');
    expect([...flags].map((flag: Element) => flag.textContent!.trim())).toEqual(['csak átsorolás']);
    // This day carries no transactions, so its one pairing cannot be named -- only stated.
    expect(textOf(fixture, '.corrections tbody .paired-list .paired')).toBe('párosított');
  });

  /** The pairing column is headed by what it holds: the transactions the correction claims. */
  /** "Partner" rather than a name in the abstract: the column holds who the money went to. */
  it('should head the transactions table in Hungarian', () => {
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

    const headings = fixture.nativeElement.querySelectorAll('.transactions thead th');
    // The button at the end of the row is labelled, not headed, as the corrections' two are.
    expect([...headings].map((heading: Element) => heading.textContent!.trim())).toEqual([
      'Kategória',
      'Partner',
      'Megjegyzés',
      'Összeg',
      '',
    ]);
  });

  it('should head the corrections table in Hungarian', () => {
    const fixture = render(
      details({
        corrections: [
          {
            id: 3,
            category: 'Élelmiszer',
            comment: 'készpénz',
            amount: -500,
            onlyMove: false,
            generated: false,
            pairedTransactionIds: [],
          },
        ],
      }),
    );

    const headings = fixture.nativeElement.querySelectorAll('.corrections thead th');
    // The grip and the buttons at the two ends of the row are labelled, not headed.
    expect([...headings].map((heading: Element) => heading.textContent!.trim())).toEqual([
      '',
      'Kategória',
      'Megjegyzés',
      'Párosított tranzakciók',
      'Összeg',
      '',
    ]);
  });

  it('should sort the corrections by category, each row naming its own', () => {
    const correction = (id: number, category: string) => ({
      id,
      category,
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      generated: false,
      pairedTransactionIds: [],
    });

    const fixture = render(
      details({
        corrections: [
          correction(1, 'Lakás'),
          correction(2, ''),
          correction(3, 'Élelmiszer'),
          correction(4, 'Élelmiszer'),
        ],
      }),
    );

    expect(fixture.nativeElement.querySelectorAll('.corrections .group-heading')).toHaveLength(0);

    const categories = fixture.nativeElement.querySelectorAll('.corrections tbody td.category');
    expect([...categories].map((cell: Element) => cell.textContent!.trim())).toEqual([
      'Élelmiszer',
      'Élelmiszer',
      'Lakás',
      'nincs kategória',
    ]);

    // A blank category is the want of one, so it goes last rather than ahead of every name.
    const comments = fixture.nativeElement.querySelectorAll('.corrections tbody .comment');
    expect([...comments].map((cell: Element) => cell.textContent!.trim())).toEqual([
      'korrekció 3',
      'korrekció 4',
      'korrekció 1',
      'korrekció 2',
    ]);
  });

  /** A correction standing on its own is the one to look at, so it is picked out of the list. */
  it('should mark only the unpaired corrections', () => {
    const correction = (id: number, pairedTransactionIds: number[]) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      generated: false,
      pairedTransactionIds,
    });

    const fixture = render(
      details({ corrections: [correction(1, [7]), correction(2, []), correction(3, [9])] }),
    );

    const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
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
      generated: false,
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
          unpairedSpend: 0,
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

    const optionTexts = (select: HTMLSelectElement): string[] =>
      [...select.options].map((option) => option.textContent!.trim());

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

      const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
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

    /** A one-row multiple select is drawn closed, reading "1 selected" over nothing selected. */
    it('should stand two rows tall even when only one transaction is offered', () => {
      const fixture = render(
        openDay({
          transactions: [
            transaction(7, 'Bolt'),
            { ...transaction(11, 'Mozi'), category: 'Szórakozás' },
          ],
          corrections: [correction(3)],
        }),
      );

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
            unpairedSpend: 0,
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

    /**
     * A pairing says the money the correction names is that transaction's, so the two are filed
     * alike: a correction for the weekly shop has nothing to say about the cinema ticket beside
     * it, and offering it would only make the list harder to read.
     */
    it('should offer only the transactions filed under the same category', () => {
      const fixture = render(
        openDay({
          transactions: [
            transaction(7, 'Bolt'),
            { ...transaction(11, 'Mozi'), category: 'Szórakozás' },
          ],
          corrections: [correction(3)],
        }),
      );

      expect(optionValues(selects(fixture)[0])).toEqual(['7']);
    });

    /** Filed under nothing is a category like any other, and the one such a correction is about. */
    it('should offer the unfiled transactions to a correction with no category', () => {
      const fixture = render(
        openDay({
          transactions: [transaction(7, 'Bolt'), { ...transaction(11, 'Mozi'), category: null }],
          corrections: [{ ...correction(3), category: '' }],
        }),
      );

      expect(optionValues(selects(fixture)[0])).toEqual(['11']);
    });

    /** Claimed to the last forint by another correction: there is nothing left of it to pair. */
    it('should not offer a transaction another correction claims the whole of', () => {
      const fixture = render(
        openDay({ corrections: [correction(3), { ...correction(4, [7]), amount: -3200 }] }),
      );

      expect(optionValues(selects(fixture)[0])).toEqual(['9']);
    });

    /**
     * Claimed in part -- a bank charge split across two categories, a withdrawal only part of
     * which was a known expense -- so the remainder is spending like any other, and still there
     * to be claimed.
     */
    it('should still offer a transaction another correction claims only part of', () => {
      const fixture = render(
        openDay({ corrections: [correction(3), { ...correction(4, [7]), amount: -500 }] }),
      );

      expect(optionValues(selects(fixture)[0])).toEqual(['7', '9']);
    });

    /** A correction covering several transactions is worth their sum, so it claims all of each. */
    it('should not offer the transactions a correction claims together', () => {
      const fixture = render(
        openDay({ corrections: [correction(3), { ...correction(4, [7, 9]), amount: -6400 }] }),
      );

      expect(selects(fixture)).toHaveLength(0);
    });

    it('should draw no listbox when the day holds nothing to offer', () => {
      const fixture = render(
        openDay({
          transactions: [{ ...transaction(11, 'Mozi'), category: 'Szórakozás' }],
          corrections: [correction(3)],
        }),
      );

      expect(selects(fixture)).toHaveLength(0);
      expect(confirmButtons(fixture)).toHaveLength(0);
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

    /**
     * The server rewrites a paired correction's amount to the sum of what it claims, so the row
     * has to show what came back rather than the amount it was displaying a moment ago.
     */
    it('should show the summed amount the pairing stored', () => {
      const fixture = render(openDay({ corrections: [correction(3)] }));

      expect(textOf(fixture, '.corrections tbody .amount')).toBe(`-500${NBSP}Ft`);

      choose(selects(fixture)[0], '7', '9');
      confirmButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3/paired-transactions`)
        .flush({ ...correction(3, [7, 9]), amount: -6400 });
      fixture.detectChanges();

      expect(textOf(fixture, '.corrections tbody .amount')).toBe(`-6${NBSP}400${NBSP}Ft`);
    });

    /** Overwritten for good, so the button says what it will do before it is pressed. */
    it('should warn on the pair button that the amount will change', () => {
      const fixture = render(openDay());

      expect(confirmButtons(fixture)[0].getAttribute('title')).toBe(
        'A korrekció összege a párosított tranzakciók összegére változik',
      );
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

    /**
     * The name says whom the money went to, the comment what it was for -- and where a day holds
     * two payments to the same counterparty for the same amount, the comment is all that tells
     * the two apart in the list. After the amount, which a bank's long comment would otherwise
     * push out of the clipped option.
     */
    it('should name a transaction by its comment as well, after the amount', () => {
      const fixture = render(
        openDay({
          transactions: [{ ...transaction(7, 'Bolt'), comment: 'kenyér' }],
          corrections: [correction(3)],
        }),
      );

      expect(optionTexts(selects(fixture)[0])).toEqual([`Bolt · -3${NBSP}200${NBSP}Ft · kenyér`]);
    });

    /** Clipped rather than wrapped, so the part that goes over is reachable by hovering. */
    it('should carry the whole line on the option it is clipped in', () => {
      const fixture = render(
        openDay({
          transactions: [{ ...transaction(7, 'Bolt'), comment: 'kenyér' }],
          corrections: [correction(3)],
        }),
      );

      expect(selects(fixture)[0].options[0].title).toBe(`Bolt · -3${NBSP}200${NBSP}Ft · kenyér`);
    });

    /** Not every row carries one, and a separator with nothing after it reads as a lost word. */
    it('should leave the comment out of the name when the transaction has none', () => {
      const fixture = render(openDay({ corrections: [correction(3)] }));

      expect(optionTexts(selects(fixture)[0])).toEqual([
        `Bolt · -3${NBSP}200${NBSP}Ft`,
        `Benzinkút · -3${NBSP}200${NBSP}Ft`,
      ]);
    });

    /** Legacy rows can point at a transaction the day does not hold; it still gets a line. */
    it("should fall back to the bare word when the paired transaction is not the day's", () => {
      const fixture = render(openDay({ corrections: [correction(4, [999])] }));

      expect(pairedTexts(fixture)).toEqual(['párosított']);
      expect(fixture.nativeElement.querySelector('.corrections .paired.unnamed')).not.toBeNull();
    });

    /** The nameable ones first, in the day's order, with the stray pointer after them. */
    it("should list every pairing when only some are the day's", () => {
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

      const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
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

      expect(textOf(fixture, '.row-error')).toBe('A párosítás megszüntetése nem sikerült.');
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

      expect(textOf(fixture, '.row-error')).toBe('A párosítás mentése nem sikerült.');
      // Nothing was stored, so the listbox is still there with the choice still made.
      expect([...selects(fixture)[0].selectedOptions].map((option) => option.value)).toEqual([
        '7',
        '9',
      ]);
    });
  });

  describe('deleting a correction', () => {
    const correction = (id: number, pairedTransactionIds: number[] = []) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      generated: false,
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
          unpairedSpend: 0,
        },
        transactions: [transaction(7, 'Bolt'), transaction(9, 'Benzinkút')],
        corrections: [correction(3), correction(4, [7])],
        ...overrides,
      });

    const deleteButtons = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .delete-correction'),
    ];

    const commentTexts = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.corrections tbody .comment')].map(
        (row: Element) => row.textContent!.trim(),
      );

    const urlOf = (id: number) => `/api/daily-balances/${key}/corrections/${id}`;

    it('should offer one delete button per correction, whatever it claims', () => {
      const fixture = render(openDay());

      expect(deleteButtons(fixture)).toHaveLength(2);
      expect(deleteButtons(fixture)[0].querySelector('svg')).not.toBeNull();
    });

    /** Its own column past the amount, not one more control among the pairing marks. */
    it('should sit in the last cell of the row', () => {
      const fixture = render(openDay());

      const cells = fixture.nativeElement.querySelectorAll('.corrections tbody tr td');
      const last = cells[cells.length - 1];
      expect(last.classList.contains('row-actions')).toBe(true);
      expect(last.querySelector('.delete-correction')).not.toBeNull();
      // The marks cell keeps the pairing controls and nothing else.
      expect(
        fixture.nativeElement.querySelector('.corrections .marks .delete-correction'),
      ).toBeNull();
    });

    /** A settled day is not up for editing -- no more than its pairings are. */
    it('should offer no delete button on a reviewed day', () => {
      const fixture = render(
        openDay({
          balance: {
            date: key,
            balance: 4818549,
            balanceSetManually: false,
            predicted: false,
            reviewed: true,
            unpairedSpend: 0,
          },
        }),
      );

      expect(deleteButtons(fixture)).toHaveLength(0);
    });

    it('should label the delete button in Hungarian, named for the row it removes', () => {
      const fixture = render(openDay());

      expect(deleteButtons(fixture)[0].getAttribute('aria-label')).toBe(
        'Korrekció törlése – korrekció 3',
      );
    });

    it('should remove the correction from the day without reloading it', () => {
      const fixture = render(openDay());

      deleteButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(urlOf(3));
      expect(request.request.method).toBe('DELETE');

      request.flush(null, { status: 204, statusText: 'No Content' });
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(commentTexts(fixture)).toEqual(['korrekció 4']);
      expect(deleteButtons(fixture)).toHaveLength(1);
    });

    /** The pairings go with it, so what it had spoken for is a plain transaction again. */
    it('should stop fading the transactions the deleted correction claimed', () => {
      const fixture = render(openDay());

      const faded = () =>
        [...fixture.nativeElement.querySelectorAll('.transactions tbody tr.recategorised')].map(
          (row: Element) => row.querySelector('.owner')!.textContent!.trim(),
        );
      expect(faded()).toEqual(['Bolt']);

      deleteButtons(fixture)[1].click();
      fixture.detectChanges();

      httpMock.expectOne(urlOf(4)).flush(null, { status: 204, statusText: 'No Content' });
      fixture.detectChanges();

      expect(faded()).toEqual([]);
    });

    it('should drop the category heading with the last correction under it', () => {
      const fixture = render(openDay({ corrections: [correction(3)] }));

      deleteButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock.expectOne(urlOf(3)).flush(null, { status: 204, statusText: 'No Content' });
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.corrections')).toBeNull();
      expect(textOf(fixture, '.corrections-rows .status')).toBe('Nincs korrekció ezen a napon.');
    });

    it('should report a failed delete in its own Hungarian wording and keep the row', () => {
      const fixture = render(openDay());

      deleteButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock.expectOne(urlOf(3)).flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.row-error')).toBe('A korrekció törlése nem sikerült.');
      // Nothing was written, so the row is still there and can be tried again.
      expect(commentTexts(fixture)).toEqual(['korrekció 3', 'korrekció 4']);
      expect(deleteButtons(fixture)[0].hasAttribute('disabled')).toBe(false);
    });

    /** One row's edit at a time: its own controls are held while the delete is in flight. */
    it('should hold the row while the delete is in flight', () => {
      const fixture = render(openDay());

      deleteButtons(fixture)[0].click();
      fixture.detectChanges();

      expect(deleteButtons(fixture)[0].hasAttribute('disabled')).toBe(true);
      expect(deleteButtons(fixture)[1].hasAttribute('disabled')).toBe(false);

      httpMock.expectOne(urlOf(3)).flush(null, { status: 204, statusText: 'No Content' });
    });
  });

  describe('dragging a correction to another day', () => {
    const correction = (id: number, pairedTransactionIds: number[] = []) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      generated: false,
      pairedTransactionIds,
    });

    const openDay = (overrides: Partial<DayDetails> = {}) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
          unpairedSpend: 0,
        },
        corrections: [correction(3), correction(4, [7])],
        ...overrides,
      });

    const handles = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .drag-handle'),
    ];

    const commentTexts = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.corrections tbody .comment')].map(
        (row: Element) => row.textContent!.trim(),
      );

    /** jsdom raises no PointerEvent, so a press is a mouse event carrying what the code reads. */
    const pointer = (type: string, x: number, y: number): Event =>
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });

    /** Presses the first grip and moves far enough off it for the press to become a drag. */
    const pickUp = (fixture: ComponentFixture<DayDetailsPanelComponent>): void => {
      handles(fixture)[0].dispatchEvent(pointer('pointerdown', 100, 100));
      window.dispatchEvent(pointer('pointermove', 140, 100));
      fixture.detectChanges();
    };

    /** A pairing points at this day's transactions, and those do not travel with the row. */
    it('should offer a handle only on the corrections that claim nothing', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
      expect(rows[0].querySelector('.drag-handle')).not.toBeNull();
      expect(rows[1].querySelector('.drag-handle')).toBeNull();
    });

    it('should offer no handle on a reviewed day', () => {
      const fixture = render(
        openDay({
          balance: {
            date: key,
            balance: 4818549,
            balanceSetManually: false,
            predicted: false,
            reviewed: true,
            unpairedSpend: 0,
          },
        }),
      );

      expect(handles(fixture)).toHaveLength(0);
    });

    it('should keep the column on the rows that cannot be moved', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
      expect([...rows[1].children].map((cell: Element) => cell.className)).toEqual(
        [...rows[0].children].map((cell: Element) => cell.className),
      );
    });

    it('should label the handle in Hungarian, named for the row it moves', () => {
      const fixture = render(openDay());

      expect(handles(fixture)[0].getAttribute('aria-label')).toBe(
        'Áthelyezés másik napra – korrekció 3',
      );
    });

    /** The month list is at the other end of the gesture, and this is what it reads. */
    it('should name the correction, the day it is leaving and what it says', () => {
      const fixture = render(openDay());

      pickUp(fixture);

      expect(TestBed.inject(CorrectionDragService).dragged()).toEqual({
        id: 3,
        fromKey: key,
        comment: 'korrekció 3',
      });
    });

    /**
     * The browser's own drag and drop is not used at all: it hung the renderer on this page as
     * soon as a drag began -- before an event reached the app, so with nothing to catch. The
     * gesture is built on pointer events instead, and the grip must stay undraggable for the
     * browser to keep out of it.
     */
    it('should leave the browser no drag of its own to start', () => {
      const fixture = render(openDay());

      expect(handles(fixture)[0].hasAttribute('draggable')).toBe(false);
    });

    /** A press that never moves is a click; shading the month list under one is only a flicker. */
    it('should start nothing on a press that does not move', () => {
      const fixture = render(openDay());
      const drag = TestBed.inject(CorrectionDragService);

      handles(fixture)[0].dispatchEvent(pointer('pointerdown', 100, 100));
      window.dispatchEvent(pointer('pointermove', 101, 102));
      fixture.detectChanges();

      expect(drag.dragged()).toBeNull();

      window.dispatchEvent(pointer('pointerup', 101, 102));
      fixture.detectChanges();

      expect(drag.dragged()).toBeNull();
    });

    /** Let go without ever moving, the press must not turn into a drag on the next pointer move. */
    it('should forget a press let go before it moved', () => {
      const fixture = render(openDay());
      const drag = TestBed.inject(CorrectionDragService);

      handles(fixture)[0].dispatchEvent(pointer('pointerdown', 100, 100));
      window.dispatchEvent(pointer('pointerup', 100, 100));
      window.dispatchEvent(pointer('pointermove', 300, 300));
      fixture.detectChanges();

      expect(drag.dragged()).toBeNull();
    });

    /** The list stores the move; the row leaves this day once it has, not when it was let go. */
    it('should drop the row the list reports moved away', () => {
      const fixture = render(openDay());

      TestBed.inject(CorrectionDragService).moved({
        id: 3,
        fromKey: key,
        comment: 'korrekció 3',
      });
      fixture.detectChanges();

      expect(commentTexts(fixture)).toEqual(['korrekció 4']);
    });

    it('should keep its own rows when another day is the one that lost a correction', () => {
      const fixture = render(openDay());

      TestBed.inject(CorrectionDragService).moved({
        id: 3,
        fromKey: '2026-08-20',
        comment: 'korrekció 3',
      });
      fixture.detectChanges();

      expect(commentTexts(fixture)).toEqual(['korrekció 3', 'korrekció 4']);
    });
  });

  describe('moving a correction to the next weekday', () => {
    const correction = (id: number, pairedTransactionIds: number[] = []) => ({
      id,
      category: 'Élelmiszer',
      comment: `korrekció ${id}`,
      amount: -500,
      onlyMove: false,
      generated: false,
      pairedTransactionIds,
    });

    const openDay = (overrides: Partial<DayDetails> = {}) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
          unpairedSpend: 0,
        },
        corrections: [correction(3), correction(4, [7])],
        ...overrides,
      });

    /** The same panel on another day, to see which day the button reckons as the next weekday. */
    const renderOn = (
      date: Date,
      response: DayDetails,
    ): ComponentFixture<DayDetailsPanelComponent> => {
      const entry: DayEntry = { ...day(), key: toDateKey(date), date, balance: response.balance };
      const fixture = TestBed.createComponent(DayDetailsPanelComponent);
      fixture.componentRef.setInput('day', entry);
      fixture.detectChanges();

      flushCategories();
      httpMock.expectOne(`/api/daily-balances/${entry.key}`).flush(response);
      fixture.detectChanges();

      return fixture;
    };

    const moveButtons = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement[] => [
      ...fixture.nativeElement.querySelectorAll('.corrections .move-correction'),
    ];

    const commentTexts = (fixture: ComponentFixture<DayDetailsPanelComponent>): string[] =>
      [...fixture.nativeElement.querySelectorAll('.corrections tbody .comment')].map(
        (row: Element) => row.textContent!.trim(),
      );

    const moveUrl = (id: number, from = key) => `/api/daily-balances/${from}/corrections/${id}/day`;

    /** The same rule the grip goes by: a pairing is the day's own rows, and those do not travel. */
    it('should offer the button only on the corrections that claim nothing', () => {
      const fixture = render(openDay());

      const rows = fixture.nativeElement.querySelectorAll('.corrections tbody tr');
      expect(rows[0].querySelector('.move-correction')).not.toBeNull();
      expect(rows[1].querySelector('.move-correction')).toBeNull();
    });

    it('should offer no button on a reviewed day', () => {
      const fixture = render(
        openDay({
          balance: {
            date: key,
            balance: 4818549,
            balanceSetManually: false,
            predicted: false,
            reviewed: true,
            unpairedSpend: 0,
          },
        }),
      );

      expect(moveButtons(fixture)).toHaveLength(0);
    });

    it('should stand beside the edit and delete buttons of the row', () => {
      const fixture = render(openDay());

      const actions = fixture.nativeElement.querySelector('.corrections tbody .row-actions');
      expect(
        [...actions.querySelectorAll('button')].map((button: Element) => button.className),
      ).toEqual(['move-correction', 'edit-correction', 'delete-correction']);
    });

    it('should label the button in Hungarian, named for the row it moves', () => {
      const fixture = render(openDay());

      expect(moveButtons(fixture)[0].getAttribute('aria-label')).toBe(
        'Áthelyezés a következő hétköznapra – korrekció 3',
      );
    });

    it('should file the correction under the day after a weekday, without reloading this one', () => {
      // Wednesday 19 Aug 2026.
      const fixture = render(openDay());

      moveButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(moveUrl(3));
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ date: '2026-08-20' });

      request.flush(correction(3));
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(commentTexts(fixture)).toEqual(['korrekció 4']);
    });

    /** Friday 21 Aug 2026: the Monday, the bank having nothing to book in between. */
    it('should step over the weekend from a Friday', () => {
      const fixture = renderOn(new Date(2026, 7, 21), openDay());

      moveButtons(fixture)[0].click();
      fixture.detectChanges();

      const request = httpMock.expectOne(moveUrl(3, '2026-08-21'));
      expect(request.request.body).toEqual({ date: '2026-08-24' });

      request.flush(correction(3));
      fixture.detectChanges();
    });

    /** A day with no stored row, or one already reviewed, is refused -- and says so here. */
    it('should report a failed move in its own Hungarian wording and keep the row', () => {
      const fixture = render(openDay());

      moveButtons(fixture)[0].click();
      fixture.detectChanges();

      httpMock.expectOne(moveUrl(3)).flush('boom', { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(textOf(fixture, '.row-error')).toBe(
        'A korrekció áthelyezése a következő hétköznapra nem sikerült.',
      );
      expect(commentTexts(fixture)).toEqual(['korrekció 3', 'korrekció 4']);
      expect(moveButtons(fixture)[0].hasAttribute('disabled')).toBe(false);
    });

    it('should hold the row while the move is in flight', () => {
      const fixture = render(openDay());

      moveButtons(fixture)[0].click();
      fixture.detectChanges();

      expect(moveButtons(fixture)[0].hasAttribute('disabled')).toBe(true);

      httpMock.expectOne(moveUrl(3)).flush(correction(3));
    });
  });

  describe('filing a transaction under a category', () => {
    const transaction = (id: number, category: string | null, owner = `Bolt ${id}`) => ({
      id,
      date: key,
      type: 'kártyás vásárlás',
      transactionDateTime: null,
      amount: -3200,
      accountNumber: '',
      owner,
      comment: '',
      category,
    });

    /** The day a picker is offered on: one still open to editing, unlike the default. */
    const open = (overrides: Partial<DayDetails> = {}) =>
      details({ balance: { ...day().balance!, reviewed: false }, ...overrides });

    const urlOf = (id: number) => `/api/transactions/${id}/category`;

    const pickerOf = (
      fixture: ComponentFixture<DayDetailsPanelComponent>,
      row = 0,
    ): HTMLSelectElement =>
      fixture.nativeElement.querySelectorAll('.transactions .category-picker')[row];

    /** Picks a category the way the user does: the browser sets the value, then tells the app. */
    const pick = (picker: HTMLSelectElement, category: string): void => {
      picker.value = category;
      picker.dispatchEvent(new Event('change'));
    };

    it('should offer every category, with the want of one at the top', () => {
      const fixture = render(open({ transactions: [transaction(7, 'Élelmiszer')] }));

      const options = [...pickerOf(fixture).options].map((option) => option.textContent!.trim());
      expect(options).toEqual(['nincs kategória', 'Élelmiszer', 'Lakás']);
      expect(pickerOf(fixture).value).toBe('Élelmiszer');
    });

    it('should stand on the want of a category for an unfiled transaction', () => {
      const fixture = render(open({ transactions: [transaction(7, null)] }));

      expect(pickerOf(fixture).value).toBe('');
      expect(pickerOf(fixture).selectedOptions[0].textContent!.trim()).toBe('nincs kategória');
    });

    /** A row says what it says: a picker that dropped its category would misreport the day. */
    it('should keep a category the list no longer holds', () => {
      const fixture = render(open({ transactions: [transaction(7, 'Régi kategória')] }));

      expect([...pickerOf(fixture).options].map((option) => option.textContent!.trim())).toEqual([
        'nincs kategória',
        'Régi kategória',
        'Élelmiszer',
        'Lakás',
      ]);
      expect(pickerOf(fixture).value).toBe('Régi kategória');
    });

    /** A settled day was gone over, and what its rows are filed under was settled with it. */
    it('should offer no picker on a reviewed day, naming the category instead', () => {
      const fixture = render(details({ transactions: [transaction(7, 'Élelmiszer')] }));

      expect(fixture.nativeElement.querySelector('.category-picker')).toBeNull();
      expect(textOf(fixture, '.transactions tbody td.category')).toBe('Élelmiszer');
    });

    it('should say the want of a category on a reviewed day as it always did', () => {
      const fixture = render(details({ transactions: [transaction(7, null)] }));

      expect(textOf(fixture, '.transactions tbody .uncategorised')).toBe('nincs kategória');
    });

    it('should store the picked category at once, naming it', () => {
      const fixture = render(open({ transactions: [transaction(7, null)] }));

      pick(pickerOf(fixture), 'Élelmiszer');
      fixture.detectChanges();

      const request = httpMock.expectOne(urlOf(7));
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ category: 'Élelmiszer' });
    });

    it('should file a transaction under no category at all', () => {
      const fixture = render(open({ transactions: [transaction(7, 'Élelmiszer')] }));

      pick(pickerOf(fixture), '');
      fixture.detectChanges();

      expect(httpMock.expectOne(urlOf(7)).request.body).toEqual({ category: null });
    });

    it('should store nothing when the category picked is the one already filed', () => {
      const fixture = render(open({ transactions: [transaction(7, 'Élelmiszer')] }));

      pick(pickerOf(fixture), 'Élelmiszer');
      fixture.detectChanges();

      httpMock.expectNone(urlOf(7));
    });

    /** A category moves no money, so nothing else on the day can have changed. */
    it('should show the stored category without reloading the day', () => {
      const fixture = render(open({ transactions: [transaction(7, null)] }));

      pick(pickerOf(fixture), 'Élelmiszer');
      fixture.detectChanges();

      httpMock.expectOne(urlOf(7)).flush(transaction(7, 'Élelmiszer'));
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(pickerOf(fixture).value).toBe('Élelmiszer');
    });

    /** The list is in category order, so a re-filed row takes its place among its neighbours. */
    it('should move the row to its place in the category order', () => {
      const fixture = render(
        open({
          transactions: [transaction(7, null, 'Bolt'), transaction(8, 'Lakás', 'Bérlet')],
        }),
      );

      // The unfiled row sorts last, so it is the second picker that is the one to change.
      pick(pickerOf(fixture, 1), 'Élelmiszer');
      fixture.detectChanges();
      httpMock.expectOne(urlOf(7)).flush(transaction(7, 'Élelmiszer', 'Bolt'));
      fixture.detectChanges();

      const owners = fixture.nativeElement.querySelectorAll('.transactions .owner');
      expect([...owners].map((owner: Element) => owner.textContent!.trim())).toEqual([
        'Bolt',
        'Bérlet',
      ]);
    });

    it('should hold the picker while the filing is in flight', () => {
      const fixture = render(open({ transactions: [transaction(7, null)] }));

      pick(pickerOf(fixture), 'Élelmiszer');
      fixture.detectChanges();

      expect(pickerOf(fixture).disabled).toBe(true);

      httpMock.expectOne(urlOf(7)).flush(transaction(7, 'Élelmiszer'));
      fixture.detectChanges();

      expect(pickerOf(fixture).disabled).toBe(false);
    });

    /** Nothing was written, so the picker has to go back to saying what the row still says. */
    it('should report a failed filing in Hungarian and put the picker back', () => {
      const fixture = render(open({ transactions: [transaction(7, 'Lakás')] }));

      pick(pickerOf(fixture), 'Élelmiszer');
      fixture.detectChanges();
      httpMock.expectOne(urlOf(7)).flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(textOf(fixture, '.filing-error')).toBe('A kategória mentése nem sikerült.');
      expect(pickerOf(fixture).value).toBe('Lakás');
    });

    /** A picker that did not hold the row's own category would show it as filed under nothing. */
    it('should keep reading as plain text when the categories cannot be loaded', () => {
      const fixture = failedCategories();

      expect(fixture.nativeElement.querySelector('.category-picker')).toBeNull();
      expect(textOf(fixture, '.transactions tbody td.category')).toBe('Élelmiszer');
      expect(textOf(fixture, '.categories-error')).toContain('nem sikerült');
    });

    it('should offer the pickers once a retried category load comes through', () => {
      const fixture = failedCategories();

      fixture.nativeElement.querySelector('.categories-error .retry').click();
      fixture.detectChanges();
      flushCategories();
      fixture.detectChanges();

      expect(pickerOf(fixture).value).toBe('Élelmiszer');
      expect(fixture.nativeElement.querySelector('.categories-error')).toBeNull();
    });

    /** They are the panel's, not the day's: the selection moves, the categories do not. */
    it('should read the categories once however many days are opened', () => {
      const fixture = render(details());

      fixture.componentRef.setInput('day', {
        ...day(),
        key: '2026-08-20',
        date: new Date(2026, 7, 20),
      });
      fixture.detectChanges();

      httpMock.expectOne('/api/daily-balances/2026-08-20').flush(details());
      fixture.detectChanges();

      httpMock.expectNone('/api/categories');
    });

    /** A day of one filed transaction, shown by a panel whose categories never arrived. */
    function failedCategories(): ComponentFixture<DayDetailsPanelComponent> {
      const response = open({ transactions: [transaction(7, 'Élelmiszer')] });
      const fixture = TestBed.createComponent(DayDetailsPanelComponent);
      fixture.componentRef.setInput('day', { ...day(), balance: response.balance });
      fixture.detectChanges();

      httpMock
        .expectOne('/api/categories')
        .flush('boom', { status: 500, statusText: 'Server Error' });
      httpMock.expectOne(url).flush(response);
      fixture.detectChanges();

      return fixture;
    }
  });

  describe('adding a correction', () => {
    const openDay = (overrides: Partial<DayDetails> = {}) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
          unpairedSpend: 0,
        },
        ...overrides,
      });

    const addButton = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement | null =>
      fixture.nativeElement.querySelector('.summary .add-correction');

    /** Opens the form and answers the categories it loads with. */
    const openForm = (fixture: ComponentFixture<DayDetailsPanelComponent>): void => {
      addButton(fixture)!.click();
      fixture.detectChanges();

      httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
      fixture.detectChanges();
    };

    it('should offer the button inline with the balance it adjusts', () => {
      const fixture = render(openDay());

      expect(addButton(fixture)!.textContent!.trim()).toContain('Új korrekció');
      // Inline with the balance, not under the list of corrections it will join.
      expect(fixture.nativeElement.querySelector('.summary .balance')).not.toBeNull();
    });

    /** A settled day takes no new rows, and the server would refuse them anyway. */
    it('should offer no button on a reviewed day', () => {
      const fixture = render(details());

      expect(addButton(fixture)).toBeNull();
    });

    it('should open the form only once the button is pressed', () => {
      const fixture = render(openDay());

      expect(fixture.nativeElement.querySelector('app-correction-dialog')).toBeNull();

      openForm(fixture);

      expect(fixture.nativeElement.querySelector('dialog')).not.toBeNull();
    });

    it('should list a stored correction without reloading the day', () => {
      const fixture = render(openDay());
      openForm(fixture);

      const dialog = fixture.debugElement.query((node) => node.name === 'app-correction-dialog');
      dialog.componentInstance.saved.emit({
        id: 11,
        category: 'Élelmiszer',
        comment: 'készpénz',
        amount: -500,
        onlyMove: false,
        generated: false,
        pairedTransactionIds: [],
      });
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
      expect(textOf(fixture, '.corrections tbody td.category')).toBe('Élelmiszer');
      expect(textOf(fixture, '.corrections tbody .comment')).toBe('készpénz');
      // Written but not yet paired, so it is flagged for a second look like any other.
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(1);
    });

    it('should close the form on a cancel, storing nothing', () => {
      const fixture = render(openDay());
      openForm(fixture);

      const dialog = fixture.debugElement.query((node) => node.name === 'app-correction-dialog');
      dialog.componentInstance.cancelled.emit();
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
      expect(textOf(fixture, '.corrections-rows .status')).toBe('Nincs korrekció ezen a napon.');
    });

    /** The form is for the day it was opened on, so it goes when the selection moves. */
    it('should close the form when the selection moves to another day', () => {
      const fixture = render(openDay());
      openForm(fixture);

      const other = '2026-08-20';
      fixture.componentRef.setInput('day', { ...day(), key: other, date: new Date(2026, 7, 20) });
      fixture.detectChanges();

      httpMock.expectOne(`/api/daily-balances/${other}`).flush(openDay());
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
    });
  });

  describe('writing a correction against a transaction', () => {
    const transaction = {
      id: 7,
      date: key,
      type: 'kártyás vásárlás',
      transactionDateTime: '2026-08-19T10:30:00',
      amount: -3200,
      accountNumber: '1234',
      owner: 'Bolt',
      comment: 'kenyér',
      category: 'Élelmiszer',
    };

    const openDay = (reviewed = false) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed,
          unpairedSpend: 0,
        },
        transactions: [transaction],
      });

    const pairButton = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement | null =>
      fixture.nativeElement.querySelector('.transactions .pair-correction');

    /**
     * Presses the row's button and answers the two requests the form loads with: the categories
     * for its picker, and the corrections standing on the days ahead under the row's own category,
     * which only this opening of the form asks for. What that list is and does is the form's own
     * business -- see the correction dialog's tests; here it is answered with nothing.
     */
    const openForm = (fixture: ComponentFixture<DayDetailsPanelComponent>) => {
      pairButton(fixture)!.click();
      fixture.detectChanges();

      httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
      httpMock
        .expectOne((request) => request.url === `/api/daily-balances/${key}/corrections/upcoming`)
        .flush([]);
      fixture.detectChanges();

      return fixture.debugElement.query((node) => node.name === 'app-correction-dialog');
    };

    it('should offer the button at the end of the transaction row', () => {
      const fixture = render(openDay());

      const cells = fixture.nativeElement.querySelectorAll('.transactions tbody tr td');
      const last = cells[cells.length - 1];
      expect(last.classList.contains('row-actions')).toBe(true);
      expect(last.querySelector('.pair-correction')).not.toBeNull();
    });

    /** A settled day takes no correction at all, and the server would refuse this one. */
    it('should offer no button on a reviewed day', () => {
      const fixture = render(openDay(true));

      expect(pairButton(fixture)).toBeNull();
    });

    it('should label the button in Hungarian, named for the row it is written against', () => {
      const fixture = render(openDay());

      expect(pairButton(fixture)!.getAttribute('aria-label')).toBe('Korrekció párosítása – Bolt');
    });

    it('should open the form on the transaction it was pressed for', () => {
      const fixture = render(openDay());

      expect(fixture.nativeElement.querySelector('app-correction-dialog')).toBeNull();

      const dialog = openForm(fixture);

      expect(dialog.componentInstance.pairWith()).toEqual(transaction);
      // A new correction, not an edit of one: the row it claims is not a row it replaces.
      expect(dialog.componentInstance.correction()).toBeNull();
    });

    /** Only the row's own button means a claim; the other two openings of the form mean none. */
    it('should claim nothing when the form is opened from the day summary or a correction', () => {
      const fixture = render(
        details({
          ...openDay(),
          corrections: [
            {
              id: 3,
              category: 'Élelmiszer',
              comment: 'készpénz',
              amount: -500,
              onlyMove: false,
              generated: false,
              pairedTransactionIds: [],
            },
          ],
        }),
      );

      // Opened from the row first, so what follows is the form being reopened on something else.
      const dialog = openForm(fixture);
      dialog.componentInstance.cancelled.emit();
      fixture.detectChanges();

      // Each opening builds a form of its own, and each reads the categories for its picker.
      const reopen = (button: string) => {
        fixture.nativeElement.querySelector(button).click();
        fixture.detectChanges();

        httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
        fixture.detectChanges();

        const reopened = fixture.debugElement.query(
          (node) => node.name === 'app-correction-dialog',
        );
        expect(reopened.componentInstance.pairWith()).toBeNull();
        reopened.componentInstance.cancelled.emit();
        fixture.detectChanges();
      };

      reopen('.summary .add-correction');
      reopen('.corrections .edit-correction');
    });

    it('should list the stored correction and fade what it claims, without reloading the day', () => {
      const fixture = render(openDay());
      const dialog = openForm(fixture);

      dialog.componentInstance.saved.emit({
        id: 11,
        category: 'Élelmiszer',
        comment: 'bolti vásárlás',
        amount: -3200,
        onlyMove: false,
        generated: false,
        pairedTransactionIds: [7],
      });
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
      expect(textOf(fixture, '.corrections tbody .comment')).toBe('bolti vásárlás');
      // Stored already claiming the row, so it is not flagged for a second look -- and the row it
      // claims reads as spoken for.
      expect(fixture.nativeElement.querySelectorAll('.corrections .unpaired')).toHaveLength(0);
      expect(fixture.nativeElement.querySelectorAll('.transactions .recategorised')).toHaveLength(
        1,
      );
    });

    /** A transaction can be split across several corrections, so a claimed row still offers it. */
    it('should keep offering the button on a transaction a correction already claims', () => {
      const fixture = render(
        details({
          ...openDay(),
          corrections: [
            {
              id: 3,
              category: 'Élelmiszer',
              comment: 'készpénz',
              amount: -3200,
              onlyMove: false,
              generated: false,
              pairedTransactionIds: [7],
            },
          ],
        }),
      );

      expect(pairButton(fixture)).not.toBeNull();
    });
  });

  describe('editing a correction', () => {
    const stored = {
      id: 3,
      category: 'Élelmiszer',
      comment: 'készpénz',
      amount: -500,
      onlyMove: false,
      generated: false,
      pairedTransactionIds: [],
    };

    const openDay = (overrides: Partial<DayDetails> = {}) =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
          unpairedSpend: 0,
        },
        corrections: [stored],
        ...overrides,
      });

    const editButton = (fixture: ComponentFixture<DayDetailsPanelComponent>): HTMLElement | null =>
      fixture.nativeElement.querySelector('.corrections .edit-correction');

    /** Presses the row's edit button and answers the categories the form loads with. */
    const openForm = (fixture: ComponentFixture<DayDetailsPanelComponent>) => {
      editButton(fixture)!.click();
      fixture.detectChanges();

      httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
      fixture.detectChanges();

      return fixture.debugElement.query((node) => node.name === 'app-correction-dialog');
    };

    /** Beside the delete button, which is the other thing done to the whole correction. */
    it('should offer the button at the end of the row', () => {
      const fixture = render(openDay());

      const cells = fixture.nativeElement.querySelectorAll('.corrections tbody tr td');
      const last = cells[cells.length - 1];
      expect(last.classList.contains('row-actions')).toBe(true);
      expect(last.querySelector('.edit-correction')).not.toBeNull();
      expect(last.querySelector('.delete-correction')).not.toBeNull();
    });

    /** A settled day takes no edit, and the server would refuse this one too. */
    it('should offer no button on a reviewed day', () => {
      const fixture = render(details({ corrections: [stored] }));

      expect(editButton(fixture)).toBeNull();
    });

    it('should label the button in Hungarian, named for the row it opens', () => {
      const fixture = render(openDay());

      expect(editButton(fixture)!.getAttribute('aria-label')).toBe(
        'Korrekció szerkesztése – készpénz',
      );
    });

    it('should open the form on the row it was pressed for', () => {
      const fixture = render(openDay());

      expect(fixture.nativeElement.querySelector('app-correction-dialog')).toBeNull();

      const dialog = openForm(fixture);

      expect(dialog.componentInstance.correction()).toEqual(stored);
      expect(dialog.componentInstance.day().key).toBe(key);
    });

    /** The same form, opened on nothing: what it writes is a new row rather than this one. */
    it('should open the form on no correction when the day summary opens it', () => {
      const fixture = render(openDay());

      fixture.nativeElement.querySelector('.summary .add-correction').click();
      fixture.detectChanges();

      httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
      fixture.detectChanges();

      const dialog = fixture.debugElement.query((node) => node.name === 'app-correction-dialog');
      expect(dialog.componentInstance.correction()).toBeNull();
    });

    it('should replace the row with what came back, without reloading the day', () => {
      const fixture = render(openDay());
      const dialog = openForm(fixture);

      dialog.componentInstance.saved.emit({ ...stored, category: 'Lakás', comment: 'bérleti díj' });
      fixture.detectChanges();

      httpMock.expectNone(url);
      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
      // One row still, saying what the edit made it say -- not a second one beside it.
      expect(fixture.nativeElement.querySelectorAll('.corrections tbody tr')).toHaveLength(1);
      expect(textOf(fixture, '.corrections tbody td.category')).toBe('Lakás');
      expect(textOf(fixture, '.corrections tbody .comment')).toBe('bérleti díj');
    });

    it('should close the form on a cancel, leaving the row as it was', () => {
      const fixture = render(openDay());
      const dialog = openForm(fixture);

      dialog.componentInstance.cancelled.emit();
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('dialog')).toBeNull();
      expect(textOf(fixture, '.corrections tbody .comment')).toBe('készpénz');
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

    // The categories are the panel's own, read once for whatever day it comes to show.
    flushCategories();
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

  /**
   * Ticking the review checkbox in the list beside the panel settles the day: what it may edit
   * changes with that flag, so the open day is read again rather than going on offering buttons
   * the server would now refuse.
   */
  it('should read the day again when it is settled while its details are open', () => {
    const open = { ...day(), balance: { ...day().balance!, reviewed: false } };
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', open);
    fixture.detectChanges();

    flushCategories();
    httpMock.expectOne(url).flush(details({ balance: open.balance }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-correction')).not.toBeNull();

    fixture.componentRef.setInput('day', day());
    fixture.detectChanges();

    httpMock.expectOne(url).flush(details());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-correction')).toBeNull();
    expect(textOf(fixture, '.flag.reviewed')).toBe('ellenőrzött');
  });

  /**
   * A day read while the review was still being written comes back as it was a moment ago. The
   * checkbox is what the user just set, so that is what the panel keeps to.
   */
  it('should keep to the checkbox when the day comes back from before the tick', () => {
    const open = { ...day(), balance: { ...day().balance!, reviewed: false } };
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', open);
    fixture.detectChanges();

    flushCategories();
    httpMock.expectOne(url).flush(details({ balance: open.balance }));
    fixture.detectChanges();

    fixture.componentRef.setInput('day', day());
    fixture.detectChanges();

    httpMock.expectOne(url).flush(details({ balance: open.balance }));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-correction')).toBeNull();
    expect(textOf(fixture, '.flag.reviewed')).toBe('ellenőrzött');
  });

  it('should offer a Hungarian retry when the request fails', () => {
    const fixture = TestBed.createComponent(DayDetailsPanelComponent);
    fixture.componentRef.setInput('day', day());
    fixture.detectChanges();

    flushCategories();
    httpMock.expectOne(url).flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(textOf(fixture, '.status.error')).toContain('nem sikerült');

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();

    httpMock.expectOne(url).flush(details());
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.status.error')).toBeNull();
  });

  /**
   * Every write to a correction has the server work out the balance of each projected day again --
   * a correction standing on such a day is part of what it is worth. The panel does not reload for
   * that: it knows what became of the row, and the figures that moved are the month list's to
   * show, so it says only that they moved.
   */
  describe('telling the list its balances moved', () => {
    const openDay = () =>
      details({
        balance: {
          date: key,
          balance: 4818549,
          balanceSetManually: false,
          predicted: false,
          reviewed: false,
          unpairedSpend: 0,
        },
        corrections: [
          {
            id: 3,
            category: 'Élelmiszer',
            comment: 'korrekció 3',
            amount: -500,
            onlyMove: false,
            generated: false,
            pairedTransactionIds: [],
          },
        ],
      });

    it('should say so after a correction is written from the form', () => {
      const fixture = render(openDay());
      const changed = vi.fn();
      fixture.componentInstance.balancesChanged.subscribe(changed);

      fixture.nativeElement.querySelector('.summary .add-correction').click();
      fixture.detectChanges();
      httpMock.expectOne('/api/categories').flush([{ id: 1, name: 'Élelmiszer' }]);
      fixture.detectChanges();

      fixture.debugElement
        .query((node) => node.name === 'app-correction-dialog')
        .componentInstance.saved.emit({
          id: 11,
          category: 'Élelmiszer',
          comment: 'készpénz',
          amount: -500,
          onlyMove: false,
          generated: false,
          pairedTransactionIds: [],
        });
      fixture.detectChanges();

      expect(changed).toHaveBeenCalledTimes(1);
      // And still no reload of the day: the row is the panel's own to place.
      httpMock.expectNone(url);
    });

    it('should say so after a correction is deleted', () => {
      const fixture = render(openDay());
      const changed = vi.fn();
      fixture.componentInstance.balancesChanged.subscribe(changed);

      fixture.nativeElement.querySelector('.corrections .delete-correction').click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3`)
        .flush(null, { status: 204, statusText: 'No Content' });
      fixture.detectChanges();

      expect(changed).toHaveBeenCalledTimes(1);
    });

    /** Nothing was written, so no balance moved and there is nothing to read again. */
    it('should say nothing when the write does not land', () => {
      const fixture = render(openDay());
      const changed = vi.fn();
      fixture.componentInstance.balancesChanged.subscribe(changed);

      fixture.nativeElement.querySelector('.corrections .delete-correction').click();
      fixture.detectChanges();

      httpMock
        .expectOne(`/api/daily-balances/${key}/corrections/3`)
        .flush('boom', { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(changed).not.toHaveBeenCalled();
    });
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
