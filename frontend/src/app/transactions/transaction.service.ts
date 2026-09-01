import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { DayTransaction } from '../home/daily-balance.model';

@Injectable({ providedIn: 'root' })
export class TransactionService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/transactions';

  /**
   * Files a transaction under another category, returning it as it was stored. The category is
   * named rather than numbered, as it is on the way in; `null` files it under none, which is the
   * state an import leaves a row the matching rules said nothing about.
   *
   * Addressed at the transaction rather than at the day showing it: filing moves no money, so it
   * is not one of the day's own edits and a reviewed day takes it like any other.
   */
  setCategory(transactionId: number, category: string | null): Observable<DayTransaction> {
    return this.http.put<DayTransaction>(`${this.baseUrl}/${transactionId}/category`, { category });
  }
}
