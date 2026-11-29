/**
 * Where an MCP client may point a proxy host.
 *
 * A prompt injected into an agent could ask it to publish an internal service (a hypervisor UI, a
 * database admin page) or this server's own admin port. So MCP writes only accept targets listed
 * in MCP_FORWARD_ALLOWLIST, and never loopback, link-local (cloud metadata), unspecified or
 * multicast addresses, whatever the list says. Host names are resolved and every address checked.
 *
 * nginx resolves the name again later, so a name whose DNS changes afterwards can still move. List
 * host names only for zones you control.
 */

import dns from "node:dns/promises";
import net from "node:net";
import errs from "../error.js";
import { mcpForwardAllowlist } from "./config.js";

const denied = new net.BlockList();
denied.addSubnet("0.0.0.0", 8, "ipv4");
denied.addSubnet("127.0.0.0", 8, "ipv4");
denied.addSubnet("169.254.0.0", 16, "ipv4");
denied.addSubnet("224.0.0.0", 4, "ipv4");
denied.addSubnet("255.255.255.255", 32, "ipv4");
denied.addAddress("::", "ipv6");
denied.addAddress("::1", "ipv6");
denied.addSubnet("fe80::", 10, "ipv6");
denied.addSubnet("ff00::", 8, "ipv6");

const familyOf = (ip) => (net.isIPv6(ip) ? "ipv6" : "ipv4");

// IPv4-mapped IPv6 (::ffff:127.0.0.1) is checked as the IPv4 address it carries
const normaliseIp = (ip) => {
	const m = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
	return m ? m[1] : ip.toLowerCase();
};

const isDeniedIp = (ip) => {
	const addr = normaliseIp(ip);
	return denied.check(addr, familyOf(addr));
};

const parseAllowlist = (entries) => {
	const ips = new net.BlockList();
	const names = [];
	const wildcards = [];
	for (const entry of entries) {
		const [base, bits] = entry.split("/");
		if (net.isIP(base)) {
			const family = familyOf(base);
			if (typeof bits === "undefined") {
				ips.addAddress(base, family);
			} else {
				const prefix = Number.parseInt(bits, 10);
				if (Number.isInteger(prefix) && prefix >= 0 && prefix <= (family === "ipv6" ? 128 : 32)) {
					ips.addSubnet(base, prefix, family);
				}
			}
		} else if (entry.startsWith("*.") && entry.length > 2) {
			wildcards.push(entry.slice(1));
		} else if (entry) {
			names.push(entry);
		}
	}
	return { ips, names, wildcards };
};

const refuse = (target, why) =>
	new errs.ValidationError(`Forward host "${target}" is not allowed for MCP clients: ${why}`);

/**
 * @param   {string}   forwardHost  as stored: a host, optionally followed by /path
 * @param   {Object}   [options]
 * @param   {Function} [options.resolve]  for tests: (name) => Promise<string[]>
 * @param   {string[]} [options.allowlist]
 * @throws  {ValidationError}
 */
export const assertForwardHostAllowed = async (forwardHost, options = {}) => {
	const entries = options.allowlist || mcpForwardAllowlist();
	const target = String(forwardHost || "")
		.split("/")[0]
		.trim()
		.toLowerCase()
		.replace(/^\[(.*)\]$/, "$1");

	if (!target) {
		throw refuse(forwardHost, "empty");
	}
	if (!entries.length) {
		throw refuse(target, "MCP_FORWARD_ALLOWLIST is empty");
	}

	const allow = parseAllowlist(entries);

	if (net.isIP(target)) {
		const ip = normaliseIp(target);
		if (isDeniedIp(ip)) {
			throw refuse(target, "loopback, link-local, multicast and unspecified addresses are never allowed");
		}
		if (!allow.ips.check(ip, familyOf(ip))) {
			throw refuse(target, "not in MCP_FORWARD_ALLOWLIST");
		}
		return;
	}

	if (target === "localhost" || target.endsWith(".localhost")) {
		throw refuse(target, "loopback names are never allowed");
	}

	const nameListed = allow.names.includes(target) || allow.wildcards.some((suffix) => target.endsWith(suffix));

	let addresses;
	try {
		addresses = options.resolve
			? await options.resolve(target)
			: (await dns.lookup(target, { all: true, verbatim: true })).map((a) => a.address);
	} catch {
		throw refuse(target, "the name does not resolve");
	}
	if (!addresses.length) {
		throw refuse(target, "the name does not resolve");
	}
	if (addresses.some(isDeniedIp)) {
		throw refuse(target, "it resolves to a loopback, link-local, multicast or unspecified address");
	}
	if (nameListed) {
		return;
	}
	if (!addresses.every((a) => allow.ips.check(normaliseIp(a), familyOf(normaliseIp(a))))) {
		throw refuse(target, "neither the name nor every address it resolves to is in MCP_FORWARD_ALLOWLIST");
	}
};
