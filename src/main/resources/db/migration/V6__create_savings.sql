-- Money saved outside the account the rest of this database tracks: a government bond, a deposit,
-- cash in a drawer. Nothing books a transaction for it, so it never reaches daily_balances -- what
-- is recorded here is instead a figure that stood for a span of days, and the balance curve adds
-- the day's figure to the day's balance to show what was actually held.
--
-- One row is one amount over one span. A figure that changed is two rows whose spans meet, which
-- is exactly how the legacy CashCounter savings export writes it: a run of rows climbing
-- 100000, 200000, 300000, each starting on the day the one before it ends.
--
-- from_date is inclusive and to_date EXCLUSIVE, for that reason: the export's own rows meet on a
-- shared date ("to":"2021-09-01" followed by "from":"2021-09-01"), and only an exclusive end reads
-- that as one figure replacing another rather than as a day carrying both. It is also what the
-- predictions file means by endDate, so the two files agree.
--
-- to_date is nullable: the figure standing today has no end, and counts on every day from its
-- start onwards.
--
-- "from" and "to" are reserved words in SQL, hence the _date suffix on both columns.
--
-- No range index: there are a few dozen rows at most, and nothing queries them by date. The whole
-- table is read at once and the spans are applied in memory -- which also keeps this away from
-- SQLite's text-stored dates, where a range comparison has to be written with care (see V1).
CREATE TABLE savings (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    from_date TEXT NOT NULL,              -- LocalDate, inclusive
    to_date   TEXT,                       -- LocalDate, exclusive; NULL means "still standing"
    amount    INTEGER NOT NULL,           -- whole HUF, as every amount in this database
    comment   TEXT NOT NULL DEFAULT ''
);
