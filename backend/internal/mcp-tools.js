/**
 * Tools offered by the MCP server.
 *
 * Every tool calls the same internal modules as the REST API, with the caller's Access, so the
 * permission and ownership checks are the ones the UI gets. Inputs are small zod schemas, checked
 * again against the real OpenAPI request schema before anything is written. Outputs are built field
 * by field: no raw meta, no advanced config, no key material.
 *
 * Deliberately absent: deleting anything, users, permissions, settings, advanced config and
 * custom locations, DNS challenges (they would pass DNS credentials through the agent), import,
 * logs, and anything that runs a command.
 */

import * as z from "zod";
import { assertForwardHostAllowed } from "../lib/mcp/forward-policy.js";
import apiValidator from "../lib/validator/api.js";
import { getValidationSchema } from "../schema/index.js";
import internalAccessList from "./access-list.js";
import internalCertificate from "./certificate.js";
import internalDeadHost from "./dead-host.js";
import internalProxyHost from "./proxy-host.js";
import internalRedirectionHost from "./redirection-host.js";
import internalReport from "./report.js";
import internalStream from "./stream.js";

const MAX_ITEMS = 500;

const proxyHostOut = (h) => ({
	id: h.id,
	enabled: !!h.enabled,
	domain_names: h.domain_names,
	forward_scheme: h.forward_scheme,
	forward_host: h.forward_host,
	forward_port: h.forward_port,
	certificate_id: h.certificate_id,
	ssl_forced: !!h.ssl_forced,
	http2_support: !!h.http2_support,
	hsts_enabled: !!h.hsts_enabled,
	hsts_subdomains: !!h.hsts_subdomains,
	block_exploits: !!h.block_exploits,
	caching_enabled: !!h.caching_enabled,
	allow_websocket_upgrade: !!h.allow_websocket_upgrade,
	access_list_id: h.access_list_id,
	custom_locations: Array.isArray(h.locations) ? h.locations.length : 0,
	has_advanced_config: typeof h.advanced_config === "string" && h.advanced_config.trim() !== "",
	nginx_online: h.meta?.nginx_online !== false,
	owner_user_id: h.owner_user_id,
	created_on: h.created_on,
	modified_on: h.modified_on,
});

const redirectionHostOut = (h) => ({
	id: h.id,
	enabled: !!h.enabled,
	domain_names: h.domain_names,
	forward_scheme: h.forward_scheme,
	forward_domain_name: h.forward_domain_name,
	forward_http_code: h.forward_http_code,
	preserve_path: !!h.preserve_path,
	certificate_id: h.certificate_id,
	ssl_forced: !!h.ssl_forced,
	http2_support: !!h.http2_support,
	hsts_enabled: !!h.hsts_enabled,
	hsts_subdomains: !!h.hsts_subdomains,
	block_exploits: !!h.block_exploits,
	has_advanced_config: typeof h.advanced_config === "string" && h.advanced_config.trim() !== "",
	nginx_online: h.meta?.nginx_online !== false,
	owner_user_id: h.owner_user_id,
});

const deadHostOut = (h) => ({
	id: h.id,
	enabled: !!h.enabled,
	domain_names: h.domain_names,
	certificate_id: h.certificate_id,
	ssl_forced: !!h.ssl_forced,
	owner_user_id: h.owner_user_id,
});

const streamOut = (s) => ({
	id: s.id,
	enabled: !!s.enabled,
	incoming_port: s.incoming_port,
	forwarding_host: s.forwarding_host,
	forwarding_port: s.forwarding_port,
	tcp_forwarding: !!s.tcp_forwarding,
	udp_forwarding: !!s.udp_forwarding,
	certificate_id: s.certificate_id,
	owner_user_id: s.owner_user_id,
});

const accessListOut = (l) => ({
	id: l.id,
	name: l.name,
	satisfy_any: !!l.satisfy_any,
	pass_auth: !!l.pass_auth,
	client_rules: Array.isArray(l.clients) ? l.clients.length : undefined,
	users: Array.isArray(l.items) ? l.items.length : undefined,
	proxy_host_count: l.proxy_host_count,
	owner_user_id: l.owner_user_id,
});

const certificateOut = (c) => ({
	id: c.id,
	nice_name: c.nice_name,
	provider: c.provider,
	domain_names: c.domain_names,
	expires_on: c.expires_on,
	dns_challenge: !!c.meta?.dns_challenge,
	dns_provider: c.meta?.dns_challenge ? c.meta?.dns_provider || null : null,
	owner_user_id: c.owner_user_id,
});

const list = (rows, map) => {
	const items = (rows || []).slice(0, MAX_ITEMS).map(map);
	return { count: (rows || []).length, truncated: (rows || []).length > MAX_ITEMS, items };
};

const query = z.string().max(255).optional().describe("Optional search text");
const id = z.number().int().min(1);

const hostFlags = {
	certificate_id: z.number().int().min(0).optional().describe("0 for none; see list_certificates"),
	ssl_forced: z.boolean().optional(),
	http2_support: z.boolean().optional(),
	hsts_enabled: z.boolean().optional(),
	hsts_subdomains: z.boolean().optional(),
	block_exploits: z.boolean().optional(),
};

const proxyHostFields = {
	domain_names: z.array(z.string().min(1).max(255)).min(1).max(20),
	forward_scheme: z.enum(["http", "https"]),
	forward_host: z.string().min(1).max(255).describe("Must be allowed by MCP_FORWARD_ALLOWLIST"),
	forward_port: z.number().int().min(1).max(65535),
	...hostFlags,
	caching_enabled: z.boolean().optional(),
	allow_websocket_upgrade: z.boolean().optional(),
	access_list_id: z.number().int().min(0).optional().describe("0 for none; see list_access_lists"),
};

const redirectionHostFields = {
	domain_names: z.array(z.string().min(1).max(255)).min(1).max(20),
	forward_scheme: z.enum(["auto", "http", "https"]),
	forward_domain_name: z.string().min(1).max(255),
	forward_http_code: z.number().int().min(300).max(308),
	preserve_path: z.boolean().optional(),
	...hostFlags,
};

const definedOnly = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => typeof v !== "undefined"));

// The forward targets an existing proxy host would expose if enabled
const assertHostTargetsAllowed = async (row) => {
	await assertForwardHostAllowed(row.forward_host);
	for (const loc of row.locations || []) {
		if (loc?.forward_host) {
			await assertForwardHostAllowed(loc.forward_host);
		}
	}
};

/**
 * @typedef  {Object} McpTool
 * @property {string}   name
 * @property {string}   section      permission section
 * @property {boolean}  write
 * @property {string}   description
 * @property {Object}   input        zod shape
 * @property {Function} run          (access, args) => Promise<Object>
 */

/** @type {McpTool[]} */
export const tools = [
	// Read
	{
		name: "list_proxy_hosts",
		section: "proxy_hosts",
		write: false,
		description: "List the proxy hosts you can see",
		input: { query },
		run: async (access, args) =>
			list(await internalProxyHost.getAll(access, null, args.query || null), proxyHostOut),
	},
	{
		name: "get_proxy_host",
		section: "proxy_hosts",
		write: false,
		description: "Get one proxy host by id",
		input: { id },
		run: async (access, args) => proxyHostOut(await internalProxyHost.get(access, { id: args.id })),
	},
	{
		name: "list_redirection_hosts",
		section: "redirection_hosts",
		write: false,
		description: "List the redirection hosts you can see",
		input: { query },
		run: async (access, args) =>
			list(await internalRedirectionHost.getAll(access, null, args.query || null), redirectionHostOut),
	},
	{
		name: "get_redirection_host",
		section: "redirection_hosts",
		write: false,
		description: "Get one redirection host by id",
		input: { id },
		run: async (access, args) => redirectionHostOut(await internalRedirectionHost.get(access, { id: args.id })),
	},
	{
		name: "list_dead_hosts",
		section: "dead_hosts",
		write: false,
		description: "List the 404 hosts you can see",
		input: { query },
		run: async (access, args) => list(await internalDeadHost.getAll(access, null, args.query || null), deadHostOut),
	},
	{
		name: "list_streams",
		section: "streams",
		write: false,
		description: "List the TCP/UDP streams you can see",
		input: { query },
		run: async (access, args) => list(await internalStream.getAll(access, null, args.query || null), streamOut),
	},
	{
		name: "list_access_lists",
		section: "access_lists",
		write: false,
		description: "List the access lists you can see (names and rule counts, never passwords)",
		input: { query },
		run: async (access, args) =>
			list(await internalAccessList.getAll(access, ["clients", "items"], args.query || null), accessListOut),
	},
	{
		name: "list_certificates",
		section: "certificates",
		write: false,
		description: "List the certificates you can see (never key material)",
		input: { query },
		run: async (access, args) =>
			list(await internalCertificate.getAll(access, null, args.query || null), certificateOut),
	},
	{
		name: "get_certificate",
		section: "certificates",
		write: false,
		description: "Get one certificate by id (never key material)",
		input: { id },
		run: async (access, args) => certificateOut(await internalCertificate.get(access, { id: args.id })),
	},
	{
		name: "get_host_counts",
		section: "proxy_hosts",
		write: false,
		description: "Count the hosts of each type you can see",
		input: {},
		run: async (access) => internalReport.getHostsReport(access),
	},

	// Write
	{
		name: "create_proxy_host",
		section: "proxy_hosts",
		write: true,
		description: "Create a proxy host. The forward host must be allowed by MCP_FORWARD_ALLOWLIST.",
		input: proxyHostFields,
		run: async (access, args) => {
			const payload = await apiValidator(
				getValidationSchema("/nginx/proxy-hosts", "post"),
				definedOnly({ ...args, locations: [] }),
			);
			await assertForwardHostAllowed(payload.forward_host);
			return proxyHostOut(await internalProxyHost.create(access, payload));
		},
	},
	{
		name: "update_proxy_host",
		section: "proxy_hosts",
		write: true,
		description: "Change fields of a proxy host. A new forward host must be allowed by MCP_FORWARD_ALLOWLIST.",
		input: {
			id,
			...Object.fromEntries(Object.entries(proxyHostFields).map(([k, v]) => [k, v.optional()])),
		},
		run: async (access, args) => {
			const { id: hostId, ...fields } = args;
			const payload = await apiValidator(
				getValidationSchema("/nginx/proxy-hosts/{hostID}", "put"),
				definedOnly(fields),
			);
			if (typeof payload.forward_host !== "undefined") {
				await assertForwardHostAllowed(payload.forward_host);
			}
			await internalProxyHost.update(access, { id: hostId, ...payload });
			return proxyHostOut(await internalProxyHost.get(access, { id: hostId }));
		},
	},
	{
		name: "enable_proxy_host",
		section: "proxy_hosts",
		write: true,
		description: "Enable a proxy host. Its forward hosts must be allowed by MCP_FORWARD_ALLOWLIST.",
		input: { id },
		run: async (access, args) => {
			await assertHostTargetsAllowed(await internalProxyHost.get(access, { id: args.id }));
			await internalProxyHost.enable(access, { id: args.id });
			return proxyHostOut(await internalProxyHost.get(access, { id: args.id }));
		},
	},
	{
		name: "disable_proxy_host",
		section: "proxy_hosts",
		write: true,
		description: "Disable a proxy host",
		input: { id },
		run: async (access, args) => {
			await internalProxyHost.disable(access, { id: args.id });
			return proxyHostOut(await internalProxyHost.get(access, { id: args.id }));
		},
	},
	{
		name: "create_redirection_host",
		section: "redirection_hosts",
		write: true,
		description: "Create a redirection host",
		input: redirectionHostFields,
		run: async (access, args) => {
			const payload = await apiValidator(
				getValidationSchema("/nginx/redirection-hosts", "post"),
				definedOnly(args),
			);
			return redirectionHostOut(await internalRedirectionHost.create(access, payload));
		},
	},
	{
		name: "update_redirection_host",
		section: "redirection_hosts",
		write: true,
		description: "Change fields of a redirection host",
		input: {
			id,
			...Object.fromEntries(Object.entries(redirectionHostFields).map(([k, v]) => [k, v.optional()])),
		},
		run: async (access, args) => {
			const { id: hostId, ...fields } = args;
			const payload = await apiValidator(
				getValidationSchema("/nginx/redirection-hosts/{hostID}", "put"),
				definedOnly(fields),
			);
			await internalRedirectionHost.update(access, { id: hostId, ...payload });
			return redirectionHostOut(await internalRedirectionHost.get(access, { id: hostId }));
		},
	},
	{
		name: "enable_redirection_host",
		section: "redirection_hosts",
		write: true,
		description: "Enable a redirection host",
		input: { id },
		run: async (access, args) => {
			await internalRedirectionHost.enable(access, { id: args.id });
			return redirectionHostOut(await internalRedirectionHost.get(access, { id: args.id }));
		},
	},
	{
		name: "disable_redirection_host",
		section: "redirection_hosts",
		write: true,
		description: "Disable a redirection host",
		input: { id },
		run: async (access, args) => {
			await internalRedirectionHost.disable(access, { id: args.id });
			return redirectionHostOut(await internalRedirectionHost.get(access, { id: args.id }));
		},
	},
	{
		name: "request_letsencrypt_certificate",
		section: "certificates",
		write: true,
		description:
			"Request a Let's Encrypt certificate with the HTTP challenge. The domains must already point at this server.",
		input: { domain_names: z.array(z.string().min(1).max(255)).min(1).max(20) },
		exclusive: true,
		run: async (access, args) => {
			const payload = await apiValidator(getValidationSchema("/nginx/certificates", "post"), {
				provider: "letsencrypt",
				domain_names: args.domain_names,
				meta: { dns_challenge: false },
			});
			return certificateOut(await internalCertificate.create(access, payload));
		},
	},
];

/**
 * The tools a caller may see: reading needs "view" on the section, writing needs "manage" and
 * MCP not being read only. A tool that is not offered does not exist for that client.
 *
 * @param   {Object}   permissions  effective permissions of the token
 * @param   {boolean}  readOnly
 * @returns {McpTool[]}
 */
export const toolsFor = (permissions, readOnly) =>
	tools.filter((tool) => {
		const level = permissions?.[tool.section];
		if (tool.write) {
			return !readOnly && level === "manage";
		}
		return level === "view" || level === "manage";
	});
