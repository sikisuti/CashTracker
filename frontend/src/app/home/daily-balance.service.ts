import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CorrectionFields,
  DailyBalance,
  DayCorrection,
  DayDetails,
  UpcomingCorrection,
} from './daily-balance.model';

@Injectable({ providedIn: 'root' })
export class DailyBalanceService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/daily-balances';

  /** Stored balances between `from` and `to` (both inclusive, both ISO `YYYY-MM-DD`). */
  getInRange(from: string, to: string): Observable<DailyBalance[]> {
    return this.http.get<DailyBalance[]>(this.baseUrl, {
      params: new HttpParams().set('from', from).set('to', to),
    });
  }

  /** One day's balance with its transactions and corrections. 404s for a day with no stored row. */
  getDetails(date: string): Observable<DayDetails> {
    return this.http.get<DayDetails>(`${this.baseUrl}/${date}`);
  }

  /** Marks a day reviewed or unreviewed, returning the day as it was stored. */
  setReviewed(date: string, reviewed: boolean): Observable<DailyBalance> {
    return this.http.patch<DailyBalance>(`${this.baseUrl}/${date}`, { reviewed });
  }

  /** Adds a correction to a day, returning it as it was stored -- pairing nothing yet. */
  addCorrection(date: string, correction: CorrectionFields): Observable<DayCorrection> {
    return this.http.post<DayCorrection>(`${this.baseUrl}/${date}/corrections`, correction);
  }

  /**
   * Rewrites a correction's own fields, returning it as it was stored. A PUT of the whole
   * correction, since the form that sends it offers every field at once. What it claims is left
   * alone -- pairing is its own edit, and its own request.
   */
  updateCorrection(
    date: string,
    correctionId: number,
    correction: CorrectionFields,
  ): Observable<DayCorrection> {
    return this.http.put<DayCorrection>(
      `${this.baseUrl}/${date}/corrections/${correctionId}`,
      correction,
    );
  }

  /**
   * Sets which of the same day's transactions a correction re-categorises, replacing whatever it
   * held before, and returning the correction as it was stored.
   */
  setPairedTransactions(
    date: string,
    correctionId: number,
    transactionIds: number[],
  ): Observable<DayCorrection> {
    return this.http.put<DayCorrection>(this.pairings(date, correctionId), { transactionIds });
  }

  /**
   * Files a correction under another day, returning it as it was stored there. Only a correction
   * that claims no transaction can be moved -- its pairings are the day's own transactions, which
   * stay where they are -- and both days have to be open; the server refuses anything else.
   */
  moveCorrection(
    date: string,
    correctionId: number,
    targetDate: string,
  ): Observable<DayCorrection> {
    return this.http.put<DayCorrection>(`${this.baseUrl}/${date}/corrections/${correctionId}/day`, {
      date: targetDate,
    });
  }

  /**
   * The corrections filed under a category on the days after `date`, oldest first -- what the
   * correction form offers when it was opened against one of that day's transactions. An unfiled
   * transaction has no category to ask about, so the caller sends nothing and the server answers
   * with an empty list rather than being asked at all.
   */
  getUpcomingCorrections(date: string, category: string): Observable<UpcomingCorrection[]> {
    return this.http.get<UpcomingCorrection[]>(`${this.baseUrl}/${date}/corrections/upcoming`, {
      params: new HttpParams().set('category', category),
    });
  }

  /**
   * Brings a correction standing on a later day onto one transaction: it is filed under that
   * transaction's day, claims it, and comes to be worth what it claims. `date` is the day the
   * correction is being brought from, as every other edit addressed at one names the day it sits
   * on. One request rather than a move and then a pairing, so a failure cannot leave the
   * correction standing on a day nobody chose for it.
   */
  claimTransaction(
    date: string,
    correctionId: number,
    transactionId: number,
  ): Observable<DayCorrection> {
    return this.http.put<DayCorrection>(
      `${this.baseUrl}/${date}/corrections/${correctionId}/claimed-transaction`,
      { transactionId },
    );
  }

  /** Removes a correction from a day, pairings and all. Nothing comes back but the 204. */
  deleteCorrection(date: string, correctionId: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${date}/corrections/${correctionId}`);
  }

  /** Releases every transaction a correction claims, returning the correction as it was stored. */
  clearPairedTransactions(date: string, correctionId: number): Observable<DayCorrection> {
    return this.http.delete<DayCorrection>(this.pairings(date, correctionId));
  }

  private pairings(date: string, correctionId: number): string {
    return `${this.baseUrl}/${date}/corrections/${correctionId}/paired-transactions`;
  }
}
