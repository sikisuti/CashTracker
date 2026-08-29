/** One stored end-of-day balance, as returned by `GET /api/daily-balances`. */
export interface DailyBalance {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  /** End-of-day balance in whole HUF. */
  balance: number;
  balanceSetManually: boolean;
  predicted: boolean;
  reviewed: boolean;
}

/** One bank transaction of a day, as nested in `GET /api/daily-balances/{date}`. */
export interface DayTransaction {
  id: number;
  date: string;
  type: string;
  /** ISO local date-time, or null when the bank gave no timestamp. */
  transactionDateTime: string | null;
  amount: number;
  accountNumber: string;
  owner: string;
  comment: string;
  /** Category name, or null while the transaction is uncategorised. */
  category: string | null;
}

/** One manual balance adjustment of a day. */
export interface DayCorrection {
  id: number;
  category: string;
  comment: string;
  amount: number;
  /** True when the correction only re-categorises money rather than adding any. */
  onlyMove: boolean;
  /**
   * True when the balance projection wrote this one from a predictions file. Worth showing: the
   * next run replaces every generated correction, so an edit made to one here would not survive it.
   */
  generated: boolean;
  /** Ids of the transactions this correction re-categorises; empty when it stands alone. */
  pairedTransactionIds: number[];
}

/**
 * The fields of a correction being added. The category is named rather than numbered, as it is on
 * the way back; the id and the pairings are the server's to decide -- a new correction claims no
 * transaction until the panel pairs it.
 */
export interface NewCorrection {
  category: string;
  comment: string;
  amount: number;
  onlyMove: boolean;
}

/** Everything stored about one day, as returned by `GET /api/daily-balances/{date}`. */
export interface DayDetails {
  balance: DailyBalance;
  transactions: DayTransaction[];
  corrections: DayCorrection[];
}
