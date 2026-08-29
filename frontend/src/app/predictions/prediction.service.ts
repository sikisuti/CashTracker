import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** What the server reports after running the projection. */
export interface PredictionResult {
  /** Days it worked out a balance for; zero when there was nothing ahead to project. */
  days: number;
  /** Recurring corrections it placed across those days, from the predictions file. */
  corrections: number;
}

@Injectable({ providedIn: 'root' })
export class PredictionService {
  private readonly http = inject(HttpClient);
  private readonly url = '/api/predictions';

  /**
   * Projects the days ahead, from the first predicted one to the end of the month a year out, from
   * the recurring corrections the given predictions file describes.
   *
   * Sent as multipart form data with no explicit Content-Type: the browser has to set it itself,
   * since only it knows the boundary it picked for the body.
   */
  predict(file: File): Observable<PredictionResult> {
    const body = new FormData();
    body.append('file', file);

    return this.http.post<PredictionResult>(this.url, body);
  }
}
