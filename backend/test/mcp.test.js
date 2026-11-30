/**
 * MCP server: off unless MCP_ENABLED=true, API tokens only, tools limited to what the token and its
 * user may do, writes refused for read-only tokens and outside MCP_FORWARD_ALLOWLIST, no secrets in
 * responses, and every write audited with the token's name.
 */
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { setupTestDb, teardownTestDb } from "../testing/db.js";

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { default: app } = await import("../app.js");
const { getCompiledSchema } = await import("../schema/index.js");
const { default: Access } = await import("../lib/access.js");
const { assertForwardHostAllowed } = await import("../lib/mcp/forward-policy.js");
const { setStoredMcpSettings } = await import("../lib/mcp/config.js");
const { tools } = await import("../internal/mcp-tools.js");
const { default: internalApiToken } = await import("../internal/api-token.js");
const { default: internalNginx } = await import("../internal/nginx.js");
const { default: TokenModel } = await import("../models/token.js");
const { default: userModel } = await import("../models/user.js");
const { default: userPermissionModel } = await import("../models/user_permission.js");
const { default: proxyHostModel } = await import("../models/proxy_host.js");
const { default: certificateModel } = await import("../models/certificate.js");
const { default: accessListModel } = await import("../models/access_list.js");
const { default: accessListAuthModel } = await import("../models/access_list_auth.js");

const ALL = {
	proxy_hosts: "manage",
	redirection_hosts: "manage",
	dead_hosts: "manage",
	streams: "manage",
	access_lists: "manage",
	certificates: "manage",
};

const FAKE_KEY = "-----BEGIN PRIVATE KEY-----\nTESTONLYnotarealkey\n-----END PRIVATE KEY-----";
const FAKE_HASH = "$2y$10$abcdefghijklmnopqrstuuJ9aR1ZkqQ8x0e3yTn5rVb2Wc4Lm6Pq";

let knex;
let server;
let baseUrl;
let admin;
let createdOnly;
const tokens = {};

const createUser = async (email, roles, perms) => {
	const user = await userModel.query().insertAndFetch({ email, name: email, nickname: email, avatar: "", roles });
	await userPermissionModel.query().insert({ user_id: user.id, ...perms });
	return user;
};

const newToken = async (user, scopes) => {
	const signed = await TokenModel().create({ iss: "api", scope: ["user"], attrs: { id: user.id } });
	const session = new Access(signed.token);
	await session.load();
	return (await internalApiToken.create(session, { name: `t-${scopes.join("+")}`, scopes })).token;
};

const host = (ownerId, domain, forwardHost = "10.0.0.10") =>
	proxyHostModel.query().insertAndFetch({
		owner_user_id: ownerId,
		domain_names: [domain],
		forward_scheme: "http",
		forward_host: forwardHost,
		forward_port: 8080,
		access_list_id: 0,
		certificate_id: 0,
		advanced_config: "",
		meta: {},
		locations: [],
	});

const connect = async (token) => {
	const client = new Client({ name: "test", version: "1.0.0" });
	const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
		requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
	});
	await client.connect(transport);
	return client;
};

const call = async (client, name, args) => {
	const res = await client.callTool({ name, arguments: args });
	const text = res.content?.[0]?.text || "";
	return { isError: !!res.isError, text, data: res.isError ? null : JSON.parse(text) };
};

// Raw request, for headers fetch won't let us set (Host)
const raw = (path, { method = "POST", headers = {}, body } = {}) =>
	new Promise((resolve, reject) => {
		const url = new URL(path, baseUrl);
		const req = http.request(
			{
				host: url.hostname,
				port: url.port,
				path: url.pathname,
				method,
				headers: {
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					...headers,
				},
			},
			(res) => {
				let data = "";
				res.on("data", (c) => {
					data += c;
				});
				res.on("end", () => resolve({ status: res.statusCode, body: data }));
			},
		);
		req.on("error", reject);
		req.end(body ? JSON.stringify(body) : undefined);
	});

const initBody = {
	jsonrpc: "2.0",
	id: 1,
	method: "initialize",
	params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } },
};

before(async () => {
	knex = await setupTestDb();
	await getCompiledSchema();

	// No nginx outside the container: the config side is covered by the end to end tests
	internalNginx.configure = async () => ({});
	internalNginx.reload = async () => {};

	admin = await createUser("admin@example.test", ["admin"], { visibility: "all", ...ALL });
	createdOnly = await createUser("owner@example.test", [], { visibility: "user", ...ALL });

	tokens.readOnly = await newToken(admin, ["read", "mcp"]);
	tokens.adminWrite = await newToken(admin, ["read", "mcp", "proxy_hosts:write", "redirection_hosts:write"]);
	tokens.noMcp = await newToken(admin, ["read", "proxy_hosts:write"]);
	tokens.createdOnly = await newToken(createdOnly, ["read", "mcp", "proxy_hosts:write"]);
	tokens.rateLimited = await newToken(admin, ["read", "mcp"]);

	await new Promise((resolve) => {
		server = app.listen(0, "127.0.0.1", resolve);
	});
	baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
	process.env.MCP_ENABLED = "true";
	delete process.env.MCP_READ_ONLY;
	delete process.env.MCP_ALLOWED_ORIGINS;
	delete process.env.MCP_RATE_LIMIT;
	process.env.MCP_FORWARD_ALLOWLIST = "10.0.0.0/8";
});

after(async () => {
	await new Promise((resolve) => server.close(resolve));
	await teardownTestDb();
});

describe("MCP endpoint", () => {
	it("is a 404 unless MCP_ENABLED=true", async () => {
		delete process.env.MCP_ENABLED;
		const res = await raw("/mcp", { headers: { authorization: `Bearer ${tokens.readOnly}` }, body: initBody });
		assert.equal(res.status, 404);
		process.env.MCP_ENABLED = "false";
		assert.equal((await raw("/mcp", { body: initBody })).status, 404);
	});

	it("only accepts API tokens with the mcp scope", async () => {
		assert.equal((await raw("/mcp", { body: initBody })).status, 401);

		const signed = await TokenModel().create({ iss: "api", scope: ["user"], attrs: { id: admin.id } });
		const jwt = await raw("/mcp", { headers: { authorization: `Bearer ${signed.token}` }, body: initBody });
		assert.equal(jwt.status, 401);

		const noScope = await raw("/mcp", { headers: { authorization: `Bearer ${tokens.noMcp}` }, body: initBody });
		assert.equal(noScope.status, 403);

		const forged = await raw("/mcp", {
			headers: { authorization: `Bearer ${tokens.readOnly.slice(0, -2)}xx` },
			body: initBody,
		});
		assert.equal(forged.status, 401);
	});

	it("refuses unknown Host and Origin headers (DNS rebinding)", async () => {
		const auth = { authorization: `Bearer ${tokens.readOnly}` };
		assert.equal((await raw("/mcp", { headers: { ...auth, host: "evil.example" }, body: initBody })).status, 403);
		assert.equal(
			(await raw("/mcp", { headers: { ...auth, origin: "https://evil.example" }, body: initBody })).status,
			403,
		);
		process.env.MCP_ALLOWED_ORIGINS = "https://ok.example";
		assert.equal(
			(await raw("/mcp", { headers: { ...auth, origin: "https://ok.example" }, body: initBody })).status,
			200,
		);
	});

	it("only answers POST", async () => {
		const auth = { authorization: `Bearer ${tokens.readOnly}` };
		assert.equal((await raw("/mcp", { method: "GET", headers: auth })).status, 405);
		assert.equal((await raw("/mcp", { method: "DELETE", headers: auth })).status, 405);
	});

	it("limits requests per token", async () => {
		process.env.MCP_RATE_LIMIT = "3";
		const auth = { authorization: `Bearer ${tokens.rateLimited}` };
		const statuses = [];
		for (let i = 0; i < 4; i++) {
			statuses.push((await raw("/mcp", { headers: auth, body: initBody })).status);
		}
		assert.deepEqual(statuses, [200, 200, 200, 429]);
	});
});

describe("MCP tools", () => {
	it("offers no excluded tool to anyone", async () => {
		const client = await connect(tokens.adminWrite);
		const names = (await client.listTools()).tools.map((t) => t.name);
		await client.close();
		for (const name of names) {
			assert.doesNotMatch(
				name,
				/delete|remove|user|permission|setting|advanced|import|log|exec|command|download/,
			);
		}
		assert.ok(names.includes("create_proxy_host"));
		assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
	});

	it("gives a read-only token no write tool, and refuses writes from it", async () => {
		const client = await connect(tokens.readOnly);
		const names = (await client.listTools()).tools.map((t) => t.name);
		assert.ok(names.includes("list_proxy_hosts"));
		for (const tool of tools.filter((t) => t.write)) {
			assert.ok(!names.includes(tool.name), `${tool.name} offered to a read-only token`);
		}

		const before = await proxyHostModel.query().resultSize();
		const res = await call(client, "create_proxy_host", {
			domain_names: ["ro.example.test"],
			forward_scheme: "http",
			forward_host: "10.0.0.5",
			forward_port: 80,
		}).catch((err) => ({ isError: true, text: err.message }));
		await client.close();

		assert.ok(res.isError);
		assert.equal(await proxyHostModel.query().resultSize(), before);
	});

	it("offers no write tool when MCP_READ_ONLY=true, whatever the token", async () => {
		process.env.MCP_READ_ONLY = "true";
		const client = await connect(tokens.adminWrite);
		const names = (await client.listTools()).tools.map((t) => t.name);
		await client.close();
		assert.ok(names.length > 0);
		assert.ok(names.every((n) => tools.find((t) => t.name === n && !t.write)));
	});

	it("keeps a 'created items only' user to their own hosts", async () => {
		const own = await host(createdOnly.id, "mine.example.test");
		const other = await host(admin.id, "theirs.example.test");

		const client = await connect(tokens.createdOnly);
		const listed = await call(client, "list_proxy_hosts", {});
		assert.deepEqual(
			listed.data.items.map((h) => h.id),
			[own.id],
		);
		assert.ok((await call(client, "get_proxy_host", { id: other.id })).isError);
		assert.ok((await call(client, "disable_proxy_host", { id: other.id })).isError);
		assert.ok((await call(client, "update_proxy_host", { id: other.id, forward_port: 9999 })).isError);
		await client.close();

		const untouched = await proxyHostModel.query().findById(other.id);
		assert.equal(untouched.forward_port, 8080);
		assert.equal(untouched.enabled, true);
	});

	it("creates a proxy host inside the allowlist and audits it with the token name", async () => {
		const client = await connect(tokens.adminWrite);
		const res = await call(client, "create_proxy_host", {
			domain_names: ["mcp-created.example.test"],
			forward_scheme: "http",
			forward_host: "10.20.30.40",
			forward_port: 8080,
		});
		await client.close();
		assert.equal(res.isError, false, res.text);
		assert.deepEqual(res.data.domain_names, ["mcp-created.example.test"]);

		const entry = await knex("audit_log")
			.where({ object_type: "proxy-host", action: "created", object_id: res.data.id })
			.first();
		const meta = JSON.parse(entry.meta);
		assert.equal(meta.api_token.name, "t-read+mcp+proxy_hosts:write+redirection_hosts:write");
		assert.equal(meta.mcp_tool, "create_proxy_host");
	});

	it("refuses forward targets outside the allowlist, loopback and metadata addresses", async () => {
		const client = await connect(tokens.adminWrite);
		for (const target of ["127.0.0.1", "169.254.169.254", "192.168.1.172", "localhost", "[::1]"]) {
			const res = await call(client, "create_proxy_host", {
				domain_names: [`bad-${target.replace(/\W/g, "")}.example.test`],
				forward_scheme: "http",
				forward_host: target,
				forward_port: 81,
			});
			assert.ok(res.isError, `${target} accepted`);
		}

		process.env.MCP_FORWARD_ALLOWLIST = "";
		const empty = await call(client, "create_proxy_host", {
			domain_names: ["empty-allowlist.example.test"],
			forward_scheme: "http",
			forward_host: "10.0.0.7",
			forward_port: 80,
		});
		assert.match(empty.text, /MCP_FORWARD_ALLOWLIST is empty/);

		// Enabling a host whose target is not allowed is refused too
		const internal = await host(admin.id, "internal.example.test", "192.168.1.172");
		await proxyHostModel.query().patch({ enabled: false }).where("id", internal.id);
		process.env.MCP_FORWARD_ALLOWLIST = "10.0.0.0/8";
		assert.ok((await call(client, "enable_proxy_host", { id: internal.id })).isError);
		await client.close();
		assert.equal((await proxyHostModel.query().findById(internal.id)).enabled, false);
	});

	it("never returns key material, DNS credentials or password hashes", async () => {
		await certificateModel.query().insert({
			owner_user_id: admin.id,
			provider: "other",
			nice_name: "custom",
			domain_names: ["custom.example.test"],
			expires_on: "2030-01-01 00:00:00",
			meta: { certificate: "-----BEGIN CERTIFICATE-----x", certificate_key: FAKE_KEY },
		});
		await certificateModel.query().insert({
			owner_user_id: admin.id,
			provider: "letsencrypt",
			nice_name: "dns",
			domain_names: ["dns.example.test"],
			expires_on: "2030-01-01 00:00:00",
			meta: {
				dns_challenge: true,
				dns_provider: "cloudflare",
				dns_provider_credentials: "dns_cloudflare_api_token = SECRETVALUE",
			},
		});
		const list = await accessListModel.query().insertAndFetch({ owner_user_id: admin.id, name: "acl", meta: {} });
		await accessListAuthModel
			.query()
			.insert({ access_list_id: list.id, username: "u", password: FAKE_HASH, meta: {} });

		const client = await connect(tokens.readOnly);
		const outputs = [
			(await call(client, "list_certificates", {})).text,
			(await call(client, "list_access_lists", {})).text,
			(await call(client, "list_proxy_hosts", {})).text,
		];
		const certs = JSON.parse(outputs[0]).items;
		for (const c of certs) {
			outputs.push((await call(client, "get_certificate", { id: c.id })).text);
		}
		await client.close();

		const all = outputs.join("\n");
		for (const secret of [
			"PRIVATE KEY",
			"BEGIN CERTIFICATE",
			"SECRETVALUE",
			"dns_provider_credentials",
			FAKE_HASH,
			"$2y$",
		]) {
			assert.ok(!all.includes(secret), `response contains ${secret}`);
		}
		assert.ok(certs.some((c) => c.dns_provider === "cloudflare"));
	});
});

describe("MCP setting (Settings → MCP)", () => {
	const jwtFor = async (user) =>
		(await TokenModel().create({ iss: "api", scope: ["user"], attrs: { id: user.id } })).token;
	const put = async (user, body) => {
		const res = await fetch(`${baseUrl}/settings/mcp`, {
			method: "PUT",
			headers: { authorization: `Bearer ${await jwtFor(user)}`, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		return { status: res.status, data: await res.json() };
	};
	const get = async () =>
		(await fetch(`${baseUrl}/settings/mcp`, { headers: { authorization: `Bearer ${await jwtFor(admin)}` } })).json();

	before(async () => {
		await knex("setting").insert({
			id: "mcp",
			name: "MCP server",
			description: "test",
			value: "disabled",
			meta: JSON.stringify({ read_only: false, allowed_hosts: [], forward_allowlist: [] }),
		});
	});

	beforeEach(() => {
		delete process.env.MCP_ENABLED;
		delete process.env.MCP_FORWARD_ALLOWLIST;
	});

	after(() => setStoredMcpSettings(null));

	it("turns the server on and off without a restart", async () => {
		assert.equal((await raw("/mcp", { body: initBody })).status, 404);
		const on = await put(admin, { value: "enabled", meta: { forward_allowlist: ["10.0.0.0/8", "*.lan.example"] } });
		assert.equal(on.status, 200);
		assert.deepEqual(on.data.meta.forward_allowlist, ["10.0.0.0/8", "*.lan.example"]);
		assert.equal((await raw("/mcp", { body: initBody })).status, 401, "on: asks for a token");
		assert.equal(await assertForwardHostAllowed("10.2.3.4").then(() => true), true, "saved allowlist applies");

		const audit = await knex("audit_log").where({ object_type: "setting", action: "updated" }).first();
		assert.equal(JSON.parse(audit.meta).value, "enabled");

		assert.equal((await put(admin, { value: "disabled" })).status, 200);
		assert.equal((await raw("/mcp", { body: initBody })).status, 404);
	});

	it("lets environment variables win, and says so", async () => {
		await put(admin, { value: "enabled" });
		process.env.MCP_ENABLED = "false";
		assert.equal((await raw("/mcp", { body: initBody })).status, 404);
		const row = await get();
		assert.equal(row.value, "enabled");
		assert.deepEqual(row.meta.environment, { enabled: false });
		await put(admin, { value: "disabled" });
	});

	it("refuses invalid entries, values of another setting, and non-admins", async () => {
		assert.equal((await put(admin, { meta: { forward_allowlist: ["10.0.0.0/33"] } })).status, 400);
		assert.equal((await put(admin, { meta: { forward_allowlist: ["a b"] } })).status, 400);
		assert.equal((await put(admin, { meta: { allowed_hosts: ["evil.example:81"] } })).status, 400);
		assert.equal((await put(admin, { meta: { environment: { enabled: true } } })).status, 400);
		assert.equal((await put(admin, { value: "html" })).status, 400);
		assert.equal((await put(createdOnly, { value: "enabled" })).status, 403);
		assert.equal((await get()).value, "disabled");
	});
});

describe("forward policy", () => {
	const allow = (host, allowlist, resolved) =>
		assertForwardHostAllowed(host, { allowlist, resolve: async () => resolved }).then(
			() => true,
			() => false,
		);

	it("checks names by listing or by every resolved address", async () => {
		assert.equal(await allow("app.lan.example", ["app.lan.example"], ["10.1.1.1"]), true);
		assert.equal(await allow("x.lan.example", ["*.lan.example"], ["10.1.1.1"]), true);
		assert.equal(await allow("lan.example", ["*.lan.example"], ["10.1.1.1"]), false);
		assert.equal(await allow("svc", ["10.0.0.0/8"], ["10.1.1.1"]), true);
		assert.equal(await allow("svc", ["10.0.0.0/8"], ["10.1.1.1", "192.168.1.1"]), false);
		assert.equal(await allow("svc", ["10.0.0.0/8"], []), false);
	});

	it("never allows loopback, link-local or unspecified, even when listed", async () => {
		assert.equal(await allow("app.lan.example", ["app.lan.example"], ["127.0.0.1"]), false);
		assert.equal(await allow("127.0.0.1", ["127.0.0.0/8"], []), false);
		assert.equal(await allow("::ffff:127.0.0.1", ["::/0", "0.0.0.0/0"], []), false);
		assert.equal(await allow("169.254.169.254", ["0.0.0.0/0"], []), false);
		assert.equal(await allow("0.0.0.0", ["0.0.0.0/0"], []), false);
		assert.equal(await allow("10.0.0.1/some/path", ["10.0.0.0/8"], []), true);
	});
});
