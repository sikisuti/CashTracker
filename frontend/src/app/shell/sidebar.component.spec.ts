import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../app.routes';
import { DataRefreshService } from './data-refresh.service';
import { SidebarComponent } from './sidebar.component';
import { ToastService } from './toast.service';

describe('SidebarComponent', () => {
  let httpMock: HttpTestingController;
  let toasts: ToastService;
  let dataRefresh: DataRefreshService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    toasts = TestBed.inject(ToastService);
    dataRefresh = TestBed.inject(DataRefreshService);
  });

  afterEach(() => httpMock.verify());

  function render(): ComponentFixture<SidebarComponent> {
    const fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();
    return fixture;
  }

  function button(fixture: ComponentFixture<SidebarComponent>): HTMLButtonElement {
    return fixture.nativeElement.querySelector('.rail-footer .import');
  }

  function input(fixture: ComponentFixture<SidebarComponent>): HTMLInputElement {
    return fixture.nativeElement.querySelector('.file-input');
  }

  /** A change event carrying one chosen file, as the browser's picker raises it. */
  function choose(fixture: ComponentFixture<SidebarComponent>, file: File): void {
    const element = input(fixture);
    Object.defineProperty(element, 'files', { value: [file], configurable: true });
    element.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  const xlsx = () =>
    new File(['tartalom'], 'transactions.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

  it('should put the import button at the foot of the rail, under the navigation', () => {
    const fixture = render();

    expect(button(fixture)).toBeTruthy();
    expect(button(fixture).getAttribute('aria-label')).toBe('Tranzakciók importálása');
    // Last child of the nav: the links are above it, the button is what the rail ends with.
    const rail = fixture.nativeElement.querySelector('.sidebar');
    expect(rail.lastElementChild.classList.contains('rail-footer')).toBe(true);
  });

  it('should put the search button directly under the home link', () => {
    const fixture = render();
    const nav: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.sidebar ul li'));

    // Second in the navigation list, right below the one link there is: a figure wants explaining,
    // and searching for it is the next thing one does.
    expect(nav).toHaveLength(2);
    expect(nav[0].querySelector('a')!.getAttribute('aria-label')).toBe('Kezdőlap');
    expect(nav[1].querySelector('.search')!.getAttribute('aria-label')).toBe('Keresés');
  });

  it('should open the search dialog, and only once it is asked for', () => {
    const fixture = render();

    expect(fixture.nativeElement.querySelector('.search-dialog')).toBeNull();

    fixture.nativeElement.querySelector('.sidebar .search').click();
    fixture.detectChanges();

    // Nothing is searched for on opening, so the dialog makes no request of its own.
    expect(fixture.nativeElement.querySelector('.search-dialog')).toBeTruthy();
  });

  it('should put the rules button under the import, at the foot of the rail', () => {
    const fixture = render();
    const footer = fixture.nativeElement.querySelector('.rail-footer');

    // Below the import: a file arrives first, and what it left uncategorised is what sends one
    // to the rules.
    expect(footer.lastElementChild.classList.contains('rules')).toBe(true);
    expect(footer.querySelector('.rules').getAttribute('aria-label')).toBe('Kategória szabályok');
  });

  it('should open the rules dialog, and only once it is asked for', () => {
    const fixture = render();

    expect(fixture.nativeElement.querySelector('.rules-dialog')).toBeNull();

    fixture.nativeElement.querySelector('.rules').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.rules-dialog')).toBeTruthy();
    // The dialog reads the table itself; the rail only puts it on screen.
    httpMock.expectOne('/api/category-matching-rules').flush([]);
    httpMock.expectOne('/api/categories').flush([]);
  });

  it('should drop the rules dialog when it reports itself closed', () => {
    const fixture = render();

    fixture.nativeElement.querySelector('.rules').click();
    fixture.detectChanges();
    httpMock.expectOne('/api/category-matching-rules').flush([]);
    httpMock.expectOne('/api/categories').flush([]);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.rules-dialog .close').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.rules-dialog')).toBeNull();
  });

  it('should offer .xlsx files by default in the picker', () => {
    expect(input(render()).getAttribute('accept')).toContain('.xlsx');
  });

  it('should open the file picker when the button is clicked', () => {
    const fixture = render();
    let opened = false;
    input(fixture).click = () => {
      opened = true;
    };

    button(fixture).click();

    expect(opened).toBe(true);
  });

  it('should upload the chosen file as multipart form data', () => {
    const fixture = render();

    choose(fixture, xlsx());

    const request = httpMock.expectOne('/api/transactions/import');
    expect(request.request.method).toBe('POST');
    expect(request.request.body instanceof FormData).toBe(true);
    expect((request.request.body as FormData).get('file')).toBeTruthy();
    request.flush({ imported: 5, skipped: 0 });
  });

  it('should toast how many transactions were imported', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 5, skipped: 0 });
    fixture.detectChanges();

    expect(toasts.toasts()).toEqual([{ id: 1, text: '5 tranzakció importálva.', tone: 'success' }]);
  });

  it('should also say how many rows were already there, when any were', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 5, skipped: 3 });
    fixture.detectChanges();

    expect(toasts.toasts()[0].text).toBe('5 tranzakció importálva, 3 már szerepelt.');
  });

  it('should tell a repeated import apart from an empty one', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 0, skipped: 5 });
    fixture.detectChanges();

    expect(toasts.toasts()[0].text).toBe('A fájl minden tranzakciója szerepel már.');
  });

  it('should say so rather than claiming success when the file held nothing to import', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 0, skipped: 0 });
    fixture.detectChanges();

    expect(toasts.toasts()[0].text).toBe('A fájl nem tartalmazott importálható tranzakciót.');
  });

  it("should toast the server's reason when the file is rejected", () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock
      .expectOne('/api/transactions/import')
      .flush(
        { message: 'A fájl 15. sorában nem található a várt fejléc.' },
        { status: 400, statusText: 'Bad Request' },
      );
    fixture.detectChanges();

    expect(toasts.toasts()[0]).toMatchObject({
      text: 'A fájl 15. sorában nem található a várt fejléc.',
      tone: 'error',
    });
  });

  it('should fall back to its own message when the failure carries none', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock
      .expectOne('/api/transactions/import')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    fixture.detectChanges();

    expect(toasts.toasts()[0]).toMatchObject({
      text: 'A fájl importálása nem sikerült.',
      tone: 'error',
    });
  });

  it('should clear the input so the same file can be picked again after a failure', () => {
    const fixture = render();

    choose(fixture, xlsx());
    httpMock
      .expectOne('/api/transactions/import')
      .flush({ message: 'nem jó' }, { status: 400, statusText: 'Bad Request' });

    expect(input(fixture).value).toBe('');
  });

  it('should tell the rest of the app to read its data again once rows were stored', () => {
    const fixture = render();
    const before = dataRefresh.revision();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 5, skipped: 0 });
    fixture.detectChanges();

    expect(dataRefresh.revision()).toBeGreaterThan(before);
  });

  it('should not make the app reload when the import stored nothing', () => {
    const fixture = render();
    const before = dataRefresh.revision();

    choose(fixture, xlsx());
    httpMock.expectOne('/api/transactions/import').flush({ imported: 0, skipped: 5 });
    fixture.detectChanges();

    expect(dataRefresh.revision()).toBe(before);
  });

  it('should hold the button while an import is in flight', () => {
    const fixture = render();

    choose(fixture, xlsx());

    expect(button(fixture).disabled).toBe(true);

    httpMock.expectOne('/api/transactions/import').flush({ imported: 1, skipped: 0 });
    fixture.detectChanges();

    expect(button(fixture).disabled).toBe(false);
  });
});
