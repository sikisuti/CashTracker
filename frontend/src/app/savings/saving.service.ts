import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Saving, SavingFields } from './saving.model';

@Injectable({ providedIn: 'root' })
export class SavingService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/savings';

  /**
   * Every saving, earliest span first. The whole table rather than a date range: the curve applies
   * the spans itself over a year of days at once, and there are only ever a few dozen rows.
   */
  getAll(): Observable<Saving[]> {
    return this.http.get<Saving[]>(this.url);
  }

  add(saving: SavingFields): Observable<Saving> {
    return this.http.post<Saving>(this.url, saving);
  }

  /** Rewrites all four fields, as the dialog edits them: one form, filled from the stored row. */
  update(id: number, saving: SavingFields): Observable<Saving> {
    return this.http.put<Saving>(`${this.url}/${id}`, saving);
  }

  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.url}/${id}`);
  }
}
