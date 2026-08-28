import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { SearchHit } from './search-hit.model';

@Injectable({ providedIn: 'root' })
export class SearchService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/search';

  /**
   * The transactions and corrections mentioning `text`, newest day first. A transaction matches on
   * its comment or its owner, a correction on its comment -- all it has.
   */
  find(text: string): Observable<SearchHit[]> {
    return this.http.get<SearchHit[]>(this.url, { params: new HttpParams().set('text', text) });
  }
}
