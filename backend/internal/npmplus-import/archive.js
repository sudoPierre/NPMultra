/**
 * Reading an NPMplus export, from a .tar.gz sent through the UI or a folder given to the CLI.
 *
 * The export holds private keys and is unpacked as root, so nothing in it is trusted: every path
 * must match the list below, links are never created or followed (live/ symlinks are only
 * recorded, and must point at their own lineage in archive/), and sizes are capped while streaming.
 */

import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Parser } from "tar";
import errs from "../../lib/error.js";

export const LIMITS = {
	totalBytes: 200 * 1024 * 1024,
	entries: 20000,
	fileBytes: 50 * 1024 * 1024,
	uploadBytes: 100 * 1024 * 1024,
};

const FILE_PATTERNS = [
	/^manifest\.json$/,
	/^database\.sqlite$/,
	/^tls\/certbot\/live\/README$/,
	/^tls\/certbot\/live\/npm-\d+\/README$/,
	/^tls\/certbot\/archive\/npm-\d+\/(cert|chain|fullchain|privkey)\d+\.pem$/,
	/^tls\/certbot\/renewal\/npm-\d+\.conf$/,
	/^tls\/certbot\/accounts\/[a-z0-9.-]+\/directory\/[0-9a-f]{32}\/(meta|regr|private_key)\.json$/,
	/^tls\/custom\/npm-\d+\/(cert|chain|fullchain|privkey)\.pem$/,
	/^access\/\d+$/,
];

const DIR_PATTERNS = [
	/^tls$/,
	/^tls\/certbot$/,
	/^tls\/certbot\/(live|archive|renewal|accounts)$/,
	/^tls\/certbot\/(live|archive)\/npm-\d+$/,
	/^tls\/certbot\/accounts\/[a-z0-9.-]+$/,
	/^tls\/certbot\/accounts\/[a-z0-9.-]+\/directory$/,
	/^tls\/certbot\/accounts\/[a-z0-9.-]+\/directory\/[0-9a-f]{32}$/,
	/^tls\/custom$/,
	/^tls\/custom\/npm-\d+$/,
	/^access$/,
];

const LIVE_LINK = /^tls\/certbot\/live\/npm-(\d+)\/(cert|chain|fullchain|privkey)\.pem$/;

const reject = (why) => new errs.ValidationError(`Import archive rejected: ${why}`);

/**
 * @param   {string} raw  path as found in the archive or the folder
 * @returns {string}      normalised relative path
 */
export const normaliseEntryPath = (raw) => {
	const p = String(raw).replace(/^\.\//, "").replace(/\/+$/, "");
	if (
		!p ||
		p.startsWith("/") ||
		p.includes("\\") ||
		p.includes("\0") ||
		p.split("/").some((s) => s === ".." || s === "." || s === "")
	) {
		throw reject(`unsafe path ${JSON.stringify(String(raw).slice(0, 200))}`);
	}
	return p;
};

const isAllowedFile = (p) => FILE_PATTERNS.some((re) => re.test(p));
const isAllowedDir = (p) => DIR_PATTERNS.some((re) => re.test(p));

/**
 * A live/ link is accepted only as ../../archive/npm-<same id>/<same name><n>.pem
 */
export const checkLiveLink = (p, target) => {
	const m = p.match(LIVE_LINK);
	if (!m) {
		throw reject(`link outside tls/certbot/live/npm-<id>/: ${p}`);
	}
	const expected = new RegExp(`^\\.\\./\\.\\./archive/npm-${m[1]}/${m[2]}\\d+\\.pem$`);
	if (!expected.test(String(target))) {
		throw reject(`link ${p} does not point at its own archive lineage`);
	}
	return path.posix.normalize(path.posix.join(path.posix.dirname(p), target));
};

const makeSource = (root, links) => ({
	root,
	links,
	/**
	 * @param   {string} rel
	 * @returns {string|null}  absolute path inside root, live/ links resolved, or null if missing
	 */
	resolve(rel) {
		const target = links.get(rel) || rel;
		const abs = path.join(root, target);
		if (!abs.startsWith(`${root}${path.sep}`)) {
			return null;
		}
		try {
			const st = fs.lstatSync(abs);
			return st.isFile() ? abs : null;
		} catch {
			return null;
		}
	},
	read(rel, encoding = "utf8") {
		const abs = this.resolve(rel);
		return abs ? fs.readFileSync(abs, encoding) : null;
	},
	list(prefix) {
		const dir = path.join(root, prefix);
		try {
			return fs.readdirSync(dir);
		} catch {
			return [];
		}
	},
});

/**
 * Streams a .tar or .tar.gz into dest (which must be empty), with every check on the way
 *
 * @param   {string} archiveFile
 * @param   {string} dest
 * @returns {Promise<Object>} source
 */
export const extractArchive = async (archiveFile, dest) => {
	const st = fs.statSync(archiveFile);
	if (st.size > LIMITS.uploadBytes) {
		throw reject("larger than 100 MB");
	}
	fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
	if (fs.readdirSync(dest).length) {
		throw new errs.InternalValidationError("Extraction folder is not empty");
	}

	const links = new Map();
	let entries = 0;
	let total = 0;
	let failure = null;
	const writes = [];

	const parser = new Parser({
		strict: true,
		onReadEntry: (entry) => {
			if (failure) {
				entry.resume();
				return;
			}
			try {
				entries += 1;
				if (entries > LIMITS.entries) {
					throw reject("too many entries");
				}
				const rel = normaliseEntryPath(entry.path);
				if (entry.type === "Directory") {
					if (!isAllowedDir(rel)) {
						throw reject(`unexpected folder ${rel}`);
					}
					fs.mkdirSync(path.join(dest, rel), { recursive: true, mode: 0o700 });
					entry.resume();
					return;
				}
				if (entry.type === "SymbolicLink") {
					links.set(rel, checkLiveLink(rel, entry.linkpath));
					entry.resume();
					return;
				}
				if (entry.type !== "File" && entry.type !== "OldFile" && entry.type !== "ContiguousFile") {
					throw reject(`${entry.type} entries are not allowed (${rel})`);
				}
				if (!isAllowedFile(rel)) {
					throw reject(`unexpected file ${rel}`);
				}
				if (entry.size > LIMITS.fileBytes) {
					throw reject(`${rel} is larger than 50 MB`);
				}
				total += entry.size;
				if (total > LIMITS.totalBytes) {
					throw reject("more than 200 MB once unpacked");
				}
				const abs = path.join(dest, rel);
				fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
				// wx: never through an existing file or link
				// The parser never yields more than entry.size bytes for an entry
				const out = fs.createWriteStream(abs, { flags: "wx", mode: 0o600 });
				writes.push(pipeline(entry, out));
			} catch (err) {
				failure = failure || err;
				entry.resume();
			}
		},
	});

	try {
		await pipeline(fs.createReadStream(archiveFile), parser);
		await Promise.all(writes);
	} catch (err) {
		failure = failure || (err?.public ? err : reject("not a valid .tar.gz"));
	}
	if (failure) {
		fs.rmSync(dest, { recursive: true, force: true });
		throw failure;
	}
	for (const target of links.values()) {
		if (!fs.existsSync(path.join(dest, target))) {
			fs.rmSync(dest, { recursive: true, force: true });
			throw reject("a live/ link points at a missing file");
		}
	}
	return makeSource(dest, links);
};

/**
 * Checks a folder given to the CLI, with the same rules, without changing anything in it
 *
 * @param   {string} dir
 * @returns {Object} source
 */
export const openDirectory = (dir) => {
	const root = fs.realpathSync(dir);
	const links = new Map();
	let entries = 0;
	let total = 0;

	const walk = (relDir) => {
		for (const name of fs.readdirSync(path.join(root, relDir))) {
			const rel = normaliseEntryPath(relDir ? `${relDir}/${name}` : name);
			const abs = path.join(root, rel);
			const st = fs.lstatSync(abs);
			entries += 1;
			if (entries > LIMITS.entries) {
				throw reject("too many entries");
			}
			if (st.isSymbolicLink()) {
				links.set(rel, checkLiveLink(rel, fs.readlinkSync(abs)));
			} else if (st.isDirectory()) {
				if (!isAllowedDir(rel)) {
					throw reject(`unexpected folder ${rel}`);
				}
				walk(rel);
			} else if (st.isFile()) {
				if (!isAllowedFile(rel)) {
					throw reject(`unexpected file ${rel}`);
				}
				if (st.nlink > 1) {
					throw reject(`hard links are not allowed (${rel})`);
				}
				if (st.size > LIMITS.fileBytes) {
					throw reject(`${rel} is larger than 50 MB`);
				}
				total += st.size;
				if (total > LIMITS.totalBytes) {
					throw reject("more than 200 MB");
				}
			} else {
				throw reject(`special files are not allowed (${rel})`);
			}
		}
	};
	walk("");
	return makeSource(root, links);
};
