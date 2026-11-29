/**
 * MCP server settings, from the environment. Read on every request so that the defaults are the
 * safe ones and a restart is all it takes to change them.
 */

const list = (value) =>
	(value || "")
		.split(",")
		.map((v) => v.trim())
		.filter(Boolean);

const positiveInt = (value, fallback) => {
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const isMcpEnabled = () => process.env.MCP_ENABLED === "true";

export const isMcpReadOnly = () => process.env.MCP_READ_ONLY === "true";

/**
 * Host header values (without port) the endpoint answers to, against DNS rebinding
 *
 * @returns {string[]}
 */
export const mcpAllowedHosts = () => {
	const hosts = list(process.env.MCP_ALLOWED_HOSTS);
	return (hosts.length ? hosts : ["localhost", "127.0.0.1", "[::1]"]).map((h) => h.toLowerCase());
};

/**
 * Origin header values accepted when a client sends one. Native MCP clients don't; a browser
 * always does, so an empty list keeps web pages out.
 *
 * @returns {string[]}
 */
export const mcpAllowedOrigins = () => list(process.env.MCP_ALLOWED_ORIGINS).map((o) => o.toLowerCase());

export const mcpRateLimit = () => positiveInt(process.env.MCP_RATE_LIMIT, 60);

export const mcpWriteRateLimit = () => positiveInt(process.env.MCP_WRITE_RATE_LIMIT, 10);

/**
 * Targets MCP writes may point proxy hosts at: IP, CIDR, exact host name or *.domain
 *
 * @returns {string[]}
 */
export const mcpForwardAllowlist = () => list(process.env.MCP_FORWARD_ALLOWLIST).map((e) => e.toLowerCase());
