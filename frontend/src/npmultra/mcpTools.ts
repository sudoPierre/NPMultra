// Mirrors backend/internal/mcp-tools.js: the tools the MCP server can expose
export interface McpTool {
	name: string;
	write: boolean;
}

export const MCP_TOOLS: McpTool[] = [
	{ name: "list_proxy_hosts", write: false },
	{ name: "get_proxy_host", write: false },
	{ name: "list_redirection_hosts", write: false },
	{ name: "get_redirection_host", write: false },
	{ name: "list_dead_hosts", write: false },
	{ name: "list_streams", write: false },
	{ name: "list_access_lists", write: false },
	{ name: "list_certificates", write: false },
	{ name: "get_certificate", write: false },
	{ name: "get_host_counts", write: false },
	{ name: "create_proxy_host", write: true },
	{ name: "update_proxy_host", write: true },
	{ name: "enable_proxy_host", write: true },
	{ name: "disable_proxy_host", write: true },
	{ name: "create_redirection_host", write: true },
	{ name: "update_redirection_host", write: true },
	{ name: "enable_redirection_host", write: true },
	{ name: "disable_redirection_host", write: true },
	{ name: "request_letsencrypt_certificate", write: true },
];

export const MCP_SERVER_NAME = "npmultra";
