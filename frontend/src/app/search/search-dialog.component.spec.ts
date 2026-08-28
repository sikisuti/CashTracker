import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOCALE_PROVIDERS } from '../locale';
import { SearchDialogComponent } from './search-dialog.component';
import { SearchHit } from './search-hit.model';

describe('SearchDialogComponent', () => {
  let httpMock: HttpTestingController;

  const transaction: SearchHit = {
    kind: 'TRANSACTION',
    id: 1,
    date: '2026-08-25',
    dateTime: '2026-08-25T10:00:00',
    amount: -3000,
    category: 'Bevásárlás',
    comment: '6207387929 ALDI 32.SZ.',
    owner: 'ALDI Magyarország',
  };

  const correction: SearchHit = {
    kind: 'CORRECTION',
    id: 5,
    date: '2026-08-23',
    dateTime: null,
    amount: -1500,
    category: 'Bevásárlás',
    comment: 'ALDI szétosztás',
    owner: null,
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SearchDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), ...LOCALE_PROVIDERS],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function render(): ComponentFixture<SearchDialogComponent> {
    const fixture = TestBed.createComponent(SearchDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  function field(fixture: ComponentFixture<SearchDialogComponent>): HTMLInputElement {
    return fixture.nativeElement.querySelector('.text-input');
  }

  function searchButton(fixture: ComponentFixture<SearchDialogComponent>): HTMLButtonElement {
    return fixture.nativeElement.querySelector('.search');
  }

  function rows(fixture: ComponentFixture<SearchDialogComponent>): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.hit'));
  }

  /** Types into the field and presses the button, the way a person would. */
  function search(fixture: ComponentFixture<SearchDialogComponent>, text: string): void {
    const input = field(fixture);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    searchButton(fixture).click();
    fixture.detectChanges();
  }

  it('should ask for nothing until a search is made', () => {
    const fixture = render();

    // The dialog opens on a question, not on a list: nothing is requested and nothing is shown.
    expect(rows(fixture)).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.status')).toBeNull();
    httpMock.expectNone(() => true);
  });

  it('should refuse to search for nothing', () => {
    const fixture = render();

    expect(searchButton(fixture).disabled).toBe(true);

    // Space is not a search term either.
    const input = field(fixture);
    input.value = '   ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(searchButton(fixture).disabled).toBe(true);
  });

  it('should send the typed text, trimmed, to the search endpoint', () => {
    const fixture = render();
    search(fixture, '  aldi  ');

    const request = httpMock.expectOne((candidate) => candidate.url === '/api/search');
    expect(request.request.params.get('text')).toBe('aldi');
    request.flush([]);
  });

  it('should list both kinds of hit in the order the server gives them', () => {
    const fixture = render();
    search(fixture, 'aldi');
    httpMock
      .expectOne((candidate) => candidate.url === '/api/search')
      .flush([transaction, correction]);
    fixture.detectChanges();

    const listed = rows(fixture);
    expect(listed).toHaveLength(2);
    expect(listed[0].querySelector('.comment')!.textContent).toContain('ALDI 32.SZ.');
    // The owner is what a transaction is found by as much as its comment, so it is shown.
    expect(listed[0].querySelector('.owner')!.textContent).toContain('ALDI Magyarország');
    expect(listed[0].classList.contains('correction')).toBe(false);

    // A correction has no counterparty.
    expect(listed[1].querySelector('.owner')).toBeNull();
    expect(listed[1].classList.contains('correction')).toBe(true);
  });

  it('should say of every row which of the two kinds it is', () => {
    const fixture = render();
    search(fixture, 'aldi');
    httpMock
      .expectOne((candidate) => candidate.url === '/api/search')
      .flush([transaction, correction]);
    fixture.detectChanges();

    // Both kinds are named, not only the rarer one: the list mixes two tables, and which one a row
    // came from should not have to be inferred from what it is missing.
    const kinds = rows(fixture).map((row) => row.querySelector('.kind')!.textContent!.trim());
    expect(kinds).toEqual(['tranzakció', 'korrekció']);
  });

  it('should mark a transaction no category has been worked out for', () => {
    const fixture = render();
    search(fixture, 'aldi');
    httpMock
      .expectOne((candidate) => candidate.url === '/api/search')
      .flush([{ ...transaction, category: null }]);
    fixture.detectChanges();

    expect(rows(fixture)[0].querySelector('.uncategorised')).toBeTruthy();
  });

  it('should name the term nothing was found for', () => {
    const fixture = render();
    search(fixture, 'nincsilyen');
    httpMock.expectOne((candidate) => candidate.url === '/api/search').flush([]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.empty').textContent).toContain('nincsilyen');
  });

  it('should report a failed search and keep no hits under it', () => {
    const fixture = render();
    search(fixture, 'aldi');
    httpMock.expectOne((candidate) => candidate.url === '/api/search').flush([transaction]);
    fixture.detectChanges();
    expect(rows(fixture)).toHaveLength(1);

    search(fixture, 'pékség');
    httpMock
      .expectOne((candidate) => candidate.url === '/api/search')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.search-error')).toBeTruthy();
    // The earlier hits do not answer to the new term, so they go with the failed search.
    expect(rows(fixture)).toHaveLength(0);
  });

  it('should search again from the retry button', () => {
    const fixture = render();
    search(fixture, 'aldi');
    httpMock
      .expectOne((candidate) => candidate.url === '/api/search')
      .flush('boom', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.retry').click();
    fixture.detectChanges();

    const retried = httpMock.expectOne((candidate) => candidate.url === '/api/search');
    expect(retried.request.params.get('text')).toBe('aldi');
    retried.flush([transaction]);
  });

  it('should tell its host when it is closed', () => {
    const fixture = render();
    let closed = false;
    fixture.componentInstance.closed.subscribe(() => (closed = true));

    fixture.nativeElement.querySelector('.close').click();

    expect(closed).toBe(true);
  });
});
