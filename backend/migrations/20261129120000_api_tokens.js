import { migrate as logger } from "../logger.js";

const migrateName = "api_tokens";

/**
 * Migrate
 *
 * @param   {Object} knex
 * @returns {Promise}
 */
const up = (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	return knex.schema
		.createTable("api_token", (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			table.integer("user_id").notNull().unsigned();
			table.string("name", 100).notNull();
			// Visible part of the token, used to find the row and shown to the user
			table.string("prefix", 32).notNull().unique();
			// SHA-256 (hex) of the secret part. The secret itself is never stored
			table.string("secret_hash", 64).notNull();
			table.json("scopes").notNull();
			// Whole seconds since the epoch, like auth.meta.password_changed_at: expiry is a security
			// check, and engines disagree on the time zone of dateTime values read back
			table.bigInteger("expires_at").notNull();
			table.bigInteger("last_used_at").nullable();
			table.bigInteger("revoked_at").nullable();
			table.json("meta").notNull();
			table.index("user_id");
		})
		.then(() => {
			logger.info(`[${migrateName}] api_token Table created`);
		});
};

/**
 * Undo Migrate
 *
 * @param   {Object} knex
 * @returns {Promise}
 */
const down = (knex) => {
	logger.info(`[${migrateName}] Migrating Down...`);

	return knex.schema.dropTable("api_token").then(() => {
		logger.info(`[${migrateName}] api_token Table dropped`);
	});
};

export { up, down };
