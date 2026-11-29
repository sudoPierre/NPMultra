/**
 * Reads the NPMplus database of an export: read only, untrusted schema, integrity checked, and only
 * the tables and columns the import knows about.
 */

import { X509Certificate, createPrivateKey } from "node:crypto";
import Database from "better-sqlite3";
import errs from "../../lib/error.js";

const TABLES = {
	user: "id, created_on, is_deleted, is_disabled, email, name, nickname, avatar, roles",
	auth: "id, user_id, type, secret, meta, is_deleted",
	user_permission:
		"user_id, visibility, proxy_hosts, redirection_hosts, dead_hosts, streams, access_lists, certificates",
	access_list: "id, created_on, owner_user_id, is_deleted, name, meta, satisfy_any, pass_auth",
	access_list_auth: "access_list_id, username, password",
	access_list_client: "access_list_id, address, directive",
	certificate: "id, created_on, owner_user_id, is_deleted, provider, nice_name, domain_names, expires_on, meta",
	proxy_host: "*",
	redirection_host: "*",
	dead_host: "*",
	stream: "*",
};

const JSON_COLUMNS = ["roles", "meta", "domain_names", "locations", "npmplus_access_list_ids"];

const parseRow = (row) => {
	const out = { ...row };
	for (const col of JSON_COLUMNS) {
		if (typeof out[col] === "string") {
			try {
				out[col] = JSON.parse(out[col]);
			} catch {
				out[col] = null;
			}
		}
	}
	return out;
};

/**
 * @param   {string} file  database.sqlite of the export
 * @returns {Object}       { tables: { name: rows[] }, version }
 */
export const readDatabase = (file) => {
	let db;
	try {
		db = new Database(file, { readonly: true, fileMustExist: true });
	} catch {
		throw new errs.ValidationError("Import archive rejected: database.sqlite cannot be opened");
	}
	try {
		db.pragma("trusted_schema = OFF");
		const check = db.pragma("quick_check", { simple: true });
		if (check !== "ok") {
			throw new errs.ValidationError("Import archive rejected: database.sqlite is damaged");
		}
		const present = new Set(
			db
				.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
				.all()
				.map((r) => r.name),
		);
		for (const required of ["user", "auth", "certificate", "proxy_host"]) {
			if (!present.has(required)) {
				throw new errs.ValidationError(
					`Import archive rejected: not an NPMplus database (no ${required} table)`,
				);
			}
		}
		const tables = {};
		for (const [name, cols] of Object.entries(TABLES)) {
			tables[name] = present.has(name) ? db.prepare(`SELECT ${cols} FROM "${name}"`).all().map(parseRow) : [];
		}
		tables.npmplus_proxy_host_access_list = present.has("npmplus_proxy_host_access_list")
			? db.prepare('SELECT proxy_host_id, access_list_id FROM "npmplus_proxy_host_access_list"').all()
			: [];
		return { tables };
	} finally {
		db.close();
	}
};

/**
 * @param   {string} certPem
 * @param   {string} keyPem
 * @returns {{ok: boolean, expires?: Date, reason?: string}}
 */
export const checkKeyPair = (certPem, keyPem) => {
	try {
		const cert = new X509Certificate(certPem);
		if (!cert.checkPrivateKey(createPrivateKey(keyPem))) {
			return { ok: false, reason: "the private key does not match the certificate" };
		}
		return { ok: true, expires: new Date(cert.validTo) };
	} catch {
		return { ok: false, reason: "the certificate or its key cannot be read" };
	}
};

/**
 * Domain names a certificate is for: its DNS subject alternative names, or its common name
 *
 * @param   {string} certPem
 * @returns {string[]}
 */
export const certificateDomains = (certPem) => {
	try {
		const cert = new X509Certificate(certPem);
		const san = (cert.subjectAltName || "")
			.split(",")
			.map((s) => s.trim())
			.filter((s) => s.startsWith("DNS:"))
			.map((s) => s.slice(4).toLowerCase());
		if (san.length) {
			return [...new Set(san)];
		}
		const cn = cert.subject.match(/(?:^|\n)CN=([^\n]+)/);
		return cn ? [cn[1].trim().toLowerCase()] : [];
	} catch {
		return [];
	}
};
