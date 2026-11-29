/**
 * API tokens: long lived bearer tokens with scopes, for scripts and the MCP server.
 *
 * Format: npmat_<prefix>_<secret>. The prefix is stored as is and finds the row, the secret is only
 * ever stored as a SHA-256 hash. The secret has 256 bits of entropy, so a slow hash would add nothing:
 * there is no dictionary to try.
 *
 * A token never carries more rights than its user: its permissions are, section by section, the
 * lower of the user's permission and the token's scope, and it never has the admin role.
 */

import crypto from "node:crypto";

export const TOKEN_PREFIX = "npmat_";
const TOKEN_PATTERN = /^npmat_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/;

export const SECTIONS = ["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "access_lists", "certificates"];

export const SCOPES = ["read", "mcp", ...SECTIONS.flatMap((s) => [`${s}:read`, `${s}:write`])];

export const EXPIRY_DAYS = [7, 30, 90, 180, 365];
export const DEFAULT_EXPIRY_DAYS = 90;
export const MAX_ACTIVE_TOKENS = 25;

const LEVELS = ["hidden", "view", "manage"];

/**
 * @param   {*} value
 * @returns {boolean}
 */
export const looksLikeApiToken = (value) => typeof value === "string" && value.startsWith(TOKEN_PREFIX);

/**
 * @param   {string} value
 * @returns {{prefix: string, secret: string}|null}
 */
export const parseApiToken = (value) => {
	const m = typeof value === "string" ? value.match(TOKEN_PATTERN) : null;
	return m ? { prefix: m[1], secret: m[2] } : null;
};

/**
 * @param   {string} secret
 * @returns {string} hex SHA-256
 */
export const hashSecret = (secret) => crypto.createHash("sha256").update(secret, "utf8").digest("hex");

/**
 * Constant time comparison of a presented secret with a stored hash
 *
 * @param   {string} secret
 * @param   {string} storedHash
 * @returns {boolean}
 */
export const secretMatches = (secret, storedHash) => {
	const given = Buffer.from(hashSecret(secret), "hex");
	const stored = Buffer.from(typeof storedHash === "string" ? storedHash : "", "hex");
	return given.length === stored.length && crypto.timingSafeEqual(given, stored);
};

/**
 * @returns {{prefix: string, secret: string, token: string}}
 */
export const generateApiToken = () => {
	const prefix = crypto.randomBytes(6).toString("hex");
	const secret = crypto.randomBytes(32).toString("base64url");
	return { prefix, secret, token: `${TOKEN_PREFIX}${prefix}_${secret}` };
};

/**
 * The permission level a token's scopes give on a section
 *
 * @param   {string[]} scopes
 * @param   {string}   section
 * @returns {string}   hidden, view or manage
 */
export const scopeLevel = (scopes, section) => {
	const list = Array.isArray(scopes) ? scopes : [];
	if (list.includes(`${section}:write`)) {
		return "manage";
	}
	if (list.includes("read") || list.includes(`${section}:read`)) {
		return "view";
	}
	return "hidden";
};

const lowerLevel = (a, b) => {
	const ia = LEVELS.indexOf(a);
	const ib = LEVELS.indexOf(b);
	// Anything unknown counts as hidden
	return LEVELS[Math.min(Math.max(ia, 0), Math.max(ib, 0))];
};

/**
 * The permissions a token acts with: the user's, capped by the token's scopes. Admins count as
 * "manage" everywhere with "all" visibility, but the result never grants the admin role.
 *
 * @param   {Object}   userPermissions  user_permission row (may be missing)
 * @param   {boolean}  userIsAdmin
 * @param   {string[]} scopes
 * @returns {Object}
 */
export const effectivePermissions = (userPermissions, userIsAdmin, scopes) => {
	const perms = userPermissions || {};
	const result = {
		visibility: userIsAdmin ? "all" : perms.visibility === "all" ? "all" : "user",
		meta: userIsAdmin ? {} : perms.meta || {},
	};
	for (const section of SECTIONS) {
		const userLevel = userIsAdmin ? "manage" : perms[section] || "hidden";
		result[section] = lowerLevel(userLevel, scopeLevel(scopes, section));
	}
	return result;
};

/**
 * Checks scopes given when creating a token
 *
 * @param   {*} scopes
 * @returns {string[]|null} the deduplicated list, or null when invalid
 */
export const normaliseScopes = (scopes) => {
	if (!Array.isArray(scopes) || !scopes.length) {
		return null;
	}
	const unique = [...new Set(scopes)];
	return unique.every((s) => typeof s === "string" && SCOPES.includes(s)) ? unique : null;
};

/**
 * @param   {Object} row      api_token row
 * @param   {number} [nowSec]
 * @returns {string} active, expired or revoked
 */
export const tokenState = (row, nowSec = Math.floor(Date.now() / 1000)) => {
	if (row.revoked_at) {
		return "revoked";
	}
	if (!row.expires_at || row.expires_at <= nowSec) {
		return "expired";
	}
	return "active";
};

const isoOrNull = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);

/**
 * What the API returns for a token: never the hash
 *
 * @param   {Object} row
 * @returns {Object}
 */
export const publicApiToken = (row) => {
	const out = {
		id: row.id,
		created_on: row.created_on,
		user_id: row.user_id,
		name: row.name,
		prefix: `${TOKEN_PREFIX}${row.prefix}`,
		scopes: row.scopes,
		expires_on: isoOrNull(row.expires_at),
		last_used_on: isoOrNull(row.last_used_at),
		revoked_on: isoOrNull(row.revoked_at),
		state: tokenState(row),
	};
	if (row.user) {
		out.user = { id: row.user.id, name: row.user.name, email: row.user.email };
	}
	return out;
};
