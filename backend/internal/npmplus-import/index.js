/**
 * NPMplus import: used by the /api/import/npmplus routes and by scripts/npmplus-import.
 *
 * An upload is unpacked into a 700 work folder and kept for an hour so the admin can simulate with
 * other strategies, then apply. The plan is always recomputed right before it is applied.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import db from "../../db.js";
import errs from "../../lib/error.js";
import { global as logger } from "../../logger.js";
import { extractArchive, LIMITS, openDirectory } from "./archive.js";
import { applyPlan } from "./apply.js";
import { importPaths } from "./files.js";
import { buildPlan, loadTarget, STRATEGIES } from "./planner.js";
import { buildReport } from "./report.js";
import { readDatabase } from "./source.js";

const SESSION_TTL_MS = 60 * 60 * 1000;
const sessions = new Map();
let running = false;

const checkStrategy = (strategy = "skip") => {
	if (!STRATEGIES.includes(strategy)) {
		throw new errs.ValidationError(`strategy must be one of ${STRATEGIES.join(", ")}`);
	}
	return strategy;
};

const removeSession = (id) => {
	const s = sessions.get(id);
	sessions.delete(id);
	if (s?.owned) {
		fs.rmSync(s.dir, { recursive: true, force: true });
	}
};

const expireSessions = () => {
	const now = Date.now();
	for (const [id, s] of sessions) {
		if (now - s.created > SESSION_TTL_MS) {
			removeSession(id);
		}
	}
	// Left behind by a restart
	const { work } = importPaths();
	for (const name of fs.existsSync(work) ? fs.readdirSync(work) : []) {
		const dir = path.join(work, name);
		if (![...sessions.values()].some((s) => s.dir === dir) && now - fs.statSync(dir).mtimeMs > SESSION_TTL_MS) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}
};

const getSession = (id) => {
	expireSessions();
	const s = sessions.get(String(id));
	if (!s) {
		throw new errs.ItemNotFoundError(id);
	}
	return s;
};

const plan = async (session, strategy) =>
	buildPlan({ source: session.source, tables: session.tables, target: await loadTarget(db()), strategy });

/**
 * @param   {Object} source  from archive.js
 * @param   {boolean} owned  the work folder belongs to the import and is deleted with the session
 */
const openSession = (source, owned) => {
	if (!source.resolve("database.sqlite")) {
		if (owned) {
			fs.rmSync(source.root, { recursive: true, force: true });
		}
		throw new errs.ValidationError("Import archive rejected: database.sqlite is missing");
	}
	let tables;
	try {
		({ tables } = readDatabase(source.resolve("database.sqlite")));
	} catch (err) {
		if (owned) {
			fs.rmSync(source.root, { recursive: true, force: true });
		}
		throw err;
	}
	const id = crypto.randomBytes(12).toString("hex");
	sessions.set(id, { id, dir: source.root, source, tables, owned, created: Date.now() });
	return id;
};

const internalNpmplusImport = {
	/**
	 * @param   {string} archiveFile  uploaded .tar.gz
	 * @returns {Promise<string>}     import id
	 */
	open: async (archiveFile) => {
		expireSessions();
		const { work } = importPaths();
		fs.mkdirSync(work, { recursive: true, mode: 0o700 });
		const dir = path.join(work, crypto.randomBytes(12).toString("hex"));
		return openSession(await extractArchive(archiveFile, dir), true);
	},

	/**
	 * @param   {Buffer} data  uploaded .tar.gz
	 * @returns {Promise<string>}
	 */
	openUpload: async (data) => {
		if (!Buffer.isBuffer(data) || data.length > LIMITS.uploadBytes) {
			throw new errs.ValidationError("Import archive rejected: larger than 100 MB");
		}
		const { work } = importPaths();
		fs.mkdirSync(work, { recursive: true, mode: 0o700 });
		const file = path.join(work, `${crypto.randomBytes(12).toString("hex")}.upload`);
		fs.writeFileSync(file, data, { mode: 0o600, flag: "wx" });
		try {
			return await internalNpmplusImport.open(file);
		} finally {
			fs.rmSync(file, { force: true });
		}
	},

	/**
	 * @param   {string} sourcePath  folder or archive (CLI)
	 * @returns {Promise<string>}
	 */
	openPath: async (sourcePath) => {
		if (fs.statSync(sourcePath).isDirectory()) {
			return openSession(openDirectory(sourcePath), false);
		}
		return internalNpmplusImport.open(sourcePath);
	},

	simulate: async (id, strategy) => {
		const session = getSession(id);
		return { id: session.id, ...buildReport(await plan(session, checkStrategy(strategy))) };
	},

	/**
	 * @param   {string} id
	 * @param   {string} strategy
	 * @param   {number} actorId  admin running the import
	 */
	apply: async (id, strategy, actorId) => {
		const session = getSession(id);
		checkStrategy(strategy);
		if (running) {
			throw new errs.ValidationError("Another import is running");
		}
		running = true;
		try {
			const fresh = await plan(session, strategy);
			const { backupDir } = await applyPlan({
				knex: db(),
				plan: fresh,
				source: session.source,
				actorId,
				paths: importPaths(),
			});
			logger.info(`NPMplus import applied (${strategy}), backup in ${backupDir}`);
			const report = { id: session.id, ...buildReport(fresh, { applied: true, backup: backupDir }) };
			removeSession(id);
			return report;
		} catch (err) {
			// Error messages from here are ours, but an nginx -t output can be long
			logger.error(`NPMplus import failed and was rolled back: ${String(err.message).split("\n")[0]}`);
			if (err.public) {
				throw err;
			}
			throw new errs.ValidationError(
				`Import failed, nothing was changed: ${String(err.message).split("\n").slice(0, 3).join(" ")}`.slice(
					0,
					500,
				),
			);
		} finally {
			running = false;
		}
	},

	discard: (id) => {
		getSession(id);
		removeSession(String(id));
	},
};

export default internalNpmplusImport;
