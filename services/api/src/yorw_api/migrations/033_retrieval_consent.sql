-- The old default was enabled without explicit permission.
ALTER TABLE ai_preferences ADD COLUMN semantic_decided INTEGER NOT NULL DEFAULT 0 CHECK(semantic_decided IN (0,1));
UPDATE ai_preferences SET semantic_enabled=0;
-- Retain historical segment references but retire duplicate full text indexing.
DROP TRIGGER search_segment_insert;
DROP TRIGGER search_segment_delete;
DELETE FROM chunks_fts;
