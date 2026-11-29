/**
 * NPMplus rows → rows of this fork, as pure functions.
 *
 * Each mapper returns { data, refs, degradations, disable, skip }:
 * - data: the row to write, without id, owner or references (the planner resolves them);
 * - refs: source ids of the certificate and access lists it depends on;
 * - degradations: what changes in behaviour, as { option, value, effect };
 * - disable: why the object is imported disabled (a protection would be lost), or null;
 * - skip: why it is not imported at all, or null.
 *
 * NPMplus-only options are never turned into advanced config.
 */

import dns from "../../certbot/dns-plugins.json" with { type: "json" };
import { isHtpasswdHash, isValid, isValidClientAddress } from "../../lib/nginx-values.js";

export const ACME_WEBROOT = "/data/letsencrypt-acme-challenge";

const truthy = (v) => v === true || v === 1 || v === "1";

const result = () => ({ data: null, refs: {}, degradations: [], disable: null, skip: null });

const degrade = (res, option, value, effect) => {
	res.degradations.push({ option, value: value === undefined ? null : String(value).slice(0, 100), effect });
};

// Options NPMplus adds per host or location that the fork has no equivalent for
const IGNORED_FLAGS = {
	npmplus_http3_support: "HTTP/3 (QUIC) is not available, clients use HTTP/2 or HTTP/1.1",
	npmplus_crowdsec_appsec: "CrowdSec AppSec is not available",
	npmplus_fancyindex: "fancyindex is not available",
	npmplus_noindex: "the X-Robots-Tag noindex header is no longer sent",
	npmplus_proxy_request_buffering: "request buffering stays nginx's default",
	npmplus_proxy_response_buffering: "response buffering stays nginx's default",
	npmplus_upstream_compression: "upstream compression is not requested",
	npmplus_spoof_host_header: "the Host header is no longer rewritten",
	npmplus_fancyindex_upstream_compression: "not available",
};

const ignoredFlags = (res, row, prefix = "") => {
	for (const [key, effect] of Object.entries(IGNORED_FLAGS)) {
		if (truthy(row[key])) {
			degrade(res, `${prefix}${key}`, row[key], effect);
		}
	}
};

// NPMplus ignores these switches (websockets always on, HTTP/2 global, the rest unused by its
// templates), so the behaviour to keep is the one NPMplus actually had.
const unusedSwitches = (res, row, keys) => {
	for (const key of keys) {
		if (truthy(row[key])) {
			degrade(res, key, row[key], "ignored by NPMplus, so left off to keep the same behaviour");
		}
	}
};

const domains = (value) => (Array.isArray(value) ? value.map((d) => String(d).toLowerCase()) : []);

const advancedConfig = (res, value) => {
	const cfg = typeof value === "string" ? value : "";
	if (cfg.trim()) {
		degrade(res, "advanced_config", null, "imported as is (checked by nginx -t); review it");
	}
	return cfg;
};

// Access lists of a proxy host or location, as NPMplus decides them
const accessListIds = (row, joinIds) => {
	if (row.npmplus_access_list_type !== "custom") {
		return [];
	}
	const fromRow = Array.isArray(row.npmplus_access_list_ids) ? row.npmplus_access_list_ids : [];
	const ids = (fromRow.length ? fromRow : joinIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
	return [...new Set(ids)];
};

const authRequest = (row) => row.npmplus_auth_request && row.npmplus_auth_request !== "none";

/**
 * @param {Object} row        NPMplus proxy_host
 * @param {number[]} joinIds  access lists from npmplus_proxy_host_access_list
 */
export const mapProxyHost = (row, joinIds = []) => {
	const res = result();
	const scheme = String(row.forward_scheme || "").toLowerCase();
	if (!["http", "https"].includes(scheme)) {
		res.skip = `forward scheme "${scheme}" (file server, gRPC) has no equivalent`;
		return res;
	}
	// No port: NPMplus writes the upstream without one, so nginx connects to 80 (whatever the scheme)
	const noPort = row.forward_port === null || row.forward_port === undefined || row.forward_port === "";
	const port = noPort ? 80 : Number(row.forward_port);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		res.skip = "no valid forward port";
		return res;
	}
	if (noPort) {
		degrade(res, "forward_port", null, "empty in NPMplus, where nginx then used port 80: set to 80");
	}

	const hostLists = accessListIds(row, joinIds);
	if (hostLists.length > 1) {
		res.disable = "several access lists on one host are not supported (only the first is kept)";
	}
	if (authRequest(row)) {
		res.disable = `auth_request (${row.npmplus_auth_request}) is not supported`;
	}
	if (Number(row.npmplus_mtls_certificate_id) > 0) {
		res.disable = "mutual TLS is not supported";
	}
	if (typeof row.npmplus_location_config === "string" && row.npmplus_location_config.trim()) {
		res.disable = "raw location config is not converted";
	}
	if (row.access_list_id > 0 && row.npmplus_access_list_type !== "custom") {
		degrade(res, "access_list_id", row.access_list_id, "not used by NPMplus for this host, so not attached");
	}

	const xfo = row.npmplus_x_frame_options;
	if (xfo && String(xfo).toLowerCase() !== "none") {
		degrade(res, "npmplus_x_frame_options", xfo, "the X-Frame-Options header is no longer added");
	}
	if (!truthy(row.npmplus_disable_uri_sanitisation)) {
		degrade(res, "npmplus_disable_uri_sanitisation", 0, "the request URI is passed as received, not normalised");
	}
	ignoredFlags(res, row);
	unusedSwitches(res, row, ["block_exploits", "caching_enabled", "trust_forwarded_proto"]);

	const locations = [];
	const locationLists = [];
	for (const loc of Array.isArray(row.locations) ? row.locations : []) {
		const where = `location ${String(loc?.path || "").slice(0, 60)}`;
		if (!loc || loc.npmplus_enabled === false || loc.npmplus_enabled === 0) {
			degrade(res, where, "disabled", "disabled in NPMplus, not imported");
			continue;
		}
		const locScheme = String(loc.forward_scheme || "").toLowerCase();
		if (!["http", "https"].includes(locScheme)) {
			res.disable = `${where}: forward scheme "${locScheme}" has no equivalent`;
			continue;
		}
		if (authRequest(loc)) {
			res.disable = `${where}: auth_request is not supported`;
		}
		if (typeof loc.npmplus_location_config === "string" && loc.npmplus_location_config.trim()) {
			res.disable = `${where}: raw location config is not converted`;
		}
		ignoredFlags(res, loc, `${where}: `);
		const lists = accessListIds(loc);
		if (lists.length > 1) {
			res.disable = `${where}: several access lists are not supported`;
		}
		if (loc.npmplus_access_list_type === "public" && hostLists.length) {
			degrade(res, `${where}: access`, "public", "now protected by the host's access list (stricter)");
		}
		const [fwdHost, ...fwdPath] = String(loc.forward_host || "").split("/");
		const out = {
			path: loc.path,
			forward_scheme: locScheme,
			forward_host: fwdHost,
			forward_port:
				loc.forward_port === null || loc.forward_port === undefined || loc.forward_port === ""
					? 80
					: Number(loc.forward_port),
			advanced_config: typeof loc.advanced_config === "string" ? loc.advanced_config : "",
		};
		if (fwdPath.length) {
			out.forward_path = `/${fwdPath.join("/")}`;
		}
		if (out.advanced_config.trim()) {
			degrade(res, `${where}: advanced_config`, null, "imported as is (checked by nginx -t); review it");
		}
		locations.push(out);
		locationLists.push(lists[0] || 0);
	}

	const certificateId = Number(row.certificate_id) || 0;
	res.refs = {
		certificate_id: certificateId,
		access_list_id: hostLists[0] || 0,
		location_access_lists: locationLists,
	};
	res.data = {
		domain_names: domains(row.domain_names),
		forward_scheme: scheme,
		forward_host: String(row.forward_host || ""),
		forward_port: port,
		ssl_forced: truthy(row.ssl_forced),
		hsts_enabled: truthy(row.hsts_enabled),
		hsts_subdomains: truthy(row.hsts_subdomains),
		http2_support: certificateId > 0,
		allow_websocket_upgrade: true,
		block_exploits: false,
		caching_enabled: false,
		trust_forwarded_proto: false,
		advanced_config: advancedConfig(res, row.advanced_config),
		locations,
		enabled: truthy(row.enabled),
	};
	return res;
};

export const mapRedirectionHost = (row) => {
	const res = result();
	ignoredFlags(res, row);
	unusedSwitches(res, row, ["block_exploits"]);
	let scheme = String(row.forward_scheme || "").toLowerCase();
	if (!["http", "https", "auto"].includes(scheme)) {
		scheme = "auto";
	}
	const code = Number(row.forward_http_code) || 302;
	const certificateId = Number(row.certificate_id) || 0;
	res.refs = { certificate_id: certificateId };
	res.data = {
		domain_names: domains(row.domain_names),
		forward_scheme: scheme,
		forward_domain_name: String(row.forward_domain_name || ""),
		forward_http_code: code,
		preserve_path: truthy(row.preserve_path),
		ssl_forced: truthy(row.ssl_forced),
		hsts_enabled: truthy(row.hsts_enabled),
		hsts_subdomains: truthy(row.hsts_subdomains),
		http2_support: certificateId > 0,
		block_exploits: false,
		advanced_config: advancedConfig(res, row.advanced_config),
		enabled: truthy(row.enabled),
	};
	return res;
};

export const mapDeadHost = (row) => {
	const res = result();
	ignoredFlags(res, row);
	const certificateId = Number(row.certificate_id) || 0;
	res.refs = { certificate_id: certificateId };
	res.data = {
		domain_names: domains(row.domain_names),
		ssl_forced: truthy(row.ssl_forced),
		hsts_enabled: truthy(row.hsts_enabled),
		hsts_subdomains: truthy(row.hsts_subdomains),
		http2_support: certificateId > 0,
		advanced_config: advancedConfig(res, row.advanced_config),
		enabled: truthy(row.enabled),
	};
	return res;
};

export const mapStream = (row) => {
	const res = result();
	const port = (v) => (/^\d{1,5}$/.test(String(v ?? "").trim()) ? Number(v) : Number.NaN);
	const incoming = port(row.incoming_port);
	const forwarding = port(row.forwarding_port);
	if (!(incoming >= 1 && incoming <= 65535) || !(forwarding >= 1 && forwarding <= 65535)) {
		res.skip = "port ranges or non numeric ports are not supported";
		return res;
	}
	if (truthy(row.npmplus_proxy_protocol_forwarding)) {
		res.disable = "PROXY protocol forwarding is not supported (the upstream would receive a different protocol)";
	}
	if (truthy(row.npmplus_proxy_tls)) {
		res.disable = "TLS towards the upstream is not supported";
	}
	if (typeof row.npmplus_advanced_config === "string" && row.npmplus_advanced_config.trim()) {
		res.disable = "stream advanced config is not converted";
	}
	if (row.npmplus_description) {
		degrade(res, "npmplus_description", null, "descriptions are not stored");
	}
	res.refs = { certificate_id: Number(row.certificate_id) || 0 };
	res.data = {
		incoming_port: incoming,
		forwarding_host: String(row.forwarding_host || ""),
		forwarding_port: forwarding,
		tcp_forwarding: truthy(row.tcp_forwarding),
		udp_forwarding: truthy(row.udp_forwarding),
		enabled: truthy(row.enabled),
	};
	return res;
};

/**
 * @param {Object}   row      access_list
 * @param {Object[]} items    its access_list_auth rows
 * @param {Object[]} clients  its access_list_client rows
 */
export const mapAccessList = (row, items, clients) => {
	const res = result();
	for (const item of items) {
		if (!isValid("accessUsername", item.username)) {
			res.skip = "a user name cannot be written to htpasswd";
			return res;
		}
		if (!isHtpasswdHash(item.password)) {
			res.skip = "a password is not a supported hash";
			return res;
		}
	}
	for (const client of clients) {
		if (!isValidClientAddress(client.address) || !["allow", "deny"].includes(client.directive)) {
			res.skip = "a client rule is not a valid address";
			return res;
		}
	}
	res.data = {
		name: String(row.name || "").slice(0, 255),
		satisfy_any: truthy(row.satisfy_any),
		pass_auth: truthy(row.pass_auth),
		items: items.map((i) => ({ username: i.username, password: i.password })),
		clients: clients.map((c) => ({ address: c.address, directive: c.directive })),
	};
	return res;
};

const ACME_SERVERS = {
	"https://acme-v02.api.letsencrypt.org/directory": "acme-v02.api.letsencrypt.org",
	"https://acme-staging-v02.api.letsencrypt.org/directory": "acme-staging-v02.api.letsencrypt.org",
};

/**
 * Only the values the new renewal file needs. Everything else in the source file (hooks
 * especially: certbot runs them as root) is dropped.
 *
 * @param   {string} text
 * @returns {Object}
 */
export const parseRenewalConf = (text) => {
	const out = { params: {} };
	let section = "";
	for (const raw of String(text || "").split("\n")) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) {
			continue;
		}
		const header = line.match(/^(\[+)([^\]]+)\]+$/);
		if (header) {
			section = header[2].trim();
			continue;
		}
		const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/);
		if (!kv) {
			continue;
		}
		if (section === "") {
			out[kv[1]] = kv[2];
		} else if (section === "renewalparams") {
			out.params[kv[1]] = kv[2];
		}
	}
	return out;
};

/**
 * Builds the renewal file for the new lineage from scratch
 *
 * @returns {{text: string|null, accountId: string|null, server: string|null, hostDir: string|null, problems: string[], hooks: string[]}}
 */
export const buildRenewalConf = (parsed, { newId, domainNames, version }) => {
	const p = parsed.params;
	const problems = [];
	const hooks = Object.keys(p).filter((k) => /hook|manual|installer|pre_|post_|deploy/i.test(k) && p[k] !== "None");

	const server = p.server || "https://acme-v02.api.letsencrypt.org/directory";
	const hostDir = ACME_SERVERS[server] || null;
	if (!hostDir) {
		problems.push("the ACME server is not Let's Encrypt");
	}
	const accountId = /^[0-9a-f]{32}$/.test(p.account || "") ? p.account : null;
	if (!accountId) {
		problems.push("no ACME account");
	}

	const authenticator = p.authenticator || "webroot";
	let dnsLines = [];
	if (authenticator === "webroot") {
		// The fork serves the challenge from its own folder
	} else if (/^dns-[a-z0-9-]+$/.test(authenticator)) {
		const prefix = authenticator.replace(/-/g, "_");
		dnsLines = [
			`${prefix}_credentials = /etc/letsencrypt/credentials/credentials-${newId}`,
			...(Object.hasOwn(p, `${prefix}_propagation_seconds`) &&
			/^\d{1,4}$/.test(p[`${prefix}_propagation_seconds`])
				? [`${prefix}_propagation_seconds = ${p[`${prefix}_propagation_seconds`]}`]
				: []),
		];
	} else {
		problems.push(`authenticator "${authenticator}" is not supported`);
	}

	const keyType = ["ecdsa", "rsa"].includes(p.key_type) ? p.key_type : "ecdsa";
	const curve = ["secp256r1", "secp384r1", "secp521r1"].includes(p.elliptic_curve) ? p.elliptic_curve : "secp384r1";
	const rsaSize = /^(2048|3072|4096)$/.test(p.rsa_key_size || "") ? p.rsa_key_size : "2048";
	const reuseKey = p.reuse_key === "True" ? "True" : "False";
	const ver = /^\d+\.\d+\.\d+$/.test(version || "") ? version : "2.0.0";
	const base = "/etc/letsencrypt";
	const lineage = `npm-${newId}`;

	if (problems.length) {
		return { text: null, accountId, server, hostDir, problems, hooks };
	}

	const lines = [
		"# Imported from NPMplus",
		`version = ${ver}`,
		`archive_dir = ${base}/archive/${lineage}`,
		`cert = ${base}/live/${lineage}/cert.pem`,
		`privkey = ${base}/live/${lineage}/privkey.pem`,
		`chain = ${base}/live/${lineage}/chain.pem`,
		`fullchain = ${base}/live/${lineage}/fullchain.pem`,
		"",
		"# Options used when renewing",
		"[renewalparams]",
		`account = ${accountId}`,
		`server = ${server}`,
		`authenticator = ${authenticator}`,
		`key_type = ${keyType}`,
		...(keyType === "ecdsa" ? [`elliptic_curve = ${curve}`] : [`rsa_key_size = ${rsaSize}`]),
		`reuse_key = ${reuseKey}`,
		...dnsLines,
	];
	if (authenticator === "webroot") {
		lines.push(`webroot_path = ${ACME_WEBROOT},`, "[[webroot_map]]");
		for (const d of domainNames) {
			lines.push(`${d} = ${ACME_WEBROOT}`);
		}
	}
	return { text: `${lines.join("\n")}\n`, accountId, server, hostDir, problems, hooks };
};

export const dnsPluginAvailable = (provider) => typeof provider === "string" && Object.hasOwn(dns, provider);
