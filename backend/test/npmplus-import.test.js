/**
 * NPMplus import, on a fake export: simulation, real import, idempotence, conflicts, full rollback,
 * malicious archives, and no secret in reports or logs.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { captureOutput, setupTestDb, teardownTestDb, testDir } from "../testing/db.js";
import { buildExport, FAKE, packExport, rawTarGz } from "../testing/npmplus-fixture.js";

const { getCompiledSchema } = await import("../schema/index.js");
const { default: internalNginx } = await import("../internal/nginx.js");
const { default: internalImport } = await import("../internal/npmplus-import/index.js");
const { extractArchive, LIMITS } = await import("../internal/npmplus-import/archive.js");
const { reportToMarkdown } = await import("../internal/npmplus-import/report.js");
const { isAllowedForApiToken } = await import("../lib/express/api-token-guard.js");
const { default: internalAccessList } = await import("../internal/access-list.js");
const { default: Access } = await import("../lib/access.js");
const { default: TokenModel } = await import("../models/token.js");
const { default: userModel } = await import("../models/user.js");
const { default: userPermissionModel } = await import("../models/user_permission.js");
const { default: proxyHostModel } = await import("../models/proxy_host.js");
const { default: accessListModel } = await import("../models/access_list.js");

const root = path.join(testDir, "root");
const exportDir = path.join(testDir, "export");
let knex;
let admin;
let archive;
let pairs;
let nginxTest = async () => {};

const secrets = () => [
	FAKE.userHash,
	FAKE.listHash,
	FAKE.totp,
	FAKE.dnsCredentials,
	"FAKE-DNS-TOKEN",
	pairs.app.key.split("\n")[1],
	pairs.custom.key.split("\n")[1],
	"PRIVATE KEY",
	'"d": "fake"',
];

const assertNoSecret = (text, where) => {
	for (const s of secrets()) {
		assert.ok(!text.includes(s), `${where} contains a secret (${s.slice(0, 12)}…)`);
	}
};

const count = async (table) => Number((await knex(table).where("is_deleted", 0).count({ n: "*" }))[0].n);
const counts = async () => ({
	user: await count("user"),
	proxy_host: await count("proxy_host"),
	certificate: await count("certificate"),
	access_list: await count("access_list"),
	stream: await count("stream"),
	redirection_host: await count("redirection_host"),
	dead_host: await count("dead_host"),
});

const item = (report, type, sourceId) => report.items.find((i) => i.type === type && i.source_id === sourceId);

// The database and files back to a fresh instance with one admin
const reset = async () => {
	for (const t of [
		"proxy_host",
		"redirection_host",
		"dead_host",
		"stream",
		"certificate",
		"access_list_auth",
		"access_list_client",
		"access_list",
		"npmplus_import_item",
		"audit_log",
	]) {
		await knex(t).delete();
	}
	await knex("auth").whereNot("user_id", admin.id).delete();
	await knex("user_permission").whereNot("user_id", admin.id).delete();
	await knex("user").whereNot("id", admin.id).delete();
	fs.rmSync(root, { recursive: true, force: true });
	fs.mkdirSync(path.join(root, "data/nginx/proxy_host"), { recursive: true });
};

before(async () => {
	knex = await setupTestDb();
	await getCompiledSchema();
	process.env.NPM_IMPORT_ROOT = root;

	// No nginx outside the container: configs go under the test root, nginx -t is controllable
	internalNginx.getConfigName = (type, id) =>
		path.join(root, "data/nginx", internalNginx.getFileFriendlyHostType(type), `${id}.conf`);
	internalNginx.generateConfig = async (type, host) => {
		const file = internalNginx.getConfigName(type, host.id);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(
			file,
			`# ${type} ${host.id} cert ${host.certificate?.id || 0} acl ${host.access_list?.id || 0}\n`,
		);
	};
	internalNginx.test = () => nginxTest();
	internalNginx.reload = async () => {};

	admin = await userModel.query().insertAndFetch({
		email: "local-admin@example.test",
		name: "Local",
		nickname: "l",
		avatar: "",
		roles: ["admin"],
	});
	await userPermissionModel.query().insert({
		user_id: admin.id,
		visibility: "all",
		proxy_hosts: "manage",
		redirection_hosts: "manage",
		dead_hosts: "manage",
		streams: "manage",
		access_lists: "manage",
		certificates: "manage",
	});

	({ pairs } = buildExport(exportDir));
	archive = await packExport(exportDir, path.join(testDir, "export.tar.gz"));
});

beforeEach(async () => {
	nginxTest = async () => {};
	await reset();
});

after(async () => {
	delete process.env.NPM_IMPORT_ROOT;
	await teardownTestDb();
});

const openArchive = async () => internalImport.openUpload(fs.readFileSync(archive));

describe("NPMplus import: simulation", () => {
	it("reports every object with a reason, and changes nothing", async () => {
		const before = await counts();
		const id = await openArchive();
		const report = await internalImport.simulate(id, "skip");
		internalImport.discard(id);

		assert.deepEqual(await counts(), before);
		assert.equal(report.applied, false);
		assert.equal(item(report, "proxy_host", 10).action, "create");
		assert.match(item(report, "proxy_host", 12).reason, /grpc/);
		assert.match(item(report, "proxy_host", 13).disabled, /auth_request/);
		assert.equal(item(report, "proxy_host", 14).reason, "deleted in NPMplus");
		assert.match(item(report, "proxy_host", 15).disabled, /certificate/);
		assert.match(item(report, "certificate", 6).reason, /missing/);
		assert.match(item(report, "stream", 41).reason, /port ranges/);
		assert.match(item(report, "stream", 42).disabled, /PROXY protocol/);

		const app = item(report, "proxy_host", 10);
		const options = app.degradations.map((d) => d.option);
		assert.ok(options.includes("npmplus_x_frame_options"));
		assert.ok(options.includes("npmplus_disable_uri_sanitisation"));
		assert.ok(options.includes("advanced_config"));
		assert.ok(options.includes("block_exploits"));
		assert.ok(
			item(report, "certificate", 3).degradations.some((d) => d.option === "required_profile"),
			"shortlived profile reported",
		);
		assert.ok(item(report, "certificate", 3).degradations.some((d) => d.option === "renewal hooks"));
	});

	it("never puts a secret in the report", async () => {
		const id = await openArchive();
		const report = await internalImport.simulate(id, "skip");
		internalImport.discard(id);
		assertNoSecret(JSON.stringify(report), "JSON report");
		assertNoSecret(reportToMarkdown(report), "Markdown report");
	});
});

describe("NPMplus import: apply", () => {
	it("imports hosts, certificates, access lists and users, then is idempotent", async () => {
		const { result: report, output } = await captureOutput(async () => {
			const id = await openArchive();
			return internalImport.apply(id, "skip", admin.id);
		});
		assert.ok(!(report instanceof Error), report?.message);
		assert.equal(report.applied, true);
		assertNoSecret(output, "logs");
		assertNoSecret(JSON.stringify(report), "report");

		const c = await counts();
		assert.deepEqual(c, {
			user: 3,
			proxy_host: 5,
			certificate: 2,
			access_list: 1,
			stream: 2,
			redirection_host: 1,
			dead_host: 1,
		});

		// Proxy host: behaviour of NPMplus kept, references remapped
		const appId = item(report, "proxy_host", 10).target_id ?? null;
		const host = await proxyHostModel
			.query()
			.where("is_deleted", 0)
			.whereRaw("domain_names LIKE ?", ['%"app.example.test"%'])
			.first();
		assert.equal(appId, null);
		assert.equal(host.allow_websocket_upgrade, true);
		assert.equal(host.http2_support, true);
		assert.equal(host.block_exploits, false);
		assert.equal(host.advanced_config, "set_real_ip_from 10.0.0.0/8;");
		const cert = await knex("certificate").where("id", host.certificate_id).first();
		assert.equal(cert.provider, "letsencrypt");
		const list = await accessListModel.query().findById(host.access_list_id).withGraphFetched("[items,clients]");
		assert.equal(list.items[0].password, FAKE.listHash);
		assert.equal(list.items[0].meta.hashed, true);

		const custom = await proxyHostModel
			.query()
			.whereRaw("domain_names LIKE ?", ['%"custom.example.test"%'])
			.first();
		assert.equal(custom.locations.length, 1);
		assert.equal(custom.locations[0].forward_path, "/v1");
		const owner = await knex("user").where("email", "owner@example.test").first();
		assert.equal(custom.owner_user_id, owner.id);
		const ownerAuth = await knex("auth").where("user_id", owner.id).first();
		assert.equal(ownerAuth.secret, FAKE.userHash, "bcrypt hash copied, not hashed again");
		assert.equal(JSON.parse(ownerAuth.meta).totp_enabled, true);

		const noPort = await proxyHostModel
			.query()
			.whereRaw("domain_names LIKE ?", ['%"noport.example.test"%'])
			.first();
		assert.equal(noPort.forward_port, 80, "an empty NPMplus port means nginx's default, 80");
		const junk = await knex("certificate").where("provider", "other").first();
		assert.deepEqual(JSON.parse(junk.domain_names), ["custom.example.test"], "domains read from the certificate");

		const disabled = await proxyHostModel.query().whereRaw("domain_names LIKE ?", ['%"sso.example.test"%']).first();
		assert.equal(disabled.enabled, false);

		// Files
		const le = path.join(root, "etc/letsencrypt");
		const lineage = `npm-${cert.id}`;
		assert.equal(
			fs.readlinkSync(path.join(le, "live", lineage, "fullchain.pem")),
			`../../archive/${lineage}/fullchain2.pem`,
		);
		assert.equal(fs.readFileSync(path.join(le, "archive", lineage, "privkey2.pem"), "utf8"), pairs.app.key);
		assert.equal(fs.statSync(path.join(le, "archive", lineage, "privkey2.pem")).mode & 0o777, 0o600);
		const conf = fs.readFileSync(path.join(le, "renewal", `${lineage}.conf`), "utf8");
		assert.match(conf, new RegExp(`archive_dir = /etc/letsencrypt/archive/${lineage}`));
		assert.match(conf, /webroot_path = \/data\/letsencrypt-acme-challenge,/);
		assert.match(conf, /app\.example\.test = \/data\/letsencrypt-acme-challenge/);
		assert.match(conf, new RegExp(`account = ${FAKE.account}`));
		for (const gone of ["required_profile", "pre_hook", "/data/tls", "config_dir", "work_dir", "logs_dir"]) {
			assert.ok(!conf.includes(gone), `renewal conf still has ${gone}`);
		}
		assert.ok(
			fs.existsSync(
				path.join(le, "accounts/acme-v02.api.letsencrypt.org/directory", FAKE.account, "private_key.json"),
			),
		);
		assert.equal(
			fs.readFileSync(path.join(root, "data/access", String(list.id)), "utf8"),
			`alice:${FAKE.listHash}\n`,
		);
		const customCert = await knex("certificate").where("provider", "other").first();
		assert.equal(
			fs.readFileSync(path.join(root, "data/custom_ssl", `npm-${customCert.id}`, "privkey.pem"), "utf8"),
			pairs.custom.key,
		);
		assert.ok(fs.existsSync(internalNginx.getConfigName("proxy_host", host.id)));
		assert.ok(
			!fs.existsSync(internalNginx.getConfigName("proxy_host", disabled.id)),
			"no config for a disabled host",
		);
		assert.ok(fs.existsSync(path.join(report.backup, "database.sqlite")));
		assert.equal(fs.statSync(report.backup).mode & 0o777, 0o700);

		// Again: nothing new, everything recognised
		const again = await internalImport.apply(await openArchive(), "rename", admin.id);
		assert.deepEqual(await counts(), c);
		assert.equal(item(again, "proxy_host", 10).reason, "already imported");
		assert.equal(item(again, "certificate", 3).reason, "already imported");
		assert.equal(item(again, "access_list", 1).reason, "already imported");
	});

	it("keeps, replaces or renames what already exists", async () => {
		const existing = await proxyHostModel.query().insertAndFetch({
			owner_user_id: admin.id,
			domain_names: ["app.example.test"],
			forward_scheme: "http",
			forward_host: "10.9.9.9",
			forward_port: 81,
			access_list_id: 0,
			certificate_id: 0,
			advanced_config: "",
			meta: {},
			locations: [],
		});
		const list = await accessListModel
			.query()
			.insertAndFetch({ owner_user_id: admin.id, name: "Office", meta: {} });

		const skip = await internalImport.simulate(await openArchive(), "skip");
		assert.equal(item(skip, "proxy_host", 10).action, "skip");
		assert.equal(item(skip, "proxy_host", 10).target_id, existing.id);
		assert.equal(item(skip, "access_list", 1).action, "skip");

		const rename = await internalImport.simulate(await openArchive(), "rename");
		assert.equal(item(rename, "access_list", 1).action, "rename");
		assert.equal(item(rename, "proxy_host", 10).action, "skip", "hosts cannot be renamed");

		const report = await internalImport.apply(await openArchive(), "replace", admin.id);
		assert.equal(item(report, "proxy_host", 10).action, "replace");
		const replaced = await proxyHostModel.query().findById(existing.id);
		assert.equal(replaced.forward_host, "10.0.0.10");
		assert.equal(replaced.access_list_id, list.id);
		assert.equal(await count("access_list"), 1);
	});

	it("never modifies an existing user", async () => {
		await userModel
			.query()
			.insert({ email: "owner@example.test", name: "Kept", nickname: "k", avatar: "", roles: [] });
		const report = await internalImport.apply(await openArchive(), "replace", admin.id);
		assert.equal(item(report, "user", 2).action, "skip");
		const kept = await knex("user").where("email", "owner@example.test").first();
		assert.equal(kept.name, "Kept");
		assert.equal(await knex("auth").where("user_id", kept.id).first(), undefined);
	});

	it("rolls everything back when nginx -t fails", async () => {
		const accessFile = path.join(root, "data/access/1");
		fs.mkdirSync(path.dirname(accessFile), { recursive: true });
		fs.writeFileSync(accessFile, "previous content\n");
		const before = await counts();
		const audit = Number((await knex("audit_log").count({ n: "*" }))[0].n);

		nginxTest = async () => {
			throw new Error("nginx: [emerg] fake failure");
		};
		await assert.rejects(internalImport.apply(await openArchive(), "skip", admin.id), /nothing was changed/);

		assert.deepEqual(await counts(), before);
		assert.equal(Number((await knex("audit_log").count({ n: "*" }))[0].n), audit);
		assert.equal(Number((await knex("npmplus_import_item").count({ n: "*" }))[0].n), 0);
		assert.equal(fs.readFileSync(accessFile, "utf8"), "previous content\n");
		assert.deepEqual(fs.readdirSync(path.join(root, "data/nginx/proxy_host")), []);
		assert.ok(!fs.existsSync(path.join(root, "etc/letsencrypt/live")));
		assert.ok(!fs.existsSync(path.join(root, "data/custom_ssl")));
	});
});

describe("NPMplus import: archives", () => {
	const rejects = async (entries, pattern) => {
		const file = path.join(testDir, "bad.tar.gz");
		fs.writeFileSync(file, rawTarGz(entries));
		const dest = path.join(testDir, `bad-${Math.random().toString(16).slice(2)}`);
		await assert.rejects(extractArchive(file, dest), pattern);
		assert.ok(!fs.existsSync(dest), "extraction folder removed");
	};

	it("rejects path traversal, absolute paths and unexpected files", async () => {
		await rejects([{ name: "../evil", content: "x" }], /unsafe path/);
		await rejects([{ name: "access/../../evil", content: "x" }], /unsafe path/);
		await rejects([{ name: "/etc/cron.d/evil", content: "x" }], /unsafe path/);
		await rejects([{ name: "nginx/proxy_host/1.conf", content: "x" }], /unexpected file/);
		await rejects([{ name: "access/1; rm", content: "x" }], /unexpected file/);
	});

	it("rejects links other than live/ links into their own lineage, and special files", async () => {
		await rejects([{ name: "access/1", type: "2", link: "/etc/shadow" }], /link outside/);
		await rejects([{ name: "tls/certbot/live/npm-1/privkey.pem", type: "2", link: "/etc/shadow" }], /own archive/);
		await rejects(
			[{ name: "tls/certbot/live/npm-1/privkey.pem", type: "2", link: "../../archive/npm-2/privkey1.pem" }],
			/own archive/,
		);
		await rejects([{ name: "access/1", type: "1", link: "database.sqlite" }], /not allowed/);
		await rejects([{ name: "access/1", type: "3" }], /not allowed/);
		await rejects(
			[{ name: "tls/certbot/live/npm-1/cert.pem", type: "2", link: "../../archive/npm-1/cert1.pem" }],
			/missing file/,
		);
	});

	it("enforces the size and entry limits", async () => {
		const saved = { ...LIMITS };
		try {
			LIMITS.entries = 2;
			await rejects(
				[
					{ name: "access/1", content: "a" },
					{ name: "access/2", content: "b" },
					{ name: "access/3", content: "c" },
				],
				/too many entries/,
			);
			LIMITS.entries = saved.entries;
			LIMITS.fileBytes = 10;
			await rejects([{ name: "access/1", content: "x".repeat(11) }], /larger than/);
		} finally {
			Object.assign(LIMITS, saved);
		}
	});

	it("rejects something that is not an export", async () => {
		const file = path.join(testDir, "not.tar.gz");
		fs.writeFileSync(file, "not an archive");
		await assert.rejects(extractArchive(file, path.join(testDir, "not")), /not a valid/);
		await assert.rejects(
			internalImport.openUpload(rawTarGz([{ name: "access/1", content: "x" }])),
			/database.sqlite is missing/,
		);
	});
});

describe("NPMplus import: access", () => {
	it("is for admins in a web session only", async () => {
		const user = await userModel
			.query()
			.insertAndFetch({ email: "u@example.test", name: "U", nickname: "u", avatar: "", roles: [] });
		await userPermissionModel.query().insert({
			user_id: user.id,
			visibility: "all",
			proxy_hosts: "manage",
			redirection_hosts: "manage",
			dead_hosts: "manage",
			streams: "manage",
			access_lists: "manage",
			certificates: "manage",
		});
		const token = await TokenModel().create({ iss: "api", scope: ["user"], attrs: { id: user.id } });
		const access = new Access(token.token);
		await access.load();
		await assert.rejects(access.can("npmplus_import:run"));
		for (const p of ["/import/npmplus", "/import/npmplus/abc/apply", "/import/npmplus/abc/simulate"]) {
			assert.equal(isAllowedForApiToken("POST", p), false);
		}
	});

	it("writes stored hashes as is when an access list is rebuilt", async () => {
		const file = path.join(testDir, "htpasswd-test");
		const saved = internalAccessList.getFilename;
		internalAccessList.getFilename = () => file;
		try {
			await internalAccessList.build({
				id: 99,
				name: "x",
				items: [{ username: "alice", password: FAKE.listHash, meta: { hashed: true } }],
			});
			assert.equal(fs.readFileSync(file, "utf8"), `alice:${FAKE.listHash}\n`);
			await assert.rejects(
				internalAccessList.build({
					id: 99,
					name: "x",
					items: [{ username: "a", password: "plain", meta: { hashed: true } }],
				}),
			);
		} finally {
			internalAccessList.getFilename = saved;
		}
	});
});
