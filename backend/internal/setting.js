import fs from "node:fs";
import errs from "../lib/error.js";
import {
	isValidAllowedHost,
	isValidForwardEntry,
	mcpEnvironment,
	setStoredMcpSettings,
} from "../lib/mcp/config.js";
import settingModel from "../models/setting.js";
import internalAuditLog from "./audit-log.js";
import internalNginx from "./nginx.js";

const VALUES = {
	"default-site": ["congratulations", "404", "444", "redirect", "html"],
	mcp: ["enabled", "disabled"],
};

/**
 * The "mcp" setting, checked and with every meta key set: it decides who can reach the MCP server
 * and where it may point hosts, so nothing unchecked is stored
 *
 * @param   {Object} data
 * @param   {Object} current
 * @returns {Object}
 */
const normaliseMcp = (data, current) => {
	const meta = { ...(current.meta || {}), ...(data.meta || {}) };
	const hosts = [...new Set((meta.allowed_hosts || []).map((h) => String(h).trim().toLowerCase()).filter(Boolean))];
	const targets = [
		...new Set((meta.forward_allowlist || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean)),
	];
	const badHost = hosts.find((h) => !isValidAllowedHost(h));
	if (badHost) {
		throw new errs.ValidationError(`Not a host name or IP address: ${badHost.slice(0, 100)}`);
	}
	const badTarget = targets.find((e) => !isValidForwardEntry(e));
	if (badTarget) {
		throw new errs.ValidationError(`Not an IP, CIDR range, host name or *.domain: ${badTarget.slice(0, 100)}`);
	}
	return {
		id: data.id,
		value: data.value || current.value,
		meta: { read_only: meta.read_only === true, allowed_hosts: hosts, forward_allowlist: targets },
	};
};

const internalSetting = {
	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {String}  data.id
	 * @return {Promise}
	 */
	update: (access, data) => {
		return access
			.can("settings:update", data.id)
			.then((/*access_data*/) => {
				return internalSetting.get(access, { id: data.id });
			})
			.then((row) => {
				if (row.id !== data.id) {
					// Sanity check that something crazy hasn't happened
					throw new errs.InternalValidationError(
						`Setting could not be updated, IDs do not match: ${row.id} !== ${data.id}`,
					);
				}

				if (typeof data.value !== "undefined" && !(VALUES[data.id] || []).includes(data.value)) {
					throw new errs.ValidationError(`Invalid value for ${data.id}`);
				}
				let patch = data;
				if (data.id === "mcp") {
					const { environment, ...currentMeta } = row.meta || {};
					patch = normaliseMcp(data, { ...row, meta: currentMeta });
				}
				return settingModel.query().where({ id: data.id }).patch(patch);
			})
			.then(() => {
				return internalSetting.get(access, {
					id: data.id,
				});
			})
			.then(async (row) => {
				if (row.id === "mcp") {
					setStoredMcpSettings(row);
					await internalAuditLog.add(access, {
						action: "updated",
						object_type: "setting",
						object_id: 0,
						meta: { id: row.id, value: row.value, ...row.meta, environment: undefined },
					});
				}
				if (row.id === "default-site") {
					// write the html if we need to
					if (row.value === "html") {
						fs.writeFileSync("/data/nginx/default_www/index.html", row.meta.html, { encoding: "utf8" });
					}

					// Configure nginx
					return internalNginx
						.deleteConfig("default")
						.then(() => {
							return internalNginx.generateConfig("default", row);
						})
						.then(() => {
							return internalNginx.test();
						})
						.then(() => {
							return internalNginx.reload();
						})
						.then(() => {
							return row;
						})
						.catch((/*err*/) => {
							internalNginx
								.deleteConfig("default")
								.then(() => {
									return internalNginx.test();
								})
								.then(() => {
									return internalNginx.reload();
								})
								.then(() => {
									// I'm being slack here I know..
									throw new errs.ValidationError("Could not reconfigure Nginx. Please check logs.");
								});
						});
				}
				return row;
			});
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {String}   data.id
	 * @return {Promise}
	 */
	get: (access, data) => {
		return access
			.can("settings:get", data.id)
			.then(() => {
				return settingModel.query().where("id", data.id).first();
			})
			.then((row) => {
				if (row?.id === "mcp") {
					// What the environment fixes, so the UI can show it read only
					return { ...row, meta: { ...row.meta, environment: mcpEnvironment() } };
				}
				if (row) {
					return row;
				}
				throw new errs.ItemNotFoundError(data.id);
			});
	},

	/**
	 * This will only count the settings
	 *
	 * @param   {Access}  access
	 * @returns {*}
	 */
	getCount: (access) => {
		return access
			.can("settings:list")
			.then(() => {
				return settingModel.query().count("id as count").first();
			})
			.then((row) => {
				return Number.parseInt(row.count, 10);
			});
	},

	/**
	 * All settings
	 *
	 * @param   {Access}  access
	 * @returns {Promise}
	 */
	getAll: (access) => {
		return access.can("settings:list").then(() => {
			return settingModel.query().orderBy("description", "ASC");
		});
	},
};

export default internalSetting;
