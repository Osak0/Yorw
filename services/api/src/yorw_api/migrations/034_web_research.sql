CREATE TABLE web_preferences (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO web_preferences(singleton) VALUES(1);
ALTER TABLE research_tasks ADD COLUMN web_sources_json TEXT NOT NULL DEFAULT '[]';
