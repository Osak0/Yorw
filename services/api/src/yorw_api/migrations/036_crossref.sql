-- Independent consent and generation. Never invalidate the Exa key version.
ALTER TABLE web_preferences ADD COLUMN crossref_enabled INTEGER NOT NULL DEFAULT 0 CHECK(crossref_enabled IN (0,1));
ALTER TABLE web_preferences ADD COLUMN crossref_version INTEGER NOT NULL DEFAULT 1;
