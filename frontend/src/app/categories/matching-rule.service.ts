import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { AddedMatchingRule, MatchingRule } from './matching-rule.model';

@Injectable({ providedIn: 'root' })
export class MatchingRuleService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/category-matching-rules';

  /** Every rule, already in matching order -- oldest first, which is what decides a tie. */
  getAll(): Observable<MatchingRule[]> {
    return this.http.get<MatchingRule[]>(this.url);
  }

  /**
   * Stores a rule and files the uncategorised transactions it matches, answering with both. The
   * filing happens on the server rather than as a second call: it is one thing the user asked for,
   * and a rule stored without it would leave the backlog half sorted if the follow-up failed.
   */
  add(category: string, keyword: string): Observable<AddedMatchingRule> {
    return this.http.post<AddedMatchingRule>(this.url, { category, keyword });
  }

  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.url}/${id}`);
  }
}
