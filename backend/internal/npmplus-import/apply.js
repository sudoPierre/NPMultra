/**
 * The real import: backup, then every database write in one transaction, every file through the
 * journal, and nginx -t before anything is committed. Any failure rolls back the database and puts
 * every file back; nginx is only reloaded after the commit.
 */

import fs from "node:fs";
import path from "node:path";
import moment from "moment";
import * as tar from "tar";
import { isSqlite } from "../../lib/config.js";
import { global as logger } from "../../logger.js";
import accessListModel from "../../models/access_list.js";
import accessListAuthModel from "../../models/access_list_auth.js";
import accessListClientModel from "../../models/access_list_client.js";
import auditLogModel from "../../models/audit-log.js";
import authModel from "../../models/auth.js";
import certificateModel from "../../models/certificate.js";
import deadHostModel from "../../models/dead_host.js";
import proxyHostModel from "../../models/proxy_host.js";
import redirectionHostModel from "../../models/redirection_host.js";
import streamModel from "../../models/stream.js";
import userModel from "../../models/user.js";
import userPermissionModel from "../../models/user_permission.js";
import internalNginx from "../nginx.js";
import { FileJournal } from "./files.js";
import { buildRenewalConf } from "./mapper.js";
import { sourceKey } from "./planner.js";

const MODELS = {
	proxy_host: proxyHostModel,
	redirection_host: redirectionHostModel,
	dead_host: deadHostModel,
	stream: streamModel,
};

const BACKUP_TABLES = [
	"user",
	"auth",
	"user_permission",
	"access_list",
	"access_list_auth",
	"access_list_client",
	"certificate",
	"proxy_host",
	"redirection_host",
	"dead_host",
	"stream",
	"npmplus_import_item",
	"audit_log",
];

const TOTP_KEYS = ["totp_secret", "totp_enabled", "totp_enabled_at", "backup_codes"];

/**
 * Database and the folders the import writes to, in a 700 folder
 *
 * @returns {Promise<string>} the backup folder
 */
export const backup = async (knex, paths) => {
	const stamp = moment().format("YYYYMMDD-HHmmss");
	fs.mkdirSync(paths.backups, { recursive: true, mode: 0o700 });
	let dir = path.join(paths.backups, `npmplus-import-${stamp}`);
	for (let n = 2; fs.existsSync(dir); n++) {
		dir = path.join(paths.backups, `npmplus-import-${stamp}-${n}`);
	}
	fs.mkdirSync(dir, { mode: 0o700 });

	if (isSqlite()) {
		const file = path.join(dir, "database.sqlite");
		// The path is ours (no quote can appear in it); VACUUM INTO gives a consistent copy
		await knex.raw(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
		fs.chmodSync(file, 0o600);
	} else {
		const dump = {};
		for (const table of BACKUP_TABLES) {
			dump[table] = await knex(table).select();
		}
		fs.writeFileSync(path.join(dir, "database.json"), JSON.stringify(dump), { mode: 0o600 });
	}

	const folders = [paths.rel.letsencrypt, paths.rel.customSsl, paths.rel.access, paths.rel.nginx].filter((rel) =>
		fs.existsSync(path.join(paths.root, rel)),
	);
	const archive = path.join(dir, "files.tar.gz");
	if (folders.length) {
		await tar.c({ gzip: true, file: archive, cwd: paths.root, portable: false, mode: 0o600 }, folders);
		fs.chmodSync(archive, 0o600);
	}
	return dir;
};

/**
 * @param {Object} params
 * @param {Object} params.knex
 * @param {Object} params.plan     freshly computed
 * @param {Object} params.source
 * @param {number} params.actorId  owns what has no imported owner
 * @param {Object} params.paths
 * @returns {Promise<{backupDir: string}>}
 */
export const applyPlan = async ({ knex, plan, source, actorId, paths }) => {
	const backupDir = await backup(knex, paths);
	const journal = new FileJournal(path.join(backupDir, "journal"));
	const byKey = new Map(plan.items.map((i) => [`${i.type}:${i.source_id}`, i]));
	const ids = new Map();

	const resolve = (type, sourceId) => {
		if (!sourceId) {
			return 0;
		}
		const item = byKey.get(`${type}:${sourceId}`);
		if (!item) {
			return 0;
		}
		return item.action === "skip" ? item.target_id || 0 : ids.get(`${type}:${sourceId}`) || 0;
	};
	const owner = (sourceUserId) => resolve("user", sourceUserId) || actorId;
	const le = (...p) => path.join(paths.letsencrypt, ...p);
	const configs = [];

	const remember = async (trx, item, targetId) => {
		ids.set(`${item.type}:${item.source_id}`, targetId);
		const key = { object_type: item.type, source_key: sourceKey(item._.row) };
		const found = await trx("npmplus_import_item").where(key).first();
		if (found) {
			await trx("npmplus_import_item")
				.where("id", found.id)
				.update({ target_id: targetId, modified_on: trx.fn.now() });
		} else {
			await trx("npmplus_import_item").insert({
				...key,
				target_id: targetId,
				created_on: trx.fn.now(),
				modified_on: trx.fn.now(),
			});
		}
	};

	const writeCertificateFiles = (item, id) => {
		const { files, pem, key, data } = item._;
		if (data.provider === "other") {
			journal.write(path.join(paths.customSsl, `npm-${id}`, "fullchain.pem"), pem, 0o644);
			journal.write(path.join(paths.customSsl, `npm-${id}`, "privkey.pem"), key, 0o600);
			return;
		}
		const lineage = `npm-${id}`;
		const srcArchive = `tls/certbot/archive/npm-${item.source_id}`;
		// A replaced lineage starts again from the imported versions only
		journal.remove(le("archive", lineage));
		journal.remove(le("live", lineage));
		for (const f of files.archive) {
			journal.write(
				le("archive", lineage, f),
				source.read(`${srcArchive}/${f}`, null),
				f.startsWith("privkey") ? 0o600 : 0o644,
			);
		}
		for (const [n, file] of Object.entries(files.links)) {
			journal.symlink(le("live", lineage, `${n}.pem`), `../../archive/${lineage}/${file}`);
		}
		if (files.renewal) {
			const built = buildRenewalConf(files.renewal, {
				newId: id,
				domainNames: data.domain_names,
				version: files.renewal.version,
			});
			if (built.text) {
				journal.write(le("renewal", `${lineage}.conf`), built.text, 0o644);
			}
		}
		if (files.account && !files.account.reuse) {
			for (const part of files.account.parts) {
				const target = le("accounts", files.account.hostDir, "directory", files.account.id, part);
				if (!fs.existsSync(target)) {
					journal.mkdirs(path.dirname(target), 0o700);
					journal.write(target, source.read(`${files.account.rel}/${part}`, null), 0o600);
				}
			}
		}
		if (data.meta.dns_challenge && data.meta.dns_provider_credentials) {
			journal.mkdirs(le("credentials"), 0o700);
			journal.write(le("credentials", `credentials-${id}`), data.meta.dns_provider_credentials, 0o600);
		}
	};

	const writeHtpasswd = (id, items) => {
		journal.write(
			path.join(paths.access, String(id)),
			items.map((i) => `${i.username}:${i.password}\n`).join(""),
			0o644,
		);
	};

	try {
		await knex.transaction(async (trx) => {
			for (const item of plan.items) {
				if (item.action === "skip") {
					continue;
				}
				const replace = item.action === "replace";
				const { data } = item._;

				if (item.type === "user") {
					const user = await userModel.query(trx).insertAndFetch(data);
					// Inserted empty then set directly: the model would hash the hash again
					const auth = await authModel.query(trx).insertAndFetch({
						user_id: user.id,
						type: "password",
						secret: "",
						meta: Object.fromEntries(
							TOTP_KEYS.filter((k) => k in (item._.authMeta || {})).map((k) => [k, item._.authMeta[k]]),
						),
					});
					if (item._.secret) {
						await trx("auth").where("id", auth.id).update({ secret: item._.secret });
					}
					await userPermissionModel.query(trx).insert({ user_id: user.id, ...item._.permissions });
					await remember(trx, item, user.id);
				} else if (item.type === "access_list") {
					const row = { name: data.name, satisfy_any: data.satisfy_any, pass_auth: data.pass_auth };
					let id = item.target_id;
					if (replace) {
						await accessListModel.query(trx).patch(row).where("id", id);
						await accessListAuthModel.query(trx).delete().where("access_list_id", id);
						await accessListClientModel.query(trx).delete().where("access_list_id", id);
					} else {
						id = (
							await accessListModel
								.query(trx)
								.insertAndFetch({ ...row, owner_user_id: owner(item._.row.owner_user_id), meta: {} })
						).id;
					}
					for (const i of data.items) {
						await accessListAuthModel.query(trx).insert({
							access_list_id: id,
							username: i.username,
							password: i.password,
							meta: { hashed: true },
						});
					}
					for (const c of data.clients) {
						await accessListClientModel
							.query(trx)
							.insert({ access_list_id: id, address: c.address, directive: c.directive, meta: {} });
					}
					writeHtpasswd(id, data.items);
					await remember(trx, item, id);
				} else if (item.type === "certificate") {
					const row = { ...data, expires_on: moment(item._.expires).format("YYYY-MM-DD HH:mm:ss") };
					let id = item.target_id;
					if (replace) {
						await certificateModel.query(trx).patch(row).where("id", id);
					} else {
						id = (
							await certificateModel
								.query(trx)
								.insertAndFetch({ ...row, owner_user_id: owner(item._.row.owner_user_id) })
						).id;
					}
					writeCertificateFiles(item, id);
					await remember(trx, item, id);
				} else {
					const model = MODELS[item.type];
					const { refs } = item._;
					const certificateId = resolve("certificate", refs.certificate_id);
					const row = {
						...data,
						certificate_id: certificateId,
						enabled: data.enabled && !item.disabled,
						meta: {},
					};
					if ("http2_support" in data) {
						row.http2_support = data.http2_support && certificateId > 0;
					}
					if (item.type === "proxy_host") {
						row.access_list_id = resolve("access_list", refs.access_list_id);
						row.locations = data.locations.map((l, n) => ({
							...l,
							access_list_id: resolve("access_list", refs.location_access_lists[n]),
						}));
					}
					let id = item.target_id;
					if (replace) {
						await model.query(trx).patch(row).where("id", id);
					} else {
						id = (
							await model
								.query(trx)
								.insertAndFetch({ ...row, owner_user_id: owner(item._.row.owner_user_id) })
						).id;
					}
					configs.push({ type: item.type, id, enabled: row.enabled });
					await remember(trx, item, id);
				}
			}

			// Configs, rendered from rows read inside the transaction
			for (const c of configs) {
				const file = internalNginx.getConfigName(c.type, c.id);
				journal.remove(file);
				journal.remove(`${file}.err`);
				if (!c.enabled) {
					continue;
				}
				const graph = c.type === "proxy_host" ? "[certificate, access_list.[clients,items]]" : "[certificate]";
				const host = JSON.parse(
					JSON.stringify(await MODELS[c.type].query(trx).findById(c.id).withGraphFetched(graph)),
				);
				for (const loc of host.locations || []) {
					if (loc.access_list_id > 0) {
						loc.access_list = await accessListModel
							.query(trx)
							.findById(loc.access_list_id)
							.withGraphFetched("[clients,items]");
					}
				}
				await internalNginx.generateConfig(c.type, host);
			}

			await internalNginx.test();

			await auditLogModel.query(trx).insert({
				user_id: actorId,
				object_type: "npmplus-import",
				object_id: 0,
				action: "imported",
				meta: {
					strategy: plan.strategy,
					imported: plan.items.filter((i) => i.action !== "skip").length,
					skipped: plan.items.filter((i) => i.action === "skip").length,
				},
			});
		});
	} catch (err) {
		const failed = journal.rollback();
		if (failed.length) {
			logger.error(`NPMplus import: ${failed.length} file(s) could not be restored, see ${backupDir}`);
		}
		err.importBackup = backupDir;
		throw err;
	}

	try {
		await internalNginx.reload();
	} catch (err) {
		logger.error(`NPMplus import: nginx reload failed: ${err.message}`);
	}
	return { backupDir };
};
