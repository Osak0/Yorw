CREATE TABLE research_budget_preferences (
 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
 overrides_json TEXT NOT NULL DEFAULT '{}',
 version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO research_budget_preferences (singleton) VALUES (1);
