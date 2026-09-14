import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Saving } from './saving.model';
import { SavingsDialogComponent } from './savings-dialog.component';

describe('SavingsDialogComponent', () => {
  let httpMock: HttpTestingController;
  let dataRefresh: DataRefreshService;

  const stored: Saving[] = [
    { id: 10, from: '2024-07-01', to: '2025-12-31', amount: 400_000, comment: 'Megtakarítás' },
    { id: 11, from: '2025-12-31', to: null, amount: 3_000_000, comment: 'Állampapír' },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SavingsDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    dataRefresh = TestBed.inject(DataRefreshService);
  });

  afterEach(() => httpMock.verify());

  /** The dialog with its load answered, which is how it stands when it is first looked at. */
  function render(savings: Saving[] = stored): ComponentFixture<SavingsDialogComponent> {
    const fixture = TestBed.createComponent(SavingsDialogComponent);
    fixture.detectChanges();

    httpMock.expectOne('/api/savings').flush(savings);
    fixture.detectChanges();

    return fixture;
  }

  const rows = (fixture: ComponentFixture<SavingsDialogComponent>): HTMLElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('.saving'));

  const input = (
    fixture: ComponentFixture<SavingsDialogComponent>,
    selector: string,
  ): HTMLInputElement => fixture.nativeElement.querySelector(selector);

  const saveButton = (fixture: ComponentFixture<SavingsDialogComponent>): HTMLButtonElement =>
    fixture.nativeElement.querySelector('.save');

  /** Fills the form the way a person would, event by event. */
  function type(
    fixture: ComponentFixture<SavingsDialogComponent>,
    fields: { from?: string; to?: string; amount?: string; comment?: string },
  ): void {
    for (const [name, value] of Object.entries(fields)) {
      const field = input(fixture, `.${name}-input`);
      field.value = value;
      field.dispatchEvent(new Event('input'));
    }

    fixture.detectChanges();
  }

  it('should list the stored savings', () => {
    const fixture = render();

    expect(rows(fixture)).toHaveLength(2);
    expect(rows(fixture)[0].textContent).toContain('Megtakarítás');
  });

  /** A saving with no end is the figure standing now, and says so rather than showing a blank. */
  it('should name a saving with no closing date as a standing one', () => {
    const fixture = render();

    expect(rows(fixture)[1].querySelector('.open-ended')!.textContent).toContain('folyamatos');
  });

  it('should say so rather than showing an empty list when nothing is saved', () => {
    const fixture = render([]);

    expect(fixture.nativeElement.querySelector('.empty').textContent).toContain(
      'nincs egyetlen megtakarítás',
    );
  });

  it('should offer a retry when the savings cannot be loaded', () => {
    const fixture = TestBed.createComponent(SavingsDialogComponent);
    fixture.detectChanges();
    httpMock.expectOne('/api/savings').error(new ProgressEvent('error'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.load-error')).toBeTruthy();

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();
    httpMock.expectOne('/api/savings').flush(stored);
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(2);
  });

  it('should add a saving and list it in its place among the spans', () => {
    const fixture = render();
    const refresh = vi.spyOn(dataRefresh, 'refresh');

    type(fixture, { from: '2020-05-22', to: '2021-05-26', amount: '5000000', comment: 'Kötvény' });
    saveButton(fixture).click();

    const request = httpMock.expectOne('/api/savings');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      from: '2020-05-22',
      to: '2021-05-26',
      amount: 5_000_000,
      comment: 'Kötvény',
    });

    request.flush({
      id: 12,
      from: '2020-05-22',
      to: '2021-05-26',
      amount: 5_000_000,
      comment: 'Kötvény',
    });
    fixture.detectChanges();

    // Earliest span first, which is where the server would have put it too.
    expect(rows(fixture)).toHaveLength(3);
    expect(rows(fixture)[0].textContent).toContain('Kötvény');
    // The curve adds these figures to the balances it draws, and it is on another page.
    expect(refresh).toHaveBeenCalled();
  });

  /** An empty closing date is a saving that has not ended, not a saving ending on nothing. */
  it('should send no closing date for a saving that is still standing', () => {
    const fixture = render([]);

    type(fixture, { from: '2026-08-27', amount: '6000000', comment: 'Megtakarítás' });
    saveButton(fixture).click();

    expect(httpMock.expectOne('/api/savings').request.body.to).toBeNull();
  });

  it('should refuse to save until a start date and an amount are given', () => {
    const fixture = render([]);

    expect(saveButton(fixture).disabled).toBe(true);

    type(fixture, { from: '2026-08-27' });
    expect(saveButton(fixture).disabled).toBe(true);

    type(fixture, { amount: '1000' });
    expect(saveButton(fixture).disabled).toBe(false);
  });

  /**
   * The closing date is the first day the amount no longer counts, so one that is not after the
   * start covers no day at all. Said here rather than left to a failed request.
   */
  it('should refuse a span that covers no day, and say why', () => {
    const fixture = render([]);

    type(fixture, { from: '2026-08-27', to: '2026-08-27', amount: '1000' });

    expect(saveButton(fixture).disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('.span-error').textContent).toContain(
      'a kezdő dátum utánra kell esnie',
    );
  });

  it('should rewrite a stored saving in the same form', () => {
    const fixture = render();

    (rows(fixture)[0].querySelector('.edit') as HTMLButtonElement).click();
    fixture.detectChanges();

    // The form opens filled from the row, so an edit is a change to what is already there.
    expect(input(fixture, '.from-input').value).toBe('2024-07-01');
    expect(input(fixture, '.amount-input').value).toBe('400000');

    type(fixture, { amount: '450000' });
    saveButton(fixture).click();

    const request = httpMock.expectOne('/api/savings/10');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body.amount).toBe(450_000);

    request.flush({ ...stored[0], amount: 450_000 });
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(2);
    expect(rows(fixture)[0].querySelector('.amount')!.textContent).toContain('450');
    // And the form is empty again, ready to add rather than still holding the row it saved.
    expect(input(fixture, '.amount-input').value).toBe('');
  });

  it('should leave the stored row alone when an edit is abandoned', () => {
    const fixture = render();

    (rows(fixture)[0].querySelector('.edit') as HTMLButtonElement).click();
    fixture.detectChanges();
    type(fixture, { amount: '999' });
    fixture.nativeElement.querySelector('.cancel').click();
    fixture.detectChanges();

    expect(input(fixture, '.amount-input').value).toBe('');
    expect(rows(fixture)[0].querySelector('.amount')!.textContent).toContain('400');
  });

  it('should remove a saving', () => {
    const fixture = render();
    const refresh = vi.spyOn(dataRefresh, 'refresh');

    (rows(fixture)[1].querySelector('.remove') as HTMLButtonElement).click();

    httpMock.expectOne('/api/savings/11').flush(null);
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(1);
    expect(refresh).toHaveBeenCalled();
  });

  it('should keep the row and say so when a removal fails', () => {
    const fixture = render();

    (rows(fixture)[1].querySelector('.remove') as HTMLButtonElement).click();
    httpMock.expectOne('/api/savings/11').error(new ProgressEvent('error'));
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.remove-error')).toBeTruthy();
  });

  it('should say so when a saving cannot be written', () => {
    const fixture = render([]);

    type(fixture, { from: '2026-08-27', amount: '1000' });
    saveButton(fixture).click();
    httpMock.expectOne('/api/savings').error(new ProgressEvent('error'));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.write-error').textContent).toContain(
      'nem sikerült',
    );
  });

  it('should tell its host when it is closed', () => {
    const fixture = render();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);

    fixture.nativeElement.querySelector('.close').click();

    expect(closed).toHaveBeenCalled();
  });
});
