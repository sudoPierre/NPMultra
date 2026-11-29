import { migrate as logger } from "../logger.js";

const migrateName = "npmplus_import";

/**
 * Migrate
 *
 * @param   {Object} knex
 * @returns {Promise}
 */
const up = (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	return knex.schema
		.createTable("npmplus_import_item", (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			// proxy_host, certificate, access_list, user, ...
			table.string("object_type", 50).notNull();
			// NPMplus id and creation date, so a reused id in another export is not mistaken for it
			table.string("source_key", 100).notNull();
			table.integer("target_id").notNull().unsigned();
			table.unique(["object_type", "source_key"]);
		})
		.then(() => {
			logger.info(`[${migrateName}] npmplus_import_item Table created`);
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

	return knex.schema.dropTable("npmplus_import_item").then(() => {
		logger.info(`[${migrateName}] npmplus_import_item Table dropped`);
	});
};

export { up, down };
