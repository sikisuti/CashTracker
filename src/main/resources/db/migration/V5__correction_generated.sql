-- Marks a correction the balance projection wrote from a predictions file, as against one a person
-- entered from the day panel.
--
-- It exists so a second run can clear what the first one wrote without touching anything else. The
-- projection is meant to be re-run -- after an import, after editing the predictions file, or just
-- to see the effect of a change -- and every run regenerates the whole horizon. Without a way to
-- tell its own rows apart it would either duplicate every recurring salary and bill on each run, or
-- have to delete every correction on the days ahead, including ones dragged there by hand.
--
-- Nullable is not wanted here: a correction either is model output or is not, and everything stored
-- before this column existed is somebody's own entry. Hence NOT NULL DEFAULT 0.
--
-- ADD COLUMN is one of the few things SQLite's ALTER TABLE does support (see V1 for the rest, which
-- need the create/copy/drop/rename dance).

ALTER TABLE corrections ADD COLUMN generated INTEGER NOT NULL DEFAULT 0;

-- Every run asks for exactly the generated rows, over the whole table, to delete them.
CREATE INDEX idx_corrections_generated ON corrections(generated);
