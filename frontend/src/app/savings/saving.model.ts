/**
 * One `savings` row, as returned by `GET /api/savings`: an amount held outside the bank account
 * the rest of the app tracks, over the span of days it counted for.
 */
export interface Saving {
  id: number;
  /** ISO `YYYY-MM-DD`, inclusive -- the first day the amount counts. */
  from: string;
  /**
   * ISO `YYYY-MM-DD`, **exclusive** -- the first day the amount no longer counts, or null for a
   * saving still standing, which counts from its start onwards forever.
   *
   * Exclusive so that a figure which changed is two rows meeting on one date, which is how the
   * legacy export writes it and what the predictions file means by its own `endDate`.
   */
  to: string | null;
  /** The amount held, in whole HUF. */
  amount: number;
  comment: string;
}

/**
 * The fields a saving is written with, whether it is being added or rewritten -- the dialog uses
 * the one form for both, so all four are sent either way. The id is the server's to decide.
 */
export interface SavingFields {
  from: string;
  to: string | null;
  amount: number;
  comment: string;
}
