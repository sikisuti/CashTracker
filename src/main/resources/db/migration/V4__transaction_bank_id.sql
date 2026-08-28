-- The bank's own identifier for a transaction ("Banki azonosító", column 6 of the .xlsx export),
-- which is what lets a repeated import tell a transaction it has already stored from a new one.
-- It matters because overlapping exports are the normal case: the import skips rows the bank has
-- authorised but not yet booked, and those same rows come back with a booking date in a later file.
--
-- Nullable, and deliberately not UNIQUE. Everything imported before this column existed has NULL,
-- as does anything the app grows later that does not come from the bank; those rows simply take no
-- part in the duplicate check. A unique index would also turn a bank that ever reused an identifier
-- into a failed import rather than a skipped row, which is the worse of the two outcomes.
--
-- ADD COLUMN is one of the few things SQLite's ALTER TABLE does support (see V1 for the rest, which
-- need the create/copy/drop/rename dance).

ALTER TABLE transactions ADD COLUMN bank_id TEXT;

-- The import asks "which of these identifiers do I already hold?" once per file, over the whole
-- table.
CREATE INDEX idx_transactions_bank_id ON transactions(bank_id);
