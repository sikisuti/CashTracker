-- A correction may now re-categorise several transactions, not just one, so the scalar
-- corrections.paired_transaction_id becomes a join table. Nothing constrains the transaction side:
-- one transaction can be split across several corrections, each claiming part of it.
--
-- The pairs are parked in a plain table with no foreign keys before the corrections table is
-- rebuilt, rather than being inserted straight into the join table. Dropping a table while
-- PRAGMA foreign_keys is on runs the implicit deletes first, which would cascade through
-- correction_paired_transactions and wipe the rows just copied there. The pragma is off by
-- default and Flyway does not turn it on, but a rebuild that only works with it off is a trap for
-- whoever writes the next migration.

CREATE TABLE correction_pairs_carry AS
SELECT id AS correction_id, paired_transaction_id AS transaction_id
FROM corrections
WHERE paired_transaction_id IS NOT NULL;

-- SQLite cannot drop a column in place (see V1), so the table is rebuilt without it.
CREATE TABLE corrections_rebuilt (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    daily_balance_id INTEGER NOT NULL REFERENCES daily_balances(id) ON DELETE CASCADE,
    category_id      INTEGER NOT NULL REFERENCES categories(id),
    comment          TEXT NOT NULL DEFAULT '',
    amount           INTEGER NOT NULL,
    only_move        INTEGER NOT NULL DEFAULT 0
);

INSERT INTO corrections_rebuilt (id, daily_balance_id, category_id, comment, amount, only_move)
SELECT id, daily_balance_id, category_id, comment, amount, only_move
FROM corrections;

DROP TABLE corrections;
ALTER TABLE corrections_rebuilt RENAME TO corrections;

CREATE INDEX idx_corrections_daily_balance_id ON corrections(daily_balance_id);
CREATE INDEX idx_corrections_category_id ON corrections(category_id);

CREATE TABLE correction_paired_transactions (
    correction_id  INTEGER NOT NULL REFERENCES corrections(id) ON DELETE CASCADE,
    transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    PRIMARY KEY (correction_id, transaction_id)
);

-- Indexed on the transaction side too: "which corrections claim this transaction" is asked of
-- every transaction row the day panel draws.
CREATE INDEX idx_correction_paired_transactions_transaction_id
    ON correction_paired_transactions(transaction_id);

INSERT INTO correction_paired_transactions (correction_id, transaction_id)
SELECT correction_id, transaction_id FROM correction_pairs_carry;

DROP TABLE correction_pairs_carry;
