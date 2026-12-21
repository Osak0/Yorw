CREATE TABLE research_memory_semantic (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 provider_version INTEGER,
 version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO research_memory_semantic(singleton) VALUES(1);
CREATE TABLE research_memory_vectors (
 scope_key TEXT NOT NULL,
 identity TEXT NOT NULL,
 signature TEXT NOT NULL,
 config_hash TEXT NOT NULL,
 vector BLOB NOT NULL,
 PRIMARY KEY(scope_key,identity)
);
ALTER TABLE research_tasks ADD COLUMN memory_recall_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE research_memory_entries ADD COLUMN revision_kind TEXT NOT NULL DEFAULT 'ordinary';
CREATE INDEX research_activity_identity ON research_activity(kind,object_id,object_version);
UPDATE research_memory_entries SET revision_kind='correction' WHERE pinned=1 AND certainty='user_statement';
