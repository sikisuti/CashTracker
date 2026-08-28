import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** What the server reports after storing an export. */
export interface TransactionImportResult {
  /** Transactions stored. */
  imported: number;
  /** Rows the database already held, recognised by their bank identifier. */
  skipped: number;
}

@Injectable({ providedIn: 'root' })
export class TransactionImportService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/transactions/import';

  /**
   * Uploads a bank .xlsx export. Sent as multipart form data with no explicit Content-Type: the
   * browser has to set it itself, since only it knows the boundary it picked for the body.
   */
  upload(file: File): Observable<TransactionImportResult> {
    const body = new FormData();
    body.append('file', file);

    return this.http.post<TransactionImportResult>(this.url, body);
  }
}
