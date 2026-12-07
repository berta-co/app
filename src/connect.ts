// The assistants that have a direct link to their "add this MCP server" screen, filled in (guide and dashboard
// buttons). Only such apps are listed; the others follow the guide's steps. No imports: also in the dashboard bundle.
export const CONNECT_APPS = [
    {
        id: "claude",
        name: "Claude",
        url: (mcpUrl: string) => `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=berta&connectorUrl=${encodeURIComponent(mcpUrl)}`,
    },
] as const

/** The terminal command that adds this server to Claude Code, which has no connect link. */
export const claudeCodeCommand = (mcpUrl: string) => `claude mcp add --transport http berta ${mcpUrl}`
