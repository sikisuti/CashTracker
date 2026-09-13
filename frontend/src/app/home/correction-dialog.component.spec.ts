import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DayCorrection, DayTransaction, UpcomingCorrection } from './daily-balance.model';
import { DayEntry } from './month.model';
import { CorrectionDialogComponent } from './correction-dialog.component';

/** Non-breaking space -- what the `hu` locale uses to group thousands. */
const NBSP = ' ';

describe('CorrectionDialogComponent', () => {
  let httpMock: HttpTestingController;

  const key = '2026-08-19';
  const categoriesUrl = '/api/categories';
  const correctionsUrl = `/api/daily-balances/${key}/corrections`;

  const day: DayEntry = {
    key,
    date: new Date(2026, 7, 19),
    weekend: false,
    balance: {
      date: key,
      balance: 4818549,
      balanceSetManually: false,
      predicted: false,
      reviewed: false,
      unpairedSpend: 0,
    },
  };

  const stored: DayCorrection = {
    id: 11,
    category: 'Élelmiszer',
    comment: 'készpénz',
    amount: -500,
    onlyMove: false,
    generated: false,
    pairedTransactionIds: [],
  };

  const transaction: DayTransaction = {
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

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CorrectionDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  /**
   * Creates the dialog and answers the one request it opens with. Given a correction, it opens on
   * that one; given none, on a new one -- the same form either way, which is the point of it.
   */
  function render(
    correction: DayCorrection | null = null,
    categories = [
      { id: 1, name: 'Élelmiszer' },
      { id: 2, name: 'Lakás' },
    ],
    pairWith: DayTransaction | null = null,
    upcoming: UpcomingCorrection[] = [],
  ): ComponentFixture<CorrectionDialogComponent> {
    const fixture = TestBed.createComponent(CorrectionDialogComponent);
    fixture.componentRef.setInput('day', day);
    fixture.componentRef.setInput('correction', correction);
    fixture.componentRef.setInput('pairWith', pairWith);
    fixture.detectChanges();

    httpMock.expectOne(categoriesUrl).flush(categories);
    // Only a form opened against a filed transaction asks what stands on the days ahead.
    if (pairWith?.category) {
      upcomingRequest(pairWith.category).flush(upcoming);
    }
    fixture.detectChanges();

    return fixture;
  }

  /** The one request for the corrections standing on the days after this one, under a category. */
  const upcomingRequest = (category: string) =>
    httpMock.expectOne(
      (request) =>
        request.url === `${correctionsUrl}/upcoming` && request.params.get('category') === category,
    );

  const el = <T extends HTMLElement>(
    fixture: ComponentFixture<CorrectionDialogComponent>,
    selector: string,
  ): T => fixture.nativeElement.querySelector(selector)!;

  /** Types into a field the way the browser does: set the value, then fire the event. */
  function type(
    fixture: ComponentFixture<CorrectionDialogComponent>,
    selector: string,
    value: string,
  ): void {
    const field = el<HTMLInputElement | HTMLSelectElement>(fixture, selector);
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input'));
    fixture.detectChanges();
  }

  /** Fills every field with a valid correction, leaving only the button to press. */
  function fill(fixture: ComponentFixture<CorrectionDialogComponent>): void {
    type(fixture, '.category', 'Élelmiszer');
    type(fixture, '.comment', 'készpénz');
    type(fixture, '.amount', '-500');
  }

  it('should be a modal, unlike the panel it is opened from', () => {
    const fixture = render();

    expect(el(fixture, 'dialog')).not.toBeNull();
    expect(el(fixture, '.dialog-header h2').textContent!.trim()).toBe('Új korrekció');
    // The panel behind is dimmed, so the dialog says which day it is adding to.
    expect(el(fixture, '.dialog-header .day').textContent!.trim()).toBe('2026 aug. 19');
  });

  it('should offer every category as it was given them', () => {
    const fixture = render();

    const options = [...el<HTMLSelectElement>(fixture, '.category').options];
    expect(options.map((option) => option.textContent!.trim())).toEqual([
      'Válassz kategóriát',
      'Élelmiszer',
      'Lakás',
    ]);
    // The placeholder is not a category -- it cannot be chosen back into.
    expect(options[0].disabled).toBe(true);
  });

  it('should not offer to save until every field is filled', () => {
    const fixture = render();
    const save = el<HTMLButtonElement>(fixture, '.save');

    expect(save.disabled).toBe(true);

    type(fixture, '.category', 'Élelmiszer');
    type(fixture, '.comment', 'készpénz');
    expect(save.disabled).toBe(true);

    type(fixture, '.amount', '-500');
    expect(save.disabled).toBe(false);
  });

  /** A correction of nought forints is a typo, not an omission -- but it is a filled field. */
  it('should count a zero amount as filled and a blank comment as not', () => {
    const fixture = render();
    fill(fixture);

    type(fixture, '.amount', '0');
    expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(false);

    type(fixture, '.comment', '   ');
    expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(true);
  });

  it('should post the filled fields and report the stored correction back', () => {
    const fixture = render();
    const saved = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);

    fill(fixture);
    el<HTMLInputElement>(fixture, '.only-move').click();
    fixture.detectChanges();

    el<HTMLButtonElement>(fixture, '.save').click();
    fixture.detectChanges();

    const request = httpMock.expectOne(correctionsUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      category: 'Élelmiszer',
      comment: 'készpénz',
      amount: -500,
      onlyMove: true,
    });

    request.flush(stored);
    fixture.detectChanges();

    expect(saved).toHaveBeenCalledWith(stored);
  });

  it('should trim the comment before sending it', () => {
    const fixture = render();

    type(fixture, '.category', 'Élelmiszer');
    type(fixture, '.comment', '  készpénz  ');
    type(fixture, '.amount', '-500');
    el<HTMLButtonElement>(fixture, '.save').click();
    fixture.detectChanges();

    const request = httpMock.expectOne(correctionsUrl);
    expect(request.request.body.comment).toBe('készpénz');

    request.flush(stored);
  });

  it('should report a failed save in Hungarian and keep what was typed', () => {
    const fixture = render();
    const saved = vi.fn();
    fixture.componentInstance.saved.subscribe(saved);

    fill(fixture);
    el<HTMLButtonElement>(fixture, '.save').click();
    fixture.detectChanges();

    httpMock.expectOne(correctionsUrl).flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(el(fixture, '.save-error').textContent!.trim()).toBe(
      'A korrekció mentése nem sikerült.',
    );
    expect(saved).not.toHaveBeenCalled();
    // Nothing was stored, so the form is still filled and can be sent again.
    expect(el<HTMLInputElement>(fixture, '.comment').value).toBe('készpénz');
    expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(false);
  });

  it('should hold the fields while the save is in flight', () => {
    const fixture = render();

    fill(fixture);
    el<HTMLButtonElement>(fixture, '.save').click();
    fixture.detectChanges();

    expect(el<HTMLInputElement>(fixture, '.comment').disabled).toBe(true);
    expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(true);
    expect(el(fixture, '.save').textContent!.trim()).toBe('Mentés…');

    httpMock.expectOne(correctionsUrl).flush(stored);
  });

  it('should offer a Hungarian retry when the categories cannot be loaded', () => {
    const fixture = TestBed.createComponent(CorrectionDialogComponent);
    fixture.componentRef.setInput('day', day);
    fixture.detectChanges();

    httpMock.expectOne(categoriesUrl).flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(el(fixture, '.categories-error').textContent).toContain('nem sikerült');

    el<HTMLButtonElement>(fixture, '.retry').click();
    fixture.detectChanges();

    httpMock.expectOne(categoriesUrl).flush([{ id: 1, name: 'Élelmiszer' }]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.categories-error')).toBeNull();
    expect(el<HTMLSelectElement>(fixture, '.category').options).toHaveLength(2);
  });

  it('should report a cancel back to its host without storing anything', () => {
    const fixture = render();
    const cancelled = vi.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);

    fill(fixture);
    el<HTMLButtonElement>(fixture, '.cancel').click();
    fixture.detectChanges();

    expect(cancelled).toHaveBeenCalled();
    httpMock.expectNone(correctionsUrl);
  });

  /** Esc reaches the dialog itself; the host is told the same way the buttons tell it. */
  it('should report a cancel when the dialog is dismissed', () => {
    const fixture = render();
    const cancelled = vi.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);

    el(fixture, 'dialog').dispatchEvent(new Event('cancel'));
    fixture.detectChanges();

    expect(cancelled).toHaveBeenCalled();
  });

  describe('writing one against a transaction', () => {
    const against = (
      claimed: DayTransaction = transaction,
      categories = [
        { id: 1, name: 'Élelmiszer' },
        { id: 2, name: 'Lakás' },
      ],
    ) => render(null, categories, claimed);

    /** The two the transaction can answer for; the comment is what the money was actually for. */
    it('should open filled with the transaction it is written against', () => {
      const fixture = against();

      expect(el(fixture, '.dialog-header h2').textContent!.trim()).toBe('Új korrekció');
      expect(el<HTMLSelectElement>(fixture, '.category').value).toBe('Élelmiszer');
      expect(el<HTMLInputElement>(fixture, '.amount').value).toBe('-3200');
      expect(el<HTMLInputElement>(fixture, '.comment').value).toBe('');
      // The one field it cannot fill is the one still to be answered.
      expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(true);
    });

    /** The claim is why the form is open, so it is shown rather than left to be assumed. */
    it('should name the transaction it will claim', () => {
      const fixture = against();

      expect(el(fixture, '.claims').textContent).toContain('Párosított tranzakció');
      expect(
        el(fixture, '.claims .claimed')
          .textContent!.replace(/[ \n]+/g, ' ')
          .trim(),
      ).toBe(`Bolt · -3${NBSP}200${NBSP}Ft`);
    });

    it('should show nothing of the sort when it claims nothing', () => {
      const fixture = render();

      expect(fixture.nativeElement.querySelector('.claims')).toBeNull();
    });

    /** Otherwise the correction would open filed under nothing, beside a transaction that is not. */
    it('should offer a category the table no longer holds, for the transaction that carries it', () => {
      const fixture = against({ ...transaction, category: 'Régi' });

      expect(
        [...el<HTMLSelectElement>(fixture, '.category').options].map((option) =>
          option.textContent!.trim(),
        ),
      ).toEqual(['Válassz kategóriát', 'Régi', 'Élelmiszer', 'Lakás']);
      expect(el<HTMLSelectElement>(fixture, '.category').value).toBe('Régi');
    });

    it('should post the claim together with the fields', () => {
      const fixture = against();
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);

      type(fixture, '.comment', 'bolti vásárlás');
      el<HTMLButtonElement>(fixture, '.save').click();
      fixture.detectChanges();

      const request = httpMock.expectOne(correctionsUrl);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        category: 'Élelmiszer',
        comment: 'bolti vásárlás',
        amount: -3200,
        onlyMove: false,
        pairedTransactionIds: [7],
      });

      const stored7 = { ...stored, amount: -3200, pairedTransactionIds: [7] };
      request.flush(stored7);
      fixture.detectChanges();

      expect(saved).toHaveBeenCalledWith(stored7);
    });

    /**
     * A correction may be worth less than the transaction it points at, and filed elsewhere than
     * it -- both are why the fields opened filled rather than fixed.
     */
    it('should send the category and amount as they were changed', () => {
      const fixture = against();

      type(fixture, '.category', 'Lakás');
      type(fixture, '.comment', 'rezsi');
      type(fixture, '.amount', '-1200');
      el<HTMLButtonElement>(fixture, '.save').click();
      fixture.detectChanges();

      const request = httpMock.expectOne(correctionsUrl);
      expect(request.request.body).toEqual({
        category: 'Lakás',
        comment: 'rezsi',
        amount: -1200,
        onlyMove: false,
        pairedTransactionIds: [7],
      });

      request.flush(stored);
    });
  });

  describe('rewriting a stored correction', () => {
    const oneCorrectionUrl = `${correctionsUrl}/11`;

    it('should open filled with what the correction says, and say that it is editing one', () => {
      const fixture = render(stored);

      expect(el(fixture, '.dialog-header h2').textContent!.trim()).toBe('Korrekció szerkesztése');
      expect(el<HTMLSelectElement>(fixture, '.category').value).toBe('Élelmiszer');
      expect(el<HTMLInputElement>(fixture, '.comment').value).toBe('készpénz');
      expect(el<HTMLInputElement>(fixture, '.amount').value).toBe('-500');
      expect(el<HTMLInputElement>(fixture, '.only-move').checked).toBe(false);
      // Filled from the start, so there is nothing to type before it can be sent again.
      expect(el<HTMLButtonElement>(fixture, '.save').disabled).toBe(false);
      expect(el(fixture, '.save').textContent!.trim()).toBe('Mentés');
    });

    /** A picker that did not hold it would show the row as filed under something else. */
    it('should offer a category the table no longer holds, for the row that carries it', () => {
      const fixture = render({ ...stored, category: 'Régi' });

      const options = [...el<HTMLSelectElement>(fixture, '.category').options];
      expect(options.map((option) => option.textContent!.trim())).toEqual([
        'Válassz kategóriát',
        'Régi',
        'Élelmiszer',
        'Lakás',
      ]);
      expect(el<HTMLSelectElement>(fixture, '.category').value).toBe('Régi');
    });

    it('should put the changed fields to the correction and report the stored row back', () => {
      const fixture = render(stored);
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);

      type(fixture, '.category', 'Lakás');
      type(fixture, '.amount', '-12000');
      el<HTMLInputElement>(fixture, '.only-move').click();
      fixture.detectChanges();

      el<HTMLButtonElement>(fixture, '.save').click();
      fixture.detectChanges();

      const request = httpMock.expectOne(oneCorrectionUrl);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        category: 'Lakás',
        comment: 'készpénz',
        amount: -12000,
        onlyMove: true,
      });

      const rewritten = { ...stored, category: 'Lakás', amount: -12000, onlyMove: true };
      request.flush(rewritten);
      fixture.detectChanges();

      expect(saved).toHaveBeenCalledWith(rewritten);
      // Nothing was added: the row it was opened on is the row it wrote.
      httpMock.expectNone(correctionsUrl);
    });

    it('should report a failed save in Hungarian and keep what was typed', () => {
      const fixture = render(stored);

      type(fixture, '.comment', 'bankkártya');
      el<HTMLButtonElement>(fixture, '.save').click();
      fixture.detectChanges();

      httpMock
        .expectOne(oneCorrectionUrl)
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el(fixture, '.save-error').textContent!.trim()).toBe(
        'A korrekció mentése nem sikerült.',
      );
      expect(el<HTMLInputElement>(fixture, '.comment').value).toBe('bankkártya');
    });
  });

  describe('bringing a correction forward onto the transaction', () => {
    const later: UpcomingCorrection[] = [
      {
        id: 21,
        date: '2026-09-01',
        category: 'Élelmiszer',
        comment: 'nagybevásárlás',
        amount: -22000,
      },
      { id: 22, date: '2026-09-08', category: 'Élelmiszer', comment: 'piac', amount: -8000 },
    ];

    const withLater = (upcoming = later, claimed: DayTransaction = transaction) =>
      render(
        null,
        [
          { id: 1, name: 'Élelmiszer' },
          { id: 2, name: 'Lakás' },
        ],
        claimed,
        upcoming,
      );

    const rows = (fixture: ComponentFixture<CorrectionDialogComponent>) =>
      [...fixture.nativeElement.querySelectorAll('.upcoming-row')] as HTMLButtonElement[];

    /** "Was this transaction the movement already expected?" -- nothing but a transaction asks it. */
    it('should offer no list at all when the form was not opened against a transaction', () => {
      const fixture = render();

      expect(el(fixture, '.upcoming')).toBeNull();
    });

    /** The three things a row is picked by: when it falls due, what it says, what it is worth. */
    it('should list what stands ahead under the transaction own category', () => {
      const fixture = withLater();
      const cell = (row: HTMLElement, selector: string) =>
        row.querySelector(selector)!.textContent!.trim();

      expect(
        rows(fixture).map((row) => [
          cell(row, '.upcoming-date'),
          cell(row, '.upcoming-comment'),
          cell(row, '.upcoming-amount'),
        ]),
      ).toEqual([
        ['2026 szept. 01', 'nagybevásárlás', `-22${NBSP}000${NBSP}Ft`],
        ['2026 szept. 08', 'piac', `-8${NBSP}000${NBSP}Ft`],
      ]);
    });

    /** An unfiled row matches no category, so there is no question to put to the server. */
    it('should ask for nothing when the transaction is filed under nothing', () => {
      const fixture = render(null, [{ id: 1, name: 'Élelmiszer' }], {
        ...transaction,
        category: null,
      });

      expect(el(fixture, '.upcoming')).not.toBeNull();
      expect(el(fixture, '.upcoming-status').textContent!.trim()).toBe(
        'Nincs későbbi korrekció ebben a kategóriában.',
      );
    });

    it('should say so rather than showing an empty box when nothing stands ahead', () => {
      const fixture = withLater([]);

      expect(rows(fixture)).toHaveLength(0);
      expect(el(fixture, '.upcoming-status').textContent!.trim()).toBe(
        'Nincs későbbi korrekció ebben a kategóriában.',
      );
    });

    /** A single click only moves along the list: this one moves money, so it takes two. */
    it('should write nothing on a single click', () => {
      const fixture = withLater();

      rows(fixture)[0].click();
      fixture.detectChanges();

      httpMock.expectNone(() => true);
    });

    it('should file the double-clicked correction under this day, claiming the transaction', () => {
      const fixture = withLater();
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);

      rows(fixture)[1].dispatchEvent(new MouseEvent('dblclick'));
      fixture.detectChanges();

      // Addressed at the day the correction is being taken from, as every other edit to one is.
      const request = httpMock.expectOne(
        '/api/daily-balances/2026-09-08/corrections/22/claimed-transaction',
      );
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ transactionId: 7 });

      // The stored row is the whole answer: it is worth what it claims, and it is on this day now.
      const claimed: DayCorrection = {
        id: 22,
        category: 'Élelmiszer',
        comment: 'piac',
        amount: -3200,
        onlyMove: false,
        generated: true,
        pairedTransactionIds: [7],
      };
      request.flush(claimed);
      fixture.detectChanges();

      expect(saved).toHaveBeenCalledWith(claimed);
    });

    /** Nothing was written, so the form is still there to be filled in by hand instead. */
    it('should report a failed bring-forward and leave the list standing', () => {
      const fixture = withLater();
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);

      rows(fixture)[0].dispatchEvent(new MouseEvent('dblclick'));
      fixture.detectChanges();

      httpMock
        .expectOne('/api/daily-balances/2026-09-01/corrections/21/claimed-transaction')
        .flush('nem', { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();

      expect(saved).not.toHaveBeenCalled();
      expect(el(fixture, '.upcoming .error').textContent).toContain('áthozása nem sikerült');
      expect(rows(fixture)).toHaveLength(2);
      // The fields are as the transaction left them: a comment away from being sent by hand.
      expect(el<HTMLSelectElement>(fixture, '.category').value).toBe('Élelmiszer');
      expect(el<HTMLInputElement>(fixture, '.amount').value).toBe('-3200');
    });

    it('should offer a retry when the list itself cannot be loaded', () => {
      const fixture = TestBed.createComponent(CorrectionDialogComponent);
      fixture.componentRef.setInput('day', day);
      fixture.componentRef.setInput('correction', null);
      fixture.componentRef.setInput('pairWith', transaction);
      fixture.detectChanges();

      httpMock.expectOne(categoriesUrl).flush([{ id: 1, name: 'Élelmiszer' }]);
      upcomingRequest('Élelmiszer').flush('hiba', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(el(fixture, '.upcoming .error').textContent).toContain('betöltése nem sikerült');

      el<HTMLButtonElement>(fixture, '.upcoming .retry').click();
      fixture.detectChanges();

      upcomingRequest('Élelmiszer').flush(later);
      fixture.detectChanges();

      expect(rows(fixture)).toHaveLength(2);
      expect(el(fixture, '.upcoming .error')).toBeNull();
    });
  });
});
