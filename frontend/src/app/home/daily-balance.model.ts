/** One stored end-of-day balance, as returned by `GET /api/daily-balances`. */
export interface DailyBalance {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  /** End-of-day balance in whole HUF. */
  balance: number;
  balanceSetManually: boolean;
  predicted: boolean;
  reviewed: boolean;
  /**
   * What the day cost that no correction accounts for, in whole HUF and signed as the bank writes
   * it -- ordinary spending is negative. Measured on a settled day (its transactions, less what the
   * corrections claiming any of them are worth); on a predicted one it is the projection's own
   * figure, the average of what the same date in the months before cost.
   */
  unpairedSpend: number;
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
 * One correction standing on a day ahead, as `GET /api/daily-balances/{date}/corrections/upcoming`
 * lists them: the movements already expected further on under one category, any of which the
 * transaction on screen may turn out to have been.
 *
 * <p>Its own day is the field a {@link DayCorrection} has no room for and this one is read by --
 * the panel's corrections are the panel's day's, while the whole point of these is that they are
 * somewhere else.
 */
export interface UpcomingCorrection {
  id: number;
  /** ISO `YYYY-MM-DD` of the day the correction is filed under, which it would be brought from. */
  date: string;
  category: string;
  comment: string;
  amount: number;
}

/**
 * The fields a correction is written with, whether it is being added to a day or rewritten in
 * place. The category is named rather than numbered, as it is on the way back; the id is the
 * server's to decide.
 *
 * <p>Pairings are sent only when a correction is added against one of the day's transactions --
 * the button at the end of that transaction's row, which writes the correction and its claim on
 * the row in one request. Left off, as the day summary's own form leaves it, the correction claims
 * nothing until the panel pairs it; an edit must leave it off, since pairing is edited in the
 * panel and the server refuses an edit that names any.
 */
export interface CorrectionFields {
  category: string;
  comment: string;
  amount: number;
  onlyMove: boolean;
  pairedTransactionIds?: number[];
}

/** Everything stored about one day, as returned by `GET /api/daily-balances/{date}`. */
export interface DayDetails {
  balance: DailyBalance;
  transactions: DayTransaction[];
  corrections: DayCorrection[];
}
