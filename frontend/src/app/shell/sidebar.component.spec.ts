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
    return fixture.nativeElement.querySelector('.import-input');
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

  it('should put the search button under the pages, not among them', () => {
    const fixture = render();
    const nav: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.sidebar ul li'));

    // The places to go first, then the question one asks over whichever of them is on screen: a
    // figure wants explaining, and searching for it is the next thing one does.
    expect(nav).toHaveLength(3);
    expect(nav[0].querySelector('a')!.getAttribute('aria-label')).toBe('Kezdőlap');
    expect(nav[1].querySelector('a')!.getAttribute('aria-label')).toBe('Egyenleggörbe');
    expect(nav[2].querySelector('.search')!.getAttribute('aria-label')).toBe('Keresés');
  });

  it('should link the balance curve to its own page', () => {
    const fixture = render();
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector(
      '.sidebar a[aria-label="Egyenleggörbe"]',
    );

    expect(link.getAttribute('href')).toBe('/chart');
  });

  it('should open the search dialog, and only once it is asked for', () => {
    const fixture = render();

    expect(fixture.nativeElement.querySelector('.search-dialog')).toBeNull();

    fixture.nativeElement.querySelector('.sidebar .search').click();
    fixture.detectChanges();

    // Nothing is searched for on opening, so the dialog makes no request of its own.
    expect(fixture.nativeElement.querySelector('.search-dialog')).toBeTruthy();
  });

  it('should stack the foot of the rail in the order the errands come up', () => {
    const fixture = render();
    const footer = fixture.nativeElement.querySelector('.rail-footer');
    const buttons: HTMLElement[] = Array.from(footer.querySelectorAll('button'));

    // A file arrives first, what it left uncategorised is what sends one to the rules, and only
    // then is there anything settled to project the days ahead from. The savings come after all
    // three: they belong to no account this app imports.
    expect(buttons.map((element) => element.className)).toEqual([
      'import',
      'rules',
      'predict',
      'savings',
    ]);
    expect(footer.querySelector('.rules').getAttribute('aria-label')).toBe('Kategória szabályok');
  });

  it('should open the savings dialog, and only once it is asked for', () => {
    const fixture = render();

    expect(fixture.nativeElement.querySelector('.savings-dialog')).toBeNull();

    fixture.nativeElement.querySelector('.sidebar .savings').click();
    fixture.detectChanges();

    // Opened, the dialog reads the table afresh rather than showing a copy of it.
    httpMock.expectOne('/api/savings').flush([]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.savings-dialog')).toBeTruthy();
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

  describe('projecting the days ahead', () => {
    const predictButton = (fixture: ComponentFixture<SidebarComponent>): HTMLButtonElement =>
      fixture.nativeElement.querySelector('.rail-footer .predict');

    const predictionsInput = (fixture: ComponentFixture<SidebarComponent>): HTMLInputElement =>
      fixture.nativeElement.querySelector('.predictions-input');

    const predictions = () =>
      new File(['{"category":"Bér","subCategory":"Bér","day":10,"amount":1}'], 'predictions.jsn', {
        type: 'application/json',
      });

    /** A change event carrying one chosen file, as the browser's picker raises it. */
    function choosePredictions(
      fixture: ComponentFixture<SidebarComponent>,
      file: File | null,
    ): void {
      const element = predictionsInput(fixture);
      Object.defineProperty(element, 'files', { value: file ? [file] : [], configurable: true });
      element.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    }

    /** Picks a file and answers the projection request with what the server would report. */
    function project(fixture: ComponentFixture<SidebarComponent>, days: number, corrections = 0) {
      choosePredictions(fixture, predictions());

      const request = httpMock.expectOne('/api/predictions');
      request.flush({ days, corrections });
      fixture.detectChanges();
      return request;
    }

    it('should offer the projection from the foot of the rail, not the home page', () => {
      const fixture = render();

      expect(predictButton(fixture)).toBeTruthy();
      expect(predictButton(fixture).getAttribute('aria-label')).toBe('Előrejelzés');
    });

    it('should offer the predictions file by default in its own picker', () => {
      expect(predictionsInput(render()).getAttribute('accept')).toContain('.jsn');
    });

    it('should open the file picker rather than run straight away', () => {
      const fixture = render();
      let opened = false;
      predictionsInput(fixture).click = () => {
        opened = true;
      };

      predictButton(fixture).click();

      expect(opened).toBe(true);
      httpMock.expectNone('/api/predictions');
    });

    it('should run nothing when the picker is dismissed without a file', () => {
      const fixture = render();

      choosePredictions(fixture, null);

      httpMock.expectNone('/api/predictions');
      expect(predictButton(fixture).disabled).toBe(false);
    });

    it('should post the chosen file as multipart form data', () => {
      const fixture = render();

      const request = project(fixture, 369, 812);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeInstanceOf(FormData);
      expect((request.request.body as FormData).get('file')).toBeInstanceOf(File);
    });

    it('should report how many days it projected and how many corrections it placed', () => {
      const fixture = render();

      project(fixture, 369, 812);

      expect(toasts.toasts()[0]).toMatchObject({
        text: '369 nap egyenlege előrejelezve, 812 korrekcióval.',
        tone: 'success',
      });
    });

    it('should leave the correction count out when the file placed none', () => {
      const fixture = render();

      project(fixture, 369, 0);

      expect(toasts.toasts()[0].text).toBe('369 nap egyenlege előrejelezve.');
    });

    it('should tell the rest of the app to read its data again once days were written', () => {
      const fixture = render();
      const before = dataRefresh.revision();

      project(fixture, 369, 812);

      expect(dataRefresh.revision()).toBeGreaterThan(before);
    });

    it('should not make the app reload when it projected nothing', () => {
      const fixture = render();
      const before = dataRefresh.revision();

      project(fixture, 0);

      expect(dataRefresh.revision()).toBe(before);
      expect(toasts.toasts()[0]).toMatchObject({
        text: 'Nincs előrejelezhető nap: minden nap ellenőrzött vagy már elmúlt.',
        tone: 'success',
      });
    });

    it("should toast the server's reason when the file is rejected, changing nothing", () => {
      const fixture = render();
      const before = dataRefresh.revision();
      choosePredictions(fixture, predictions());

      httpMock
        .expectOne('/api/predictions')
        .flush(
          { message: 'A fájl 12. sora nem értelmezhető JSON objektum.' },
          { status: 400, statusText: 'Bad Request' },
        );
      fixture.detectChanges();

      expect(dataRefresh.revision()).toBe(before);
      expect(toasts.toasts()[0]).toMatchObject({
        text: 'A fájl 12. sora nem értelmezhető JSON objektum.',
        tone: 'error',
      });
      expect(predictButton(fixture).disabled).toBe(false);
    });

    it('should fall back to its own message when the failure carries none', () => {
      const fixture = render();
      choosePredictions(fixture, predictions());

      httpMock
        .expectOne('/api/predictions')
        .flush('boom', { status: 500, statusText: 'Server Error' });
      fixture.detectChanges();

      expect(toasts.toasts()[0].text).toBe('Az előrejelzés nem sikerült.');
    });

    it('should hold the button while a projection is in flight', () => {
      const fixture = render();
      choosePredictions(fixture, predictions());

      expect(predictButton(fixture).disabled).toBe(true);

      httpMock.expectOne('/api/predictions').flush({ days: 0, corrections: 0 });
      fixture.detectChanges();

      expect(predictButton(fixture).disabled).toBe(false);
    });

    /** So a rejected file can be edited and picked again without changing its name. */
    it('should clear the picker so the same file can be chosen twice', () => {
      const fixture = render();

      choosePredictions(fixture, predictions());

      expect(predictionsInput(fixture).value).toBe('');
      httpMock.expectOne('/api/predictions').flush({ days: 0, corrections: 0 });
    });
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
