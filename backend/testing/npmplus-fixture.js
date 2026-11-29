/**
 * A fake NPMplus export with the same layout as a real one. Every key, certificate and hash in it
 * is generated or made up for the tests.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import * as tar from "tar";

export const FAKE = {
	userHash: `$2y$10$${"FakeUserHashForTestsOnly".padEnd(53, "x")}`,
	listHash: `$2y$10$${"FakeListHashForTestsOnly".padEnd(53, "y")}`,
	totp: "FAKETOTPSECRETFORTESTS",
	dnsCredentials: "dns_cloudflare_api_token = FAKE-DNS-TOKEN",
	account: "0123456789abcdef0123456789abcdef",
};

const CREATED = "2026-01-01 00:00:00";

const DDL = `
CREATE TABLE user (id integer primary key, created_on datetime, modified_on datetime, is_deleted integer default 0, is_disabled integer default 0, email varchar, name varchar, nickname varchar, avatar varchar, roles json);
CREATE TABLE auth (id integer primary key, created_on datetime, modified_on datetime, user_id integer, type varchar, secret varchar, meta json, is_deleted integer default 0);
CREATE TABLE user_permission (id integer primary key, created_on datetime, modified_on datetime, user_id integer, visibility varchar, proxy_hosts varchar, redirection_hosts varchar, dead_hosts varchar, streams varchar, access_lists varchar, certificates varchar);
CREATE TABLE access_list (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, name varchar, meta json, satisfy_any integer default 0, pass_auth integer default 1);
CREATE TABLE access_list_auth (id integer primary key, created_on datetime, modified_on datetime, access_list_id integer, username varchar, password varchar, meta json);
CREATE TABLE access_list_client (id integer primary key, created_on datetime, modified_on datetime, access_list_id integer, address varchar, directive varchar, meta json);
CREATE TABLE certificate (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, provider varchar, nice_name varchar, domain_names json, expires_on datetime, meta json);
CREATE TABLE proxy_host (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, domain_names json, forward_host varchar, forward_port integer, access_list_id integer default 0, certificate_id integer default 0, ssl_forced integer default 0, caching_enabled integer default 0, block_exploits integer default 0, advanced_config text default '', meta json, allow_websocket_upgrade integer default 0, http2_support integer default 0, forward_scheme varchar default 'http', enabled integer default 1, locations json, hsts_enabled integer default 0, hsts_subdomains integer default 0, trust_forwarded_proto integer default 0, npmplus_x_frame_options varchar default 'SAMEORIGIN', npmplus_auth_request varchar default 'none', npmplus_http3_support integer default 0, npmplus_location_config text default '', npmplus_access_list_ids json, npmplus_access_list_type varchar default 'public', npmplus_disable_uri_sanitisation integer default 0);
CREATE TABLE npmplus_proxy_host_access_list (proxy_host_id integer, access_list_id integer);
CREATE TABLE redirection_host (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, domain_names json, forward_domain_name varchar, preserve_path integer default 0, certificate_id integer default 0, ssl_forced integer default 0, block_exploits integer default 0, advanced_config text default '', meta json, http2_support integer default 0, enabled integer default 1, hsts_enabled integer default 0, hsts_subdomains integer default 0, forward_scheme varchar default '$scheme', forward_http_code integer default 302, npmplus_http3_support integer default 0);
CREATE TABLE dead_host (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, domain_names json, certificate_id integer default 0, ssl_forced integer default 0, advanced_config text default '', meta json, http2_support integer default 0, enabled integer default 1, hsts_enabled integer default 0, hsts_subdomains integer default 0, npmplus_http3_support integer default 0);
CREATE TABLE stream (id integer primary key, created_on datetime, modified_on datetime, owner_user_id integer, is_deleted integer default 0, incoming_port varchar, forwarding_host varchar, forwarding_port varchar, tcp_forwarding integer default 0, udp_forwarding integer default 0, meta json, enabled integer default 1, certificate_id integer default 0, npmplus_proxy_protocol_forwarding integer default 0, npmplus_proxy_tls integer default 0, npmplus_description varchar, npmplus_advanced_config text default '');
CREATE TABLE setting (id varchar primary key, name varchar, description varchar, value varchar, meta json);
`;

/**
 * Self-signed certificate and key (EC P-256), from openssl
 */
export const makeKeyPair = (cn, days = 60) => {
	const out = execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"ec",
			"-pkeyopt",
			"ec_paramgen_curve:prime256v1",
			"-nodes",
			"-subj",
			`/CN=${cn}`,
			"-days",
			String(days),
			"-keyout",
			"-",
			"-out",
			"-",
		],
		{ stdio: ["ignore", "pipe", "ignore"] },
	).toString();
	const key = out.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----\n/)[0];
	const cert = out.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----\n/)[0];
	return { key, cert };
};

const write = (root, rel, content, mode = 0o600) => {
	const abs = path.join(root, rel);
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, content, { mode });
};

const renewal = (id, domain) => `version = 5.1.0
archive_dir = /data/tls/certbot/archive/npm-${id}
cert = /data/tls/certbot/live/npm-${id}/cert.pem
privkey = /data/tls/certbot/live/npm-${id}/privkey.pem
chain = /data/tls/certbot/live/npm-${id}/chain.pem
fullchain = /data/tls/certbot/live/npm-${id}/fullchain.pem

[renewalparams]
reuse_key = True
account = ${FAKE.account}
key_type = ecdsa
elliptic_curve = secp384r1
required_profile = shortlived
pre_hook = touch /tmp/npmplus-import-pwned
config_dir = /data/tls/certbot
work_dir = /tmp/certbot-work
logs_dir = /tmp/certbot-log
server = https://acme-v02.api.letsencrypt.org/directory
authenticator = webroot
webroot_path = /data/tls/certbot/acme-challenge,
[[webroot_map]]
${domain} = /data/tls/certbot/acme-challenge
`;

/**
 * @param   {string} root  empty folder to write the export to
 * @returns {Object}       { root, pairs }
 */
export const buildExport = (root) => {
	fs.mkdirSync(root, { recursive: true });
	const pairs = { app: makeKeyPair("app.example.test"), custom: makeKeyPair("custom.example.test") };

	const db = new Database(path.join(root, "database.sqlite"));
	db.exec(DDL);
	const ins = (table, row) => {
		const cols = Object.keys(row);
		db.prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(
			...cols.map((c) => (row[c] !== null && typeof row[c] === "object" ? JSON.stringify(row[c]) : row[c])),
		);
	};
	const t = { created_on: CREATED, modified_on: CREATED };

	ins("user", {
		id: 1,
		...t,
		email: "admin@example.test",
		name: "Admin",
		nickname: "a",
		avatar: "",
		roles: ["admin"],
	});
	ins("user", { id: 2, ...t, email: "owner@example.test", name: "Owner", nickname: "o", avatar: "", roles: [] });
	ins("auth", { id: 1, ...t, user_id: 1, type: "password", secret: FAKE.userHash, meta: {} });
	ins("auth", {
		id: 2,
		...t,
		user_id: 2,
		type: "password",
		secret: FAKE.userHash,
		meta: { totp_secret: FAKE.totp, totp_enabled: true, backup_codes: ["$2y$10$fakebackupcodehash"] },
	});
	ins("user_permission", {
		id: 1,
		...t,
		user_id: 2,
		visibility: "user",
		proxy_hosts: "manage",
		redirection_hosts: "view",
		dead_hosts: "hidden",
		streams: "hidden",
		access_lists: "view",
		certificates: "view",
	});

	ins("access_list", { id: 1, ...t, owner_user_id: 1, name: "Office", meta: {}, satisfy_any: 1, pass_auth: 0 });
	ins("access_list_auth", { id: 1, ...t, access_list_id: 1, username: "alice", password: FAKE.listHash, meta: {} });
	ins("access_list_client", {
		id: 1,
		...t,
		access_list_id: 1,
		address: "192.168.0.0/24",
		directive: "allow",
		meta: {},
	});

	ins("certificate", {
		id: 3,
		...t,
		owner_user_id: 1,
		provider: "letsencrypt",
		nice_name: "",
		domain_names: ["app.example.test"],
		expires_on: CREATED,
		meta: { dns_challenge: false },
	});
	ins("certificate", {
		id: 4,
		...t,
		owner_user_id: 2,
		provider: "other",
		nice_name: "Custom",
		// As NPMplus can store it: not a domain list at all
		domain_names: ["Junk,"],
		expires_on: CREATED,
		meta: { certificate: pairs.custom.cert, certificate_key: pairs.custom.key },
	});
	ins("certificate", {
		id: 5,
		...t,
		is_deleted: 1,
		owner_user_id: 1,
		provider: "letsencrypt",
		nice_name: "",
		domain_names: ["old.example.test"],
		expires_on: CREATED,
		meta: {},
	});
	ins("certificate", {
		id: 6,
		...t,
		owner_user_id: 1,
		provider: "letsencrypt",
		nice_name: "",
		domain_names: ["nofiles.example.test"],
		expires_on: CREATED,
		meta: { dns_challenge: true, dns_provider: "cloudflare", dns_provider_credentials: FAKE.dnsCredentials },
	});

	const host = (row) =>
		ins("proxy_host", {
			...t,
			owner_user_id: 1,
			forward_scheme: "http",
			forward_host: "10.0.0.10",
			forward_port: 8080,
			meta: {},
			locations: [],
			...row,
		});
	host({
		id: 10,
		domain_names: ["app.example.test"],
		certificate_id: 3,
		ssl_forced: 1,
		hsts_enabled: 1,
		block_exploits: 1,
		advanced_config: "set_real_ip_from 10.0.0.0/8;",
		npmplus_access_list_type: "custom",
		npmplus_access_list_ids: [1],
	});
	ins("npmplus_proxy_host_access_list", { proxy_host_id: 10, access_list_id: 1 });
	host({
		id: 11,
		owner_user_id: 2,
		domain_names: ["custom.example.test"],
		certificate_id: 4,
		npmplus_disable_uri_sanitisation: 1,
		npmplus_x_frame_options: "none",
		locations: [
			{
				path: "/api",
				forward_scheme: "http",
				forward_host: "10.0.0.11/v1",
				forward_port: 9000,
				npmplus_enabled: true,
				npmplus_access_list_type: "global",
				npmplus_fancyindex: 1,
			},
			{
				path: "/old",
				forward_scheme: "http",
				forward_host: "10.0.0.12",
				forward_port: 9000,
				npmplus_enabled: false,
			},
		],
	});
	host({ id: 12, domain_names: ["grpc.example.test"], forward_scheme: "grpc" });
	host({ id: 13, domain_names: ["sso.example.test"], npmplus_auth_request: "authelia" });
	host({ id: 14, is_deleted: 1, domain_names: ["gone.example.test"] });
	host({ id: 15, domain_names: ["nofiles.example.test"], certificate_id: 6, ssl_forced: 1 });
	host({ id: 16, domain_names: ["noport.example.test"], forward_port: null });

	ins("redirection_host", {
		id: 20,
		...t,
		owner_user_id: 1,
		domain_names: ["www.example.test"],
		forward_domain_name: "example.test",
		meta: {},
	});
	ins("dead_host", { id: 30, ...t, owner_user_id: 1, domain_names: ["dead.example.test"], meta: {} });
	ins("stream", {
		id: 40,
		...t,
		owner_user_id: 1,
		incoming_port: "8443",
		forwarding_host: "10.0.0.20",
		forwarding_port: "443",
		tcp_forwarding: 1,
		meta: {},
	});
	ins("stream", {
		id: 41,
		...t,
		owner_user_id: 1,
		incoming_port: "1000-2000",
		forwarding_host: "10.0.0.20",
		forwarding_port: "1000",
		tcp_forwarding: 1,
		meta: {},
	});
	ins("stream", {
		id: 42,
		...t,
		owner_user_id: 1,
		incoming_port: "2222",
		forwarding_host: "10.0.0.21",
		forwarding_port: "22",
		tcp_forwarding: 1,
		npmplus_proxy_protocol_forwarding: 1,
		meta: {},
	});
	ins("setting", { id: "default-site", name: "Default Site", description: "", value: "congratulations", meta: {} });
	db.close();

	// Let's Encrypt lineage npm-3, two versions
	const arch = "tls/certbot/archive/npm-3";
	for (const k of [1, 2]) {
		write(root, `${arch}/cert${k}.pem`, pairs.app.cert, 0o644);
		write(root, `${arch}/chain${k}.pem`, pairs.app.cert, 0o644);
		write(root, `${arch}/fullchain${k}.pem`, pairs.app.cert, 0o644);
		write(root, `${arch}/privkey${k}.pem`, pairs.app.key);
	}
	fs.mkdirSync(path.join(root, "tls/certbot/live/npm-3"), { recursive: true });
	for (const n of ["cert", "chain", "fullchain", "privkey"]) {
		fs.symlinkSync(`../../archive/npm-3/${n}2.pem`, path.join(root, `tls/certbot/live/npm-3/${n}.pem`));
	}
	write(root, "tls/certbot/live/README", "fake");
	write(root, "tls/certbot/renewal/npm-3.conf", renewal(3, "app.example.test"), 0o644);
	const acct = `tls/certbot/accounts/acme-v02.api.letsencrypt.org/directory/${FAKE.account}`;
	write(root, `${acct}/meta.json`, '{"creation_host": "fake"}');
	write(root, `${acct}/regr.json`, '{"body": {}, "uri": "https://example.test/acct/fake"}');
	write(root, `${acct}/private_key.json`, '{"kty": "RSA", "n": "fake", "e": "AQAB", "d": "fake"}');
	write(root, "tls/custom/npm-4/fullchain.pem", pairs.custom.cert, 0o644);
	write(root, "tls/custom/npm-4/privkey.pem", pairs.custom.key);
	write(root, "access/1", `alice:${FAKE.listHash}\n`);
	write(root, "manifest.json", JSON.stringify({ format: "npmplus-export", version: 1 }));
	return { root, pairs };
};

/**
 * @param   {string} dir      export folder
 * @param   {string} file     .tar.gz to write
 */
export const packExport = async (dir, file) => {
	await tar.c({ gzip: true, file, cwd: dir, portable: true }, fs.readdirSync(dir));
	return file;
};

/**
 * A hand-made .tar.gz, for archives tar.c refuses to produce (traversal, devices, links...)
 *
 * @param   {Object[]} entries  { name, type: "0" file | "1" hard link | "2" symlink | "3" char device | "5" dir, content, link }
 * @returns {Buffer}
 */
export const rawTarGz = (entries) => {
	const blocks = [];
	for (const e of entries) {
		const body = Buffer.from(e.content || "");
		const h = Buffer.alloc(512);
		h.write(e.name, 0, 100);
		h.write("0000644\0", 100);
		h.write("0000000\0", 108);
		h.write("0000000\0", 116);
		h.write(`${(e.type === "0" || !e.type ? body.length : 0).toString(8).padStart(11, "0")}\0`, 124);
		h.write("00000000000\0", 136);
		h.write("        ", 148);
		h.write(e.type || "0", 156);
		h.write(e.link || "", 157, 100);
		h.write("ustar\0", 257);
		h.write("00", 263);
		let sum = 0;
		for (const b of h) {
			sum += b;
		}
		h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
		blocks.push(h);
		if (!e.type || e.type === "0") {
			blocks.push(body, Buffer.alloc((512 - (body.length % 512)) % 512));
		}
	}
	blocks.push(Buffer.alloc(1024));
	return zlib.gzipSync(Buffer.concat(blocks));
};
