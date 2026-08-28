import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DataRefreshService } from '../shell/data-refresh.service';
import { Category } from './category.model';
import { MatchingRule } from './matching-rule.model';
import { MatchingRulesDialogComponent } from './matching-rules-dialog.component';

describe('MatchingRulesDialogComponent', () => {
  let httpMock: HttpTestingController;
  let dataRefresh: DataRefreshService;

  const rules: MatchingRule[] = [
    { id: 10, category: 'Számlák, rezsi', keyword: 'MVM' },
    { id: 11, category: 'Bevásárlás', keyword: 'ALDI' },
  ];

  const categories: Category[] = [
    { id: 1, name: 'Bevásárlás' },
    { id: 2, name: 'Számlák, rezsi' },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MatchingRulesDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    dataRefresh = TestBed.inject(DataRefreshService);
  });

  afterEach(() => httpMock.verify());

  /** The dialog with both its loads answered, which is how it stands when it is first looked at. */
  function render(stored: MatchingRule[] = rules): ComponentFixture<MatchingRulesDialogComponent> {
    const fixture = TestBed.createComponent(MatchingRulesDialogComponent);
    fixture.detectChanges();

    httpMock.expectOne('/api/category-matching-rules').flush(stored);
    httpMock.expectOne('/api/categories').flush(categories);
    fixture.detectChanges();
    return fixture;
  }

  function rows(fixture: ComponentFixture<MatchingRulesDialogComponent>): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.rule'));
  }

  function keywordInput(fixture: ComponentFixture<MatchingRulesDialogComponent>): HTMLInputElement {
    return fixture.nativeElement.querySelector('.keyword-input');
  }

  function categorySelect(
    fixture: ComponentFixture<MatchingRulesDialogComponent>,
  ): HTMLSelectElement {
    return fixture.nativeElement.querySelector('.category-input');
  }

  function addButton(fixture: ComponentFixture<MatchingRulesDialogComponent>): HTMLButtonElement {
    return fixture.nativeElement.querySelector('.add');
  }

  /** Fills the form the way a person would, event by event. */
  function type(
    fixture: ComponentFixture<MatchingRulesDialogComponent>,
    keyword: string,
    category: string,
  ): void {
    const input = keywordInput(fixture);
    input.value = keyword;
    input.dispatchEvent(new Event('input'));

    const select = categorySelect(fixture);
    select.value = category;
    select.dispatchEvent(new Event('change'));

    fixture.detectChanges();
  }

  function submit(fixture: ComponentFixture<MatchingRulesDialogComponent>): void {
    fixture.nativeElement.querySelector('.add-form').dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  it('should list the stored rules in the order they were read', () => {
    const fixture = render();

    expect(rows(fixture)).toHaveLength(2);
    expect(rows(fixture)[0].querySelector('.keyword')?.textContent?.trim()).toBe('MVM');
    expect(rows(fixture)[0].querySelector('.category')?.textContent?.trim()).toBe('Számlák, rezsi');
    expect(rows(fixture)[1].querySelector('.keyword')?.textContent?.trim()).toBe('ALDI');
  });

  it('should say so rather than showing an empty list when there are no rules yet', () => {
    const fixture = render([]);

    expect(rows(fixture)).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.empty').textContent).toContain('nincs');
  });

  it('should offer every category to file a new rule under', () => {
    const options = Array.from(categorySelect(render()).options).map((option) => option.value);

    expect(options).toEqual(['', 'Bevásárlás', 'Számlák, rezsi']);
  });

  it('should hold the add button until both a keyword and a category are given', () => {
    const fixture = render();

    expect(addButton(fixture).disabled).toBe(true);

    type(fixture, 'SPAR', '');
    expect(addButton(fixture).disabled).toBe(true);

    type(fixture, 'SPAR', 'Bevásárlás');
    expect(addButton(fixture).disabled).toBe(false);
  });

  it('should post the typed rule with its keyword trimmed', () => {
    const fixture = render();

    type(fixture, '  SPAR  ', 'Bevásárlás');
    submit(fixture);

    const request = httpMock.expectOne('/api/category-matching-rules');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ category: 'Bevásárlás', keyword: 'SPAR' });
    request.flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 0 });
  });

  it('should append the stored rule to the list, where it matches last', () => {
    const fixture = render();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 0 });
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(3);
    expect(rows(fixture)[2].querySelector('.keyword')?.textContent?.trim()).toBe('SPAR');
  });

  it('should report how many uncategorised transactions the new rule filed', () => {
    const fixture = render();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 7 });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-outcome').textContent).toContain(
      '7 besorolatlan tranzakció kapott kategóriát.',
    );
  });

  it('should say a rule matched nothing rather than leaving the count unmentioned', () => {
    const fixture = render();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 0 });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-outcome').textContent).toContain(
      'Nem illeszkedett rá egyetlen besorolatlan tranzakció sem.',
    );
  });

  it('should tell the rest of the app to read its data again once transactions were re-filed', () => {
    const fixture = render();
    const before = dataRefresh.revision();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 7 });
    fixture.detectChanges();

    expect(dataRefresh.revision()).toBeGreaterThan(before);
  });

  it('should not make the app reload for a rule that filed nothing', () => {
    const fixture = render();
    const before = dataRefresh.revision();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 0 });
    fixture.detectChanges();

    expect(dataRefresh.revision()).toBe(before);
  });

  it('should clear the keyword but keep the category, so a run of shops is quick to enter', () => {
    const fixture = render();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush({ rule: { id: 12, category: 'Bevásárlás', keyword: 'SPAR' }, categorised: 0 });
    fixture.detectChanges();

    expect(keywordInput(fixture).value).toBe('');
    expect(categorySelect(fixture).value).toBe('Bevásárlás');
  });

  it('should say plainly when the category already matches on that keyword', () => {
    const fixture = render();

    type(fixture, 'ALDI', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush('already there', { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-error').textContent).toContain(
      'Ez a kulcsszó már szerepel ennél a kategóriánál.',
    );
    expect(rows(fixture)).toHaveLength(2);
  });

  it('should leave a refused rule in the form to be corrected rather than typed afresh', () => {
    const fixture = render();

    type(fixture, 'ALDI', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush('already there', { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();

    expect(keywordInput(fixture).value).toBe('ALDI');
  });

  it('should drop the answer to the last add as soon as the form is edited again', () => {
    const fixture = render();

    type(fixture, 'ALDI', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .flush('already there', { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();

    type(fixture, 'SPAR', 'Bevásárlás');

    expect(fixture.nativeElement.querySelector('.add-error')).toBeNull();
  });

  it('should fall back to its own message when the failure is not a duplicate', () => {
    const fixture = render();

    type(fixture, 'SPAR', 'Bevásárlás');
    submit(fixture);
    httpMock
      .expectOne('/api/category-matching-rules')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.add-error').textContent).toContain(
      'A szabály mentése nem sikerült.',
    );
  });

  it('should delete a rule and drop it from the list', () => {
    const fixture = render();

    rows(fixture)[1].querySelector<HTMLButtonElement>('.remove')?.click();
    fixture.detectChanges();

    const request = httpMock.expectOne('/api/category-matching-rules/11');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    fixture.detectChanges();

    expect(rows(fixture).map((row) => row.querySelector('.keyword')?.textContent?.trim())).toEqual([
      'MVM',
    ]);
  });

  it('should keep the row and say so when the deletion fails', () => {
    const fixture = render();

    rows(fixture)[1].querySelector<HTMLButtonElement>('.remove')?.click();
    fixture.detectChanges();
    httpMock
      .expectOne('/api/category-matching-rules/11')
      .flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.remove-error')).toBeTruthy();
  });

  it('should hold every delete button while one deletion is in flight', () => {
    const fixture = render();

    rows(fixture)[1].querySelector<HTMLButtonElement>('.remove')?.click();
    fixture.detectChanges();

    const buttons = rows(fixture).map((row) => row.querySelector<HTMLButtonElement>('.remove'));
    expect(buttons.every((button) => button?.disabled)).toBe(true);

    httpMock
      .expectOne('/api/category-matching-rules/11')
      .flush(null, { status: 204, statusText: 'No Content' });
    fixture.detectChanges();

    expect(rows(fixture)[0].querySelector<HTMLButtonElement>('.remove')?.disabled).toBe(false);
  });

  it('should offer to read the rules again when the list could not be loaded', () => {
    const fixture = TestBed.createComponent(MatchingRulesDialogComponent);
    fixture.detectChanges();

    httpMock
      .expectOne('/api/category-matching-rules')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    httpMock.expectOne('/api/categories').flush(categories);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.rules-error .retry').click();
    fixture.detectChanges();

    httpMock.expectOne('/api/category-matching-rules').flush(rules);
    fixture.detectChanges();

    expect(rows(fixture)).toHaveLength(2);
  });

  it('should report that it was closed rather than closing itself', () => {
    const fixture = render();
    let closed = false;
    fixture.componentInstance.closed.subscribe(() => (closed = true));

    fixture.nativeElement.querySelector('.close').click();

    expect(closed).toBe(true);
  });
});
