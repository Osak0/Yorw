-- Only public control state and bounded tool metadata. Never persist grants.
ALTER TABLE workspace_meta ADD COLUMN mcp_enabled INTEGER NOT NULL DEFAULT 1 CHECK(mcp_enabled IN (0,1));
ALTER TABLE research_tool_calls ADD COLUMN execution_json TEXT NOT NULL DEFAULT '{}';
