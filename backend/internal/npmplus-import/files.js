/**
 * Where the import writes, and a journal that can put every touched path back as it was.
 */

import fs from "node:fs";
import path from "node:path";

const REL = {
	letsencrypt: "etc/letsencrypt",
	customSsl: "data/custom_ssl",
	access: "data/access",
	nginx: "data/nginx",
	backups: "data/backups",
	work: "data/tmp/npmplus-import",
};

/**
 * NPM_IMPORT_ROOT only exists for tests: everything then lives under that folder
 *
 * @returns {Object} absolute paths, plus `root` and the root-relative `rel`
 */
export const importPaths = () => {
	const root = process.env.NPM_IMPORT_ROOT || "/";
	return {
		root,
		rel: REL,
		...Object.fromEntries(Object.entries(REL).map(([k, v]) => [k, path.join(root, v)])),
	};
};

export class FileJournal {
	/**
	 * @param {string} stashDir  where originals are copied, inside the backup folder
	 */
	constructor(stashDir) {
		this.stashDir = stashDir;
		this.ops = [];
		this.seen = new Set();
		this.count = 0;
	}

	stashPath() {
		this.count += 1;
		return path.join(this.stashDir, String(this.count));
	}

	remember(target) {
		if (this.seen.has(target)) {
			return;
		}
		this.seen.add(target);
		let st = null;
		try {
			st = fs.lstatSync(target);
		} catch {
			this.ops.push({ kind: "created", target });
			return;
		}
		fs.mkdirSync(this.stashDir, { recursive: true, mode: 0o700 });
		if (st.isSymbolicLink()) {
			this.ops.push({ kind: "link", target, link: fs.readlinkSync(target) });
		} else if (st.isDirectory()) {
			const stash = this.stashPath();
			fs.cpSync(target, stash, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
			this.ops.push({ kind: "dir", target, stash, mode: st.mode });
		} else {
			const stash = this.stashPath();
			fs.copyFileSync(target, stash);
			this.ops.push({ kind: "file", target, stash, mode: st.mode });
		}
	}

	mkdirs(dir, mode = 0o755) {
		const missing = [];
		let d = dir;
		while (!fs.existsSync(d)) {
			missing.unshift(d);
			d = path.dirname(d);
		}
		for (const m of missing) {
			this.remember(m);
			fs.mkdirSync(m, { mode });
		}
	}

	write(target, content, mode = 0o644) {
		this.mkdirs(path.dirname(target));
		this.remember(target);
		fs.rmSync(target, { force: true });
		fs.writeFileSync(target, content, { mode, flag: "wx" });
	}

	symlink(target, linkTo) {
		this.mkdirs(path.dirname(target));
		this.remember(target);
		fs.rmSync(target, { force: true });
		fs.symlinkSync(linkTo, target);
	}

	remove(target) {
		this.remember(target);
		fs.rmSync(target, { recursive: true, force: true });
	}

	/**
	 * Puts back everything, newest change first
	 *
	 * @returns {string[]} paths that could not be restored
	 */
	rollback() {
		const failed = [];
		for (const op of [...this.ops].reverse()) {
			try {
				fs.rmSync(op.target, { recursive: true, force: true });
				if (op.kind === "link") {
					fs.symlinkSync(op.link, op.target);
				} else if (op.kind === "dir") {
					fs.cpSync(op.stash, op.target, {
						recursive: true,
						verbatimSymlinks: true,
						preserveTimestamps: true,
					});
					fs.chmodSync(op.target, op.mode & 0o7777);
				} else if (op.kind === "file") {
					fs.copyFileSync(op.stash, op.target);
					fs.chmodSync(op.target, op.mode & 0o7777);
				}
			} catch {
				failed.push(op.target);
			}
		}
		this.ops = [];
		return failed;
	}
}
