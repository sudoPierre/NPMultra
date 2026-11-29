/**
 * A throwaway SQLite database with every migration applied, for tests that need the real models.
 *
 * Import this before anything that loads db.js: the configuration is read once, from the
 * environment set here.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "npm-test-"));
fs.mkdirSync(path.join(dir, "config"));

process.env.NODE_CONFIG_DIR = path.join(dir, "config");
process.env.DB_SQLITE_FILE = path.join(dir, "database.sqlite");
process.env.NPM_KEYS_FILE = path.join(dir, "keys.json");

const { migrateUp } = await import("../migrate.js");
const { default: db } = await import("../db.js");

/**
 * Collects everything written to stdout and stderr while `fn` runs
 *
 * @param   {Function} fn
 * @returns {Promise<{result: *, output: string}>}
 */
export const captureOutput = async (fn) => {
	const chunks = [];
	const out = process.stdout.write.bind(process.stdout);
	const err = process.stderr.write.bind(process.stderr);
	process.stdout.write = (chunk, ...rest) => {
		chunks.push(String(chunk));
		return out(chunk, ...rest);
	};
	process.stderr.write = (chunk, ...rest) => {
		chunks.push(String(chunk));
		return err(chunk, ...rest);
	};
	try {
		const result = await fn().catch((e) => e);
		return { result, output: chunks.join("") };
	} finally {
		process.stdout.write = out;
		process.stderr.write = err;
	}
};

export const setupTestDb = async () => {
	await migrateUp();
	return db();
};

export const teardownTestDb = async () => {
	await db().destroy();
	fs.rmSync(dir, { recursive: true, force: true });
};

export const testDir = dir;
