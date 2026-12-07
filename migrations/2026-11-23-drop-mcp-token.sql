-- The private MCP URL is gone. Apply only AFTER the OAuth release is live (old code still reads this column).
ALTER TABLE users DROP COLUMN mcp_token;
