import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Category } from './category.model';

@Injectable({ providedIn: 'root' })
export class CategoryService {
  private readonly http = inject(HttpClient);

  /** Every category, already in name order -- the order a picker offers them in. */
  getAll(): Observable<Category[]> {
    return this.http.get<Category[]>('/api/categories');
  }
}
