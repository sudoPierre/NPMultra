/**
 * MCP server settings. Each one comes from its environment variable when that is set, otherwise
 * from the "mcp" setting saved in the UI, otherwise from a safe default (off, no write target).
 * Read on every request, so a change applies without a restart.
 */

import net from "node:net";

const list = (value) =>
	(value || "")
		.split(",")
		.map((v) => v.trim())
		.filter(Boolean);

const positiveInt = (value, fallback) => {
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) && n > 0 ? n : fallback;
};

const ENV = {
	enabled: "MCP_ENABLED",
	read_only: "MCP_READ_ONLY",
	allowed_hosts: "MCP_ALLOWED_HOSTS",
	forward_allowlist: "MCP_FORWARD_ALLOWLIST",
};

const isSet = (name) => typeof process.env[name] === "string" && process.env[name] !== "";

// Kept in memory: the backend is a single process, and this is set at startup and on every save
let stored = { enabled: false, read_only: false, allowed_hosts: [], forward_allowlist: [] };

/**
 * @param {Object} row  the "mcp" setting
 */
export const setStoredMcpSettings = (row) => {
	const meta = row?.meta || {};
	stored = {
		enabled: row?.value === "enabled",
		read_only: meta.read_only === true,
		allowed_hosts: Array.isArray(meta.allowed_hosts) ? meta.allowed_hosts.map(String) : [],
		forward_allowlist: Array.isArray(meta.forward_allowlist) ? meta.forward_allowlist.map(String) : [],
	};
};

/**
 * Settings fixed by an environment variable, with their value: the UI shows them read only
 *
 * @returns {Object}
 */
export const mcpEnvironment = () => {
	const env = {};
	if (isSet(ENV.enabled)) env.enabled = process.env[ENV.enabled] === "true";
	if (isSet(ENV.read_only)) env.read_only = process.env[ENV.read_only] === "true";
	if (isSet(ENV.allowed_hosts)) env.allowed_hosts = list(process.env[ENV.allowed_hosts]);
	if (isSet(ENV.forward_allowlist)) env.forward_allowlist = list(process.env[ENV.forward_allowlist]);
	return env;
};

export const isMcpEnabled = () => (isSet(ENV.enabled) ? process.env[ENV.enabled] === "true" : stored.enabled);

export const isMcpReadOnly = () => (isSet(ENV.read_only) ? process.env[ENV.read_only] === "true" : stored.read_only);

/**
 * Host header values (without port) the endpoint answers to, against DNS rebinding
 *
 * @returns {string[]}
 */
export const mcpAllowedHosts = () => {
	const hosts = isSet(ENV.allowed_hosts) ? list(process.env[ENV.allowed_hosts]) : stored.allowed_hosts;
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
export const mcpForwardAllowlist = () =>
	(isSet(ENV.forward_allowlist) ? list(process.env[ENV.forward_allowlist]) : stored.forward_allowlist).map((e) =>
		e.toLowerCase(),
	);

const HOST_NAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * A Host header value without port: a host name, an IPv4 address or a bracketed IPv6 address
 *
 * @param   {string} value
 * @returns {boolean}
 */
export const isValidAllowedHost = (value) => {
	const v = String(value).toLowerCase();
	if (v.startsWith("[") && v.endsWith("]")) {
		return net.isIPv6(v.slice(1, -1));
	}
	return net.isIPv4(v) || HOST_NAME.test(v);
};

/**
 * An allowlist entry: IP, CIDR, host name or *.domain
 *
 * @param   {string} value
 * @returns {boolean}
 */
export const isValidForwardEntry = (value) => {
	const v = String(value).toLowerCase();
	const [base, bits, extra] = v.split("/");
	if (typeof extra !== "undefined") {
		return false;
	}
	if (net.isIP(base)) {
		if (typeof bits === "undefined") {
			return true;
		}
		const max = net.isIPv6(base) ? 128 : 32;
		return /^\d{1,3}$/.test(bits) && Number(bits) <= max;
	}
	if (typeof bits !== "undefined") {
		return false;
	}
	return HOST_NAME.test(v.startsWith("*.") ? v.slice(2) : v);
};
