/** Which of the two kinds of row a hit is, as `GET /api/search` names them. */
export type SearchHitKind = 'TRANSACTION' | 'CORRECTION';

/**
 * One row of a search result. Transactions and corrections come back in one list and so share one
 * shape; where they differ, the field the other kind has nothing to put in is absent.
 */
export interface SearchHit {
  kind: SearchHitKind;
  id: number;
  /** The day the row belongs to -- what the list is ordered by, newest first. */
  date: string;
  /** When the transaction happened, where that is known; absent for every correction. */
  dateTime: string | null;
  amount: number;
  /** Absent for a transaction no category has been worked out for. */
  category: string | null;
  comment: string;
  /** The other side of the transaction; absent for a correction. */
  owner: string | null;
}
