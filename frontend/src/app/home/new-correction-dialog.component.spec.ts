import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { DayCorrection } from './daily-balance.model';
import { DayEntry } from './month.model';
import { NewCorrectionDialogComponent } from './new-correction-dialog.component';

describe('NewCorrectionDialogComponent', () => {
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

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NewCorrectionDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  /** Creates the dialog and answers the one request it opens with. */
  function render(
    categories = [
      { id: 1, name: 'Élelmiszer' },
      { id: 2, name: 'Lakás' },
    ],
  ): ComponentFixture<NewCorrectionDialogComponent> {
    const fixture = TestBed.createComponent(NewCorrectionDialogComponent);
    fixture.componentRef.setInput('day', day);
    fixture.detectChanges();

    httpMock.expectOne(categoriesUrl).flush(categories);
    fixture.detectChanges();

    return fixture;
  }

  const el = <T extends HTMLElement>(
    fixture: ComponentFixture<NewCorrectionDialogComponent>,
    selector: string,
  ): T => fixture.nativeElement.querySelector(selector)!;

  /** Types into a field the way the browser does: set the value, then fire the event. */
  function type(
    fixture: ComponentFixture<NewCorrectionDialogComponent>,
    selector: string,
    value: string,
  ): void {
    const field = el<HTMLInputElement | HTMLSelectElement>(fixture, selector);
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input'));
    fixture.detectChanges();
  }

  /** Fills every field with a valid correction, leaving only the button to press. */
  function fill(fixture: ComponentFixture<NewCorrectionDialogComponent>): void {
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
    const added = vi.fn();
    fixture.componentInstance.added.subscribe(added);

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

    expect(added).toHaveBeenCalledWith(stored);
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
    const added = vi.fn();
    fixture.componentInstance.added.subscribe(added);

    fill(fixture);
    el<HTMLButtonElement>(fixture, '.save').click();
    fixture.detectChanges();

    httpMock.expectOne(correctionsUrl).flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(el(fixture, '.save-error').textContent!.trim()).toBe(
      'A korrekció mentése nem sikerült.',
    );
    expect(added).not.toHaveBeenCalled();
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
    const fixture = TestBed.createComponent(NewCorrectionDialogComponent);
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
});
