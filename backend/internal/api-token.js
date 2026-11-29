import {
	DEFAULT_EXPIRY_DAYS,
	EXPIRY_DAYS,
	generateApiToken,
	hashSecret,
	MAX_ACTIVE_TOKENS,
	normaliseScopes,
	publicApiToken,
	tokenState,
} from "../lib/api-token.js";
import errs from "../lib/error.js";
import apiTokenModel from "../models/api_token.js";
import internalAuditLog from "./audit-log.js";

/**
 * Tokens are managed from a browser session only: a token can't list, create or revoke tokens
 *
 * @param {Access} access
 */
const assertSession = async (access) => {
	await access.can("api_tokens:manage");
	if (access.isApiToken?.()) {
		throw new errs.PermissionError("API tokens cannot manage API tokens");
	}
};

const internalApiToken = {
	/**
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {String}  data.name
	 * @param   {Array}   data.scopes
	 * @param   {Number}  [data.expires_in_days]
	 * @returns {Promise<Object>} the token row, with the full token string this one time
	 */
	create: async (access, data) => {
		await assertSession(access);
		const userId = access.token.getUserId(0);

		const name = typeof data.name === "string" ? data.name.trim() : "";
		if (!name || name.length > 100) {
			throw new errs.ValidationError("name must be between 1 and 100 characters");
		}
		const scopes = normaliseScopes(data.scopes);
		if (!scopes) {
			throw new errs.ValidationError("scopes must be a non-empty list of known scopes");
		}
		const days = typeof data.expires_in_days === "undefined" ? DEFAULT_EXPIRY_DAYS : data.expires_in_days;
		if (!EXPIRY_DAYS.includes(days)) {
			throw new errs.ValidationError(`expires_in_days must be one of ${EXPIRY_DAYS.join(", ")}`);
		}

		const existing = await apiTokenModel.query().where("user_id", userId).whereNull("revoked_at");
		if (existing.filter((row) => tokenState(row) === "active").length >= MAX_ACTIVE_TOKENS) {
			throw new errs.ValidationError(`A user can have at most ${MAX_ACTIVE_TOKENS} active API tokens`);
		}

		const nowSec = Math.floor(Date.now() / 1000);
		let generated = generateApiToken();
		// 48 random bits: a collision is unlikely, but the column is unique, so try again rather than fail
		for (let i = 0; i < 3 && (await apiTokenModel.query().where("prefix", generated.prefix).first()); i++) {
			generated = generateApiToken();
		}

		const row = await apiTokenModel.query().insertAndFetch({
			user_id: userId,
			name,
			prefix: generated.prefix,
			secret_hash: hashSecret(generated.secret),
			scopes,
			expires_at: nowSec + days * 86400,
			meta: { issued_at: nowSec },
		});

		const result = publicApiToken(row);
		await internalAuditLog.add(access, {
			action: "created",
			object_type: "api-token",
			object_id: row.id,
			meta: { name: result.name, prefix: result.prefix, scopes: result.scopes, expires_on: result.expires_on },
		});

		return { ...result, token: generated.token };
	},

	/**
	 * @param   {Access}   access
	 * @param   {Boolean}  [allUsers]  admins only
	 * @returns {Promise<Array>}
	 */
	getAll: async (access, allUsers) => {
		await assertSession(access);
		const query = apiTokenModel.query().orderBy("id", "DESC").allowGraph("[user]").withGraphFetched("[user]");
		if (!(allUsers && access.isAdmin())) {
			query.where("user_id", access.token.getUserId(0));
		}
		const rows = await query;
		return rows.map(publicApiToken);
	},

	/**
	 * @param   {Access}  access
	 * @param   {Number}  id
	 * @returns {Promise<Object>}
	 */
	revoke: async (access, id) => {
		await assertSession(access);
		const row = await apiTokenModel.query().findById(id);
		if (!row || (row.user_id !== access.token.getUserId(0) && !access.isAdmin())) {
			throw new errs.ItemNotFoundError(id);
		}
		if (row.revoked_at) {
			return publicApiToken(row);
		}

		const updated = await apiTokenModel
			.query()
			.patchAndFetchById(id, { revoked_at: Math.floor(Date.now() / 1000) });
		const result = publicApiToken(updated);
		await internalAuditLog.add(access, {
			action: "revoked",
			object_type: "api-token",
			object_id: id,
			meta: { name: result.name, prefix: result.prefix, user_id: result.user_id },
		});
		return result;
	},
};

export default internalApiToken;
