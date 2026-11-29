// Objection Docs:
// http://vincit.github.io/objection.js/

import { Model } from "objection";
import db from "../db.js";
import now from "./now_helper.js";
import User from "./user.js";

Model.knex(db());

// Postgres returns bigint columns as strings
const epochFields = ["expires_at", "last_used_at", "revoked_at"];

class ApiToken extends Model {
	$beforeInsert() {
		this.created_on = now();
		this.modified_on = now();

		// Default for meta
		if (typeof this.meta === "undefined") {
			this.meta = {};
		}
	}

	$beforeUpdate() {
		this.modified_on = now();
	}

	$parseDatabaseJson(json) {
		const thisJson = super.$parseDatabaseJson(json);
		for (const field of epochFields) {
			if (thisJson[field] !== null && typeof thisJson[field] !== "undefined") {
				thisJson[field] = Number(thisJson[field]);
			}
		}
		return thisJson;
	}

	static get name() {
		return "ApiToken";
	}

	static get tableName() {
		return "api_token";
	}

	static get jsonAttributes() {
		return ["scopes", "meta"];
	}

	static get relationMappings() {
		return {
			user: {
				relation: Model.HasOneRelation,
				modelClass: User,
				join: {
					from: "api_token.user_id",
					to: "user.id",
				},
				modify: (qb) => {
					qb.where("user.is_deleted", 0);
				},
			},
		};
	}
}

export default ApiToken;
