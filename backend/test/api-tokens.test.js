/**
 * API tokens: a token is refused once revoked or expired, never acts with more rights than its
 * user, and its secret is in neither the database nor the logs.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { captureOutput, setupTestDb, teardownTestDb } from "../testing/db.js";

const { default: Access } = await import("../lib/access.js");
const { default: errs } = await import("../lib/error.js");
const tokenLib = await import("../lib/api-token.js");
const { isAllowedForApiToken } = await import("../lib/express/api-token-guard.js");
const { default: internalApiToken } = await import("../internal/api-token.js");
const { default: internalAuditLog } = await import("../internal/audit-log.js");
const { default: internalProxyHost } = await import("../internal/proxy-host.js");
const { default: internalToken } = await import("../internal/token.js");
const { default: TokenModel } = await import("../models/token.js");
const { default: userModel } = await import("../models/user.js");
const { default: userPermissionModel } = await import("../models/user_permission.js");
const { default: authModel } = await import("../models/auth.js");
const { default: proxyHostModel } = await import("../models/proxy_host.js");

let knex;
let admin;
let restricted;

const sessionFor = async (user) => {
	const signed = await TokenModel().create({ iss: "api", scope: ["user"], attrs: { id: user.id } });
	const access = new Access(signed.token);
	await access.load();
	return access;
};

const apiAccess = async (token) => {
	const access = new Access(token);
	await access.load();
	return access;
};

const createUser = async (email, roles, perms) => {
	const user = await userModel.query().insertAndFetch({
		email,
		name: email,
		nickname: email,
		avatar: "",
		roles,
		is_disabled: false,
	});
	await userPermissionModel.query().insert({ user_id: user.id, ...perms });
	return user;
};

const createHost = (ownerId, domain) =>
	proxyHostModel.query().insertAndFetch({
		owner_user_id: ownerId,
		domain_names: [domain],
		forward_scheme: "http",
		forward_host: "10.0.0.10",
		forward_port: 8080,
		access_list_id: 0,
		certificate_id: 0,
		advanced_config: "",
		meta: {},
		locations: [],
	});

before(async () => {
	knex = await setupTestDb();
	admin = await createUser("admin@example.test", ["admin"], {
		visibility: "all",
		proxy_hosts: "manage",
		redirection_hosts: "manage",
		dead_hosts: "manage",
		streams: "manage",
		access_lists: "manage",
		certificates: "manage",
	});
	restricted = await createUser("restricted@example.test", [], {
		visibility: "user",
		proxy_hosts: "view",
		redirection_hosts: "hidden",
		dead_hosts: "hidden",
		streams: "hidden",
		access_lists: "hidden",
		certificates: "hidden",
	});
});

after(async () => {
	await teardownTestDb();
});

describe("token format and scopes", () => {
	it("parses only well formed tokens", () => {
		const { token, prefix, secret } = tokenLib.generateApiToken();
		assert.deepEqual(tokenLib.parseApiToken(token), { prefix, secret });
		assert.equal(tokenLib.parseApiToken(`${token}x`), null);
		assert.equal(tokenLib.parseApiToken("npmat_zz_abc"), null);
		assert.equal(tokenLib.parseApiToken("eyJhbGciOi.jwt.token"), null);
	});

	it("compares secrets against the stored hash", () => {
		const { secret } = tokenLib.generateApiToken();
		const hash = tokenLib.hashSecret(secret);
		assert.ok(tokenLib.secretMatches(secret, hash));
		const flipped = `${secret.slice(0, -1)}${secret.endsWith("A") ? "B" : "A"}`;
		assert.ok(!tokenLib.secretMatches(flipped, hash));
		assert.ok(!tokenLib.secretMatches(secret, ""));
		assert.ok(!tokenLib.secretMatches(secret, null));
	});

	it("rejects unknown or empty scopes", () => {
		assert.equal(tokenLib.normaliseScopes([]), null);
		assert.equal(tokenLib.normaliseScopes(["admin"]), null);
		assert.equal(tokenLib.normaliseScopes(["users:write"]), null);
		assert.deepEqual(tokenLib.normaliseScopes(["read", "read", "mcp"]), ["read", "mcp"]);
	});

	it("never gives more than the user has, for every user level and scope", () => {
		const levels = ["hidden", "view", "manage"];
		const rank = (l) => levels.indexOf(l);
		const scopeSets = [
			["read"],
			["mcp"],
			["read", "mcp"],
			...tokenLib.SECTIONS.flatMap((s) => [[`${s}:read`], [`${s}:write`]]),
			tokenLib.SCOPES,
		];
		for (const userLevel of levels) {
			for (const scopes of scopeSets) {
				const perms = Object.fromEntries(tokenLib.SECTIONS.map((s) => [s, userLevel]));
				const eff = tokenLib.effectivePermissions({ visibility: "user", ...perms }, false, scopes);
				for (const s of tokenLib.SECTIONS) {
					assert.ok(rank(eff[s]) <= rank(userLevel), `${s}: ${eff[s]} > ${userLevel}`);
					assert.ok(rank(eff[s]) <= rank(tokenLib.scopeLevel(scopes, s)));
				}
				assert.equal(eff.visibility, "user");
			}
		}
	});

	it("caps an admin by the token's scopes", () => {
		const eff = tokenLib.effectivePermissions({}, true, ["proxy_hosts:read"]);
		assert.equal(eff.proxy_hosts, "view");
		assert.equal(eff.certificates, "hidden");
		assert.equal(eff.visibility, "all");
	});
});

describe("route allowlist", () => {
	it("keeps API tokens away from session, user and admin endpoints", () => {
		const refused = [
			["GET", "/tokens"],
			["POST", "/tokens"],
			["GET", "/api-tokens"],
			["POST", "/api-tokens"],
			["PUT", "/users/1"],
			["PUT", "/users/me/auth"],
			["POST", "/users/me/2fa"],
			["GET", "/users"],
			["GET", "/settings"],
			["GET", "/audit-log"],
			["GET", "/logs"],
			["GET", "/nginx/certificates/3/download"],
			["POST", "/nginx/certificates/test-http"],
			["GET", "//nginx/proxy-hosts"],
		];
		for (const [method, path] of refused) {
			assert.equal(isAllowedForApiToken(method, path), false, `${method} ${path}`);
		}
	});

	it("lets them reach the host endpoints", () => {
		for (const [method, path] of [
			["GET", "/nginx/proxy-hosts"],
			["POST", "/nginx/proxy-hosts"],
			["PUT", "/nginx/redirection-hosts/2"],
			["GET", "/nginx/certificates"],
			["GET", "/users/me"],
			["POST", "/mcp"],
		]) {
			assert.equal(isAllowedForApiToken(method, path), true, `${method} ${path}`);
		}
	});
});

describe("API tokens against the database", () => {
	it("stores no secret, and logs none while creating and using a token", async () => {
		const session = await sessionFor(admin);
		const { result: created, output } = await captureOutput(async () => {
			const row = await internalApiToken.create(session, { name: "ci", scopes: ["read"] });
			await apiAccess(row.token);
			// A failed attempt with the same prefix and a wrong secret must not log the secret either
			await apiAccess(`${row.token.slice(0, -1)}${row.token.endsWith("A") ? "B" : "A"}`).catch(() => {});
			return row;
		});

		const secret = tokenLib.parseApiToken(created.token).secret;
		assert.ok(!output.includes(secret), "secret written to the logs");

		const dump = JSON.stringify([
			await knex("api_token").select(),
			await knex("audit_log").select(),
			await knex("user").select(),
		]);
		assert.ok(!dump.includes(secret), "secret stored in the database");
		assert.ok(!dump.includes(created.token), "token stored in the database");
		assert.ok(dump.includes(tokenLib.hashSecret(secret)));

		const listed = await internalApiToken.getAll(session);
		assert.ok(listed.every((t) => typeof t.token === "undefined" && typeof t.secret_hash === "undefined"));
	});

	it("refuses a revoked token", async () => {
		const session = await sessionFor(admin);
		const row = await internalApiToken.create(session, { name: "to revoke", scopes: ["read"] });
		await apiAccess(row.token);
		await internalApiToken.revoke(session, row.id);
		await assert.rejects(apiAccess(row.token), (e) => e instanceof errs.TokenRevokedError);
	});

	it("refuses an expired token", async () => {
		const session = await sessionFor(admin);
		const row = await internalApiToken.create(session, { name: "to expire", scopes: ["read"], expires_in_days: 7 });
		await knex("api_token")
			.where("id", row.id)
			.update({ expires_at: Math.floor(Date.now() / 1000) - 1 });
		await assert.rejects(apiAccess(row.token), /expired/);
	});

	it("refuses a token with a wrong secret or an unknown prefix", async () => {
		const session = await sessionFor(admin);
		const row = await internalApiToken.create(session, { name: "wrong secret", scopes: ["read"] });
		const forged = `${row.prefix}_${"A".repeat(43)}`;
		await assert.rejects(apiAccess(forged), /Invalid API token/);
		await assert.rejects(apiAccess(`npmat_000000000000_${"A".repeat(43)}`), /Invalid API token/);
	});

	it("refuses tokens issued before the password was changed", async () => {
		const session = await sessionFor(restricted);
		const row = await internalApiToken.create(session, { name: "old", scopes: ["read"] });
		await authModel.query().insert({
			user_id: restricted.id,
			type: "password",
			secret: "changeme-not-a-real-password",
			meta: { password_changed_at: Math.floor(Date.now() / 1000) + 5 },
		});
		await assert.rejects(apiAccess(row.token), (e) => e instanceof errs.TokenRevokedError);
		await knex("auth").where("user_id", restricted.id).delete();
	});

	it("refuses tokens of a disabled user", async () => {
		const user = await createUser("disabled@example.test", [], {
			visibility: "all",
			proxy_hosts: "manage",
			redirection_hosts: "hidden",
			dead_hosts: "hidden",
			streams: "hidden",
			access_lists: "hidden",
			certificates: "hidden",
		});
		const row = await internalApiToken.create(await sessionFor(user), { name: "x", scopes: ["read"] });
		await userModel.query().patch({ is_disabled: true }).where("id", user.id);
		await assert.rejects(apiAccess(row.token), /User cannot be loaded/);
	});

	it("never acts as admin, even for an admin with every scope", async () => {
		const row = await internalApiToken.create(await sessionFor(admin), { name: "all", scopes: tokenLib.SCOPES });
		const access = await apiAccess(row.token);
		assert.equal(access.isAdmin(), false);
		await assert.rejects(access.can("users:list"), (e) => e instanceof errs.PermissionError);
		await assert.rejects(access.can("settings:list"), (e) => e instanceof errs.PermissionError);
		await assert.rejects(access.can("auditlog:list"), (e) => e instanceof errs.PermissionError);
		assert.ok(await access.can("proxy_hosts:create", {}));
	});

	it("blocks writing with a read-only token", async () => {
		const row = await internalApiToken.create(await sessionFor(admin), { name: "ro", scopes: ["read"] });
		const access = await apiAccess(row.token);
		assert.ok(await access.can("proxy_hosts:list"));
		await assert.rejects(access.can("proxy_hosts:create", {}), (e) => e instanceof errs.PermissionError);
		await assert.rejects(access.can("certificates:create", {}), (e) => e instanceof errs.PermissionError);
	});

	it("gives a restricted user's token no more than the user, whatever its scopes", async () => {
		const own = await createHost(restricted.id, "own.example.test");
		const other = await createHost(admin.id, "other.example.test");

		const row = await internalApiToken.create(await sessionFor(restricted), {
			name: "greedy",
			scopes: tokenLib.SCOPES,
		});
		const access = await apiAccess(row.token);

		// proxy_hosts is "view" for this user: no write even with proxy_hosts:write
		await assert.rejects(access.can("proxy_hosts:create", {}), (e) => e instanceof errs.PermissionError);
		await assert.rejects(access.can("proxy_hosts:update", own.id), (e) => e instanceof errs.PermissionError);
		// certificates is hidden for this user
		await assert.rejects(access.can("certificates:list"), (e) => e instanceof errs.PermissionError);

		// visibility "user": only their own hosts
		const listed = await internalProxyHost.getAll(access);
		assert.deepEqual(
			listed.map((h) => h.id),
			[own.id],
		);
		// The permission check doesn't look at the id: the owner filter in get() does, as for sessions
		await assert.rejects(
			internalProxyHost.get(access, { id: other.id }),
			(e) => e instanceof errs.ItemNotFoundError,
		);
		assert.equal((await internalProxyHost.get(access, { id: own.id })).id, own.id);
	});

	it("cannot manage tokens or be exchanged for a session token", async () => {
		const row = await internalApiToken.create(await sessionFor(admin), { name: "nested", scopes: tokenLib.SCOPES });
		const access = await apiAccess(row.token);
		await assert.rejects(
			internalApiToken.create(access, { name: "child", scopes: ["read"] }),
			(e) => e instanceof errs.PermissionError,
		);
		await assert.rejects(internalApiToken.getAll(access), (e) => e instanceof errs.PermissionError);
		await assert.rejects(internalToken.getFreshToken(access, {}), (e) => e instanceof errs.PermissionError);
	});

	it("only lets the owner or an admin revoke a token", async () => {
		const row = await internalApiToken.create(await sessionFor(admin), { name: "admin's", scopes: ["read"] });
		await assert.rejects(
			internalApiToken.revoke(await sessionFor(restricted), row.id),
			(e) => e instanceof errs.ItemNotFoundError,
		);
	});

	it("records creation, revocation and the token behind each change in the audit log", async () => {
		const session = await sessionFor(admin);
		const row = await internalApiToken.create(session, { name: "audited", scopes: ["proxy_hosts:write"] });
		const access = await apiAccess(row.token);
		await internalAuditLog.add(access, { action: "updated", object_type: "proxy-host", object_id: 1, meta: {} });
		await internalApiToken.revoke(session, row.id);

		const entries = await knex("audit_log").where("object_type", "api-token").andWhere("object_id", row.id);
		assert.deepEqual(entries.map((e) => e.action).sort(), ["created", "revoked"]);

		const change = await knex("audit_log")
			.where("object_type", "proxy-host")
			.andWhere("action", "updated")
			.orderBy("id", "desc")
			.first();
		const meta = JSON.parse(change.meta);
		assert.equal(meta.api_token.name, "audited");
		assert.equal(meta.api_token.id, row.id);
	});

	it("validates the payload and limits the number of active tokens", async () => {
		const session = await sessionFor(restricted);
		await assert.rejects(internalApiToken.create(session, { name: "", scopes: ["read"] }), /name/);
		await assert.rejects(internalApiToken.create(session, { name: "x", scopes: ["root"] }), /scopes/);
		await assert.rejects(
			internalApiToken.create(session, { name: "x", scopes: ["read"], expires_in_days: 10000 }),
			/expires_in_days/,
		);
		const existing = (await internalApiToken.getAll(session)).filter((t) => t.state === "active").length;
		for (let i = existing; i < tokenLib.MAX_ACTIVE_TOKENS; i++) {
			await internalApiToken.create(session, { name: `n${i}`, scopes: ["read"] });
		}
		await assert.rejects(internalApiToken.create(session, { name: "one too many", scopes: ["read"] }), /at most/);
	});
});
