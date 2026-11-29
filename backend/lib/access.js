/**
 * Some Notes: This is a friggin complicated piece of code.
 *
 * "scope" in this file means "where did this token come from and what is using it", so 99% of the time
 * the "scope" is going to be "user" because it would be a user token. This is not to be confused with
 * the "role" which could be "user" or "admin". The scope in fact, could be "worker" or anything else.
 */

import fs from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import _ from "lodash";
import { access as logger } from "../logger.js";
import apiTokenModel from "../models/api_token.js";
import authModel from "../models/auth.js";
import proxyHostModel, { scopeToOwnerOrAllowed } from "../models/proxy_host.js";
import TokenModel from "../models/token.js";
import userModel from "../models/user.js";
import permsSchema from "./access/permissions.json" with { type: "json" };
import roleSchema from "./access/roles.json" with { type: "json" };
import { effectivePermissions, looksLikeApiToken, parseApiToken, secretMatches } from "./api-token.js";
import errs from "./error.js";

// last_used_at is written at most this often per token, not on every request
const LAST_USED_RESOLUTION_SEC = 60;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export default function (tokenString) {
	const Token = TokenModel();
	let tokenData = null;
	let initialised = false;
	const objectCache = {};
	let allowInternalAccess = false;
	let userRoles = [];
	let permissions = {};

	/**
	 * Loads the Token object from the token string
	 *
	 * @returns {Promise}
	 */
	this.init = async () => {
		if (initialised) {
			return;
		}

		if (!tokenString) {
			throw new errs.PermissionError("Permission Denied");
		}

		if (looksLikeApiToken(tokenString)) {
			await this.initApiToken();
			return;
		}

		tokenData = await Token.load(tokenString);

		// At this point we need to load the user from the DB and make sure they:
		// - exist (and not soft deleted)
		// - still have the appropriate scopes for this token
		// This is only required when the User ID is supplied or if the token scope has `user`
		if (
			tokenData.attrs.id ||
			(typeof tokenData.scope !== "undefined" && _.indexOf(tokenData.scope, "user") !== -1)
		) {
			// Has token user id or token user scope
			const user = await userModel
				.query()
				.where("id", tokenData.attrs.id)
				.andWhere("is_deleted", 0)
				.andWhere("is_disabled", 0)
				.allowGraph("[permissions]")
				.withGraphFetched("[permissions]")
				.first();

			if (user) {
				// make sure user has all scopes of the token
				// The `user` role is not added against the user row, so we have to just add it here to get past this check.
				user.roles.push("user");

				let ok = true;
				_.forEach(tokenData.scope, (scope_item) => {
					if (_.indexOf(user.roles, scope_item) === -1) {
						ok = false;
					}
				});

				if (!ok) {
					throw new errs.AuthError("Invalid token scope for User");
				}

				// A token issued before the password was last changed is no longer valid: taking an account
				// back from whoever has the old password has to end the sessions that password opened.
				const auth = await authModel
					.query()
					.where("user_id", "=", user.id)
					.where("type", "=", "password")
					.first();

				// Both sides come from the same clock and in the same unit, whole seconds since
				// the epoch: `setPassword` stamps the marker and `jsonwebtoken` stamps `iat`.
				const changedAt = auth?.meta?.password_changed_at;
				if (changedAt && typeof tokenData.iat === "number" && tokenData.iat < changedAt) {
					throw new errs.TokenRevokedError("Token was issued before the password was changed");
				}

				initialised = true;
				userRoles = user.roles;
				permissions = user.permissions;
			} else {
				throw new errs.AuthError("User cannot be loaded for Token");
			}
		}
		initialised = true;
	};

	/**
	 * Loads an API token. Afterwards the token looks like a user JWT to everything else, with the
	 * "user" role only and the user's permissions capped by the token's scopes.
	 *
	 * @returns {Promise}
	 */
	this.initApiToken = async () => {
		// One message for every way a presented token can fail before its secret is proven, so
		// the response doesn't tell which prefixes exist
		const invalid = () => new errs.AuthError("Invalid API token");

		const parsed = parseApiToken(tokenString);
		if (!parsed) {
			throw invalid();
		}

		const row = await apiTokenModel.query().where("prefix", parsed.prefix).first();
		if (!row || !secretMatches(parsed.secret, row.secret_hash)) {
			throw invalid();
		}

		const nowSec = Math.floor(Date.now() / 1000);
		if (row.revoked_at) {
			throw new errs.TokenRevokedError("API token has been revoked");
		}
		if (!row.expires_at || row.expires_at <= nowSec) {
			throw new errs.AuthError("API token has expired");
		}

		const user = await userModel
			.query()
			.where("id", row.user_id)
			.andWhere("is_deleted", 0)
			.andWhere("is_disabled", 0)
			.allowGraph("[permissions]")
			.withGraphFetched("[permissions]")
			.first();

		if (!user) {
			throw new errs.AuthError("User cannot be loaded for Token");
		}

		// Same rule as for sessions: taking an account back by changing its password ends the
		// access every older credential gave
		const auth = await authModel.query().where("user_id", "=", user.id).where("type", "=", "password").first();
		const changedAt = auth?.meta?.password_changed_at;
		const issuedAt = row.meta?.issued_at;
		if (changedAt && (typeof issuedAt !== "number" || issuedAt < changedAt)) {
			throw new errs.TokenRevokedError("API token was issued before the password was changed");
		}

		tokenData = {
			attrs: { id: user.id },
			scope: ["user"],
			api_token: { id: row.id, name: row.name, prefix: row.prefix, scopes: row.scopes },
		};
		Token.set("attrs", tokenData.attrs);
		Token.set("scope", tokenData.scope);
		Token.set("api_token", tokenData.api_token);

		userRoles = ["user"];
		permissions = effectivePermissions(user.permissions, user.roles.includes("admin"), row.scopes);
		initialised = true;

		if (!row.last_used_at || nowSec - row.last_used_at >= LAST_USED_RESOLUTION_SEC) {
			apiTokenModel
				.query()
				.patch({ last_used_at: nowSec })
				.where("id", row.id)
				.catch((err) => {
					logger.warn(`Could not record API token use: ${err.message}`);
				});
		}
	};

	/**
	 * Fetches the object ids from the database, only once per object type, for this token.
	 * This only applies to USER token scopes, as all other tokens are not really bound
	 * by object scopes
	 *
	 * @param   {String} objectType
	 * @returns {Promise}
	 */
	this.loadObjects = async (objectType) => {
		let objects = null;

		if (Token.hasScope("user")) {
			if (typeof tokenData.attrs.id === "undefined" || !tokenData.attrs.id) {
				throw new errs.AuthError("User Token supplied without a User ID");
			}

			const tokenUserId = tokenData.attrs.id ? tokenData.attrs.id : 0;

			if (typeof objectCache[objectType] !== "undefined") {
				objects = objectCache[objectType];
			} else {
				switch (objectType) {
					// USERS - should only return yourself
					case "users":
						objects = tokenUserId ? [tokenUserId] : [];
						break;

					// Proxy Hosts
					case "proxy_hosts": {
						const query = proxyHostModel.query().select("id").andWhere("is_deleted", 0);

						if (permissions.visibility === "user") {
							scopeToOwnerOrAllowed(query, tokenUserId, permissions.meta);
						}

						const rows = await query;
						objects = [];
						_.forEach(rows, (ruleRow) => {
							objects.push(ruleRow.id);
						});

						// enum should not have less than 1 item
						if (!objects.length) {
							objects.push(0);
						}
						break;
					}
				}
				objectCache[objectType] = objects;
			}
		}
		return objects;
	};

	/**
	 * Creates a schema object on the fly with the IDs and other values required to be checked against the permissionSchema
	 *
	 * @param   {String} permissionLabel
	 * @returns {Object}
	 */
	this.getObjectSchema = async (permissionLabel) => {
		const baseObjectType = permissionLabel.split(":").shift();

		const schema = {
			$id: "objects",
			description: "Actor Properties",
			type: "object",
			additionalProperties: false,
			properties: {
				user_id: {
					anyOf: [
						{
							type: "number",
							enum: [Token.get("attrs").id],
						},
					],
				},
				scope: {
					type: "string",
					pattern: `^${Token.get("scope")}$`,
				},
			},
		};

		const result = await this.loadObjects(baseObjectType);
		if (typeof result === "object" && result !== null) {
			schema.properties[baseObjectType] = {
				type: "number",
				enum: result,
				minimum: 1,
			};
		} else {
			schema.properties[baseObjectType] = {
				type: "number",
				minimum: 1,
			};
		}

		return schema;
	};

	// here:

	return {
		token: Token,

		getPermissions: () => permissions,
		getRoles: () => userRoles,
		hasRole: (role) => userRoles.includes(role),
		isAdmin: () => userRoles.includes("admin") || Token.hasScope("admin"),
		isApiToken: () => !!Token.get("api_token"),
		getApiToken: () => Token.get("api_token"),
		hasApiScope: (scope) => (Token.get("api_token")?.scopes || []).includes(scope),

		/**
		 *
		 * @param   {Boolean}  [allowInternal]
		 * @returns {Promise}
		 */
		load: async (allowInternal) => {
			if (tokenString) {
				await this.init();
				return tokenData;
			}
			allowInternalAccess = allowInternal;
			return allowInternal || null;
		},

		reloadObjects: this.loadObjects,

		/**
		 *
		 * @param {String}  permission
		 * @param {*}       [data]
		 * @returns {Promise}
		 */
		can: async (permission, data) => {
			if (allowInternalAccess === true) {
				return true;
			}

			try {
				await this.init();
				const objectSchema = await this.getObjectSchema(permission);

				const dataSchema = {
					[permission]: {
						data: data,
						scope: Token.get("scope"),
						roles: userRoles,
						permission_visibility: permissions.visibility,
						permission_proxy_hosts: permissions.proxy_hosts,
						permission_redirection_hosts: permissions.redirection_hosts,
						permission_dead_hosts: permissions.dead_hosts,
						permission_streams: permissions.streams,
						permission_access_lists: permissions.access_lists,
						permission_certificates: permissions.certificates,
						permission_meta: permissions.meta,
					},
				};

				const permissionSchema = {
					$async: true,
					$id: "permissions",
					type: "object",
					additionalProperties: false,
					properties: {},
				};

				const rawData = fs.readFileSync(`${__dirname}/access/${permission.replace(/:/gim, "-")}.json`, {
					encoding: "utf8",
				});
				permissionSchema.properties[permission] = JSON.parse(rawData);

				const ajv = new Ajv({
					verbose: true,
					allErrors: true,
					breakOnError: true,
					coerceTypes: true,
					schemas: [roleSchema, permsSchema, objectSchema, permissionSchema],
				});

				const valid = await ajv.validate("permissions", dataSchema);
				return valid && dataSchema[permission];
			} catch (err) {
				err.permission = permission;
				err.permission_data = data;
				logger.error(permission, data, err.message);
				// A revoked token is not a permission problem, and the client can tell: the frontend
				// clears the session on a 401 and on nothing else.
				if (err instanceof errs.TokenRevokedError) {
					throw err;
				}
				throw new errs.PermissionError("Permission Denied", err);
			}
		},
	};
}
