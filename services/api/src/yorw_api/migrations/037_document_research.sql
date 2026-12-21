CREATE TABLE document_research_sessions (
    document_id TEXT PRIMARY KEY REFERENCES documents(id),
    session_id TEXT NOT NULL UNIQUE REFERENCES research_sessions(id)
);

-- Link legacy messages by their permanent ID without copying or modifying them.
CREATE VIEW document_research_legacy AS
SELECT d.document_id, d.session_id, m.id AS message_id
FROM document_research_sessions d
JOIN conversations c ON c.document_id=d.document_id
JOIN messages m ON m.conversation_id=c.id;

CREATE TABLE document_research_saved_notes (
    task_id TEXT PRIMARY KEY REFERENCES research_tasks(id),
    note_id TEXT NOT NULL UNIQUE REFERENCES notes(id) ON DELETE CASCADE
);

CREATE TRIGGER activity_document_research_scope AFTER INSERT ON research_activity
WHEN NEW.kind='research' AND json_extract((SELECT scope_json FROM research_tasks WHERE id=NEW.object_id),'$.document_id') IS NOT NULL
BEGIN
    UPDATE research_activity SET document_id=json_extract((SELECT scope_json FROM research_tasks WHERE id=NEW.object_id),'$.document_id')
    WHERE id=NEW.id;
END;
