/**
 * The simulation: what the import would do with each NPMplus object, and why.
 *
 * Nothing is written here. The same plan is recomputed and then executed by apply.js.
 */

import fs from "node:fs";
import path from "node:path";
import apiValidator from "../../lib/validator/api.js";
import { getValidationSchema } from "../../schema/index.js";
import { importPaths } from "./files.js";
import * as mapper from "./mapper.js";
import { certificateDomains, checkKeyPair } from "./source.js";

export const STRATEGIES = ["skip", "replace", "rename"];
export const RENAME_SUFFIX = " (NPMplus)";

const HOST_TYPES = {
	proxy_host: { table: "proxy_host", schema: "/nginx/proxy-hosts", map: mapper.mapProxyHost },
	redirection_host: { table: "redirection_host", schema: "/nginx/redirection-hosts", map: mapper.mapRedirectionHost },
	dead_host: { table: "dead_host", schema: "/nginx/dead-hosts", map: mapper.mapDeadHost },
};

const PERMISSION_LEVELS = ["hidden", "view", "manage"];
const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const DOMAIN = /^(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*$/;

const json = (v) => {
	if (typeof v !== "string") {
		return v;
	}
	try {
		return JSON.parse(v);
	} catch {
		return null;
	}
};

export const sourceKey = (row) => `${row.id}:${row.created_on}`;

const sortedKey = (list) =>
	[...(list || [])]
		.map((d) => String(d).toLowerCase())
		.sort()
		.join(",");

const validate = async (schemaPath, data) => {
	const schema = getValidationSchema(schemaPath, "post");
	const keys = Object.keys(schema?.properties || {});
	const payload = structuredClone(Object.fromEntries(Object.entries(data).filter(([k]) => keys.includes(k))));
	try {
		await apiValidator(schema, payload);
		return null;
	} catch (err) {
		return `rejected by validation: ${String(err.message).slice(0, 200)}`;
	}
};

/**
 * Current state of this instance, read only
 */
export const loadTarget = async (knex) => {
	const live = (table, cols) => knex(table).select(cols).where("is_deleted", 0);
	const [users, certificates, accessLists, streams, mapping] = await Promise.all([
		live("user", ["id", "email"]),
		live("certificate", ["id", "provider", "nice_name", "domain_names"]),
		live("access_list", ["id", "name"]),
		live("stream", ["id", "incoming_port", "tcp_forwarding", "udp_forwarding"]),
		knex("npmplus_import_item").select(["object_type", "source_key", "target_id"]),
	]);
	const hosts = {};
	for (const type of Object.keys(HOST_TYPES)) {
		hosts[type] = (await live(type, ["id", "domain_names"])).map((h) => ({
			id: h.id,
			domain_names: (json(h.domain_names) || []).map((d) => String(d).toLowerCase()),
		}));
	}
	return {
		users,
		certificates: certificates.map((c) => ({ ...c, domain_names: json(c.domain_names) || [] })),
		accessLists,
		streams,
		hosts,
		mapping,
	};
};

/**
 * @param {Object} params
 * @param {Object} params.source    from archive.js
 * @param {Object} params.tables    from source.js
 * @param {Object} params.target    from loadTarget
 * @param {string} params.strategy
 * @returns {Promise<Object>} plan
 */
export const buildPlan = async ({ source, tables, target, strategy = "skip" }) => {
	if (!STRATEGIES.includes(strategy)) {
		throw new Error(`Unknown strategy ${strategy}`);
	}
	const paths = importPaths();
	const items = [];
	const byKey = new Map();

	const liveIds = {
		user: new Set(target.users.map((u) => u.id)),
		certificate: new Set(target.certificates.map((c) => c.id)),
		access_list: new Set(target.accessLists.map((a) => a.id)),
		stream: new Set(target.streams.map((s) => s.id)),
		...Object.fromEntries(Object.entries(target.hosts).map(([t, rows]) => [t, new Set(rows.map((r) => r.id))])),
	};

	// Previously imported, and still there
	const mapped = (type, row) => {
		const m = target.mapping.find((x) => x.object_type === type && x.source_key === sourceKey(row));
		return m && liveIds[type]?.has(m.target_id) ? m.target_id : null;
	};

	const add = (item) => {
		const full = {
			degradations: [],
			notes: [],
			target_id: null,
			reason: null,
			disabled: null,
			...item,
		};
		if (full.action !== "skip" && liveIds[full.type]?.has(full.source_id) && full.target_id !== full.source_id) {
			full.notes.push(
				`id_conflict: #${full.source_id} is already used here by another object, a new id is given`,
			);
		}
		items.push(full);
		byKey.set(`${full.type}:${full.source_id}`, full);
		return full;
	};

	/**
	 * Common decision for an object that may already exist here
	 *
	 * @param {number|null} existing  id of the object it conflicts with
	 * @param {boolean} renamable
	 */
	const decide = (type, row, existing, what, renamable) => {
		const done = mapped(type, row);
		if (done) {
			return strategy === "replace"
				? { action: "replace", target_id: done, reason: "already imported, updated (replace)" }
				: { action: "skip", target_id: done, reason: "already imported" };
		}
		if (!existing) {
			return { action: "create" };
		}
		if (strategy === "replace") {
			return { action: "replace", target_id: existing, reason: `${what} already exists, replaced` };
		}
		if (strategy === "rename" && renamable) {
			return {
				action: "create",
				rename: true,
				reason: `${what} already exists, imported alongside with "${RENAME_SUFFIX.trim()}"`,
			};
		}
		return {
			action: "skip",
			target_id: existing,
			reason:
				strategy === "rename"
					? `${what} already exists and cannot be renamed`
					: `${what} already exists, the existing one is kept`,
		};
	};

	// Users
	for (const row of tables.user) {
		const label = String(row.email || "").toLowerCase();
		if (row.is_deleted) {
			add({ type: "user", source_id: row.id, label, action: "skip", reason: "deleted in NPMplus" });
			continue;
		}
		const existing = target.users.find((u) => String(u.email).toLowerCase() === label);
		if (existing) {
			add({
				type: "user",
				source_id: row.id,
				label,
				action: "skip",
				target_id: existing.id,
				reason: "this e-mail already exists here; that user is kept unchanged and owns the imported objects",
			});
			continue;
		}
		if (!/^[^\s@]+@[^\s@]+$/.test(label)) {
			add({ type: "user", source_id: row.id, label, action: "skip", reason: "invalid e-mail" });
			continue;
		}
		const auth = tables.auth.find((a) => a.user_id === row.id && a.type === "password" && !a.is_deleted);
		const perm = tables.user_permission.find((p) => p.user_id === row.id) || {};
		const roles = (Array.isArray(row.roles) ? row.roles : []).filter((r) => r === "admin");
		const level = (v) => (PERMISSION_LEVELS.includes(v) ? v : "manage");
		const item = add({
			type: "user",
			source_id: row.id,
			label,
			action: "create",
			disabled: row.is_disabled ? "disabled in NPMplus" : null,
			_: {
				row,
				data: {
					email: label,
					name: String(row.name || label).slice(0, 255),
					nickname: String(row.nickname || "").slice(0, 255),
					avatar: "",
					roles,
					is_disabled: !!row.is_disabled,
				},
				secret: auth && BCRYPT.test(auth.secret) ? auth.secret : null,
				authMeta: auth?.meta || {},
				permissions: {
					visibility: perm.visibility === "all" ? "all" : "user",
					proxy_hosts: level(perm.proxy_hosts),
					redirection_hosts: level(perm.redirection_hosts),
					dead_hosts: level(perm.dead_hosts),
					streams: level(perm.streams),
					access_lists: level(perm.access_lists),
					certificates: level(perm.certificates),
				},
			},
		});
		if (roles.length) {
			item.notes.push("administrator");
		}
		if (!item._.secret) {
			item.degradations.push({
				option: "password",
				value: null,
				effect: "no usable password: set one before logging in",
			});
		}
		if (item._.authMeta?.totp_enabled) {
			item.notes.push("two-factor authentication kept");
		}
	}

	// Access lists
	for (const row of tables.access_list) {
		const label = String(row.name || "");
		if (row.is_deleted) {
			add({ type: "access_list", source_id: row.id, label, action: "skip", reason: "deleted in NPMplus" });
			continue;
		}
		const res = mapper.mapAccessList(
			row,
			tables.access_list_auth.filter((i) => i.access_list_id === row.id),
			tables.access_list_client.filter((c) => c.access_list_id === row.id),
		);
		if (res.skip) {
			add({ type: "access_list", source_id: row.id, label, action: "skip", reason: res.skip });
			continue;
		}
		const invalid = await validate("/nginx/access-lists", {
			...res.data,
			items: res.data.items.map((i) => ({ username: i.username, password: "x" })),
		});
		if (invalid) {
			add({ type: "access_list", source_id: row.id, label, action: "skip", reason: invalid });
			continue;
		}
		const existing = target.accessLists.find((a) => a.name === label);
		const d = decide("access_list", row, existing?.id, "an access list with this name", true);
		if (d.rename) {
			res.data.name = `${label}${RENAME_SUFFIX}`.slice(0, 255);
		}
		add({
			type: "access_list",
			source_id: row.id,
			label,
			...d,
			notes: [
				`${res.data.items.length} user(s), ${res.data.clients.length} client rule(s); password hashes kept as is`,
			],
			_: { row, data: res.data },
		});
	}

	// Certificates
	for (const row of tables.certificate) {
		let names = (Array.isArray(row.domain_names) ? row.domain_names : []).map((d) => String(d).toLowerCase());
		const validNames = (list) => list.length > 0 && list.every((n) => DOMAIN.test(n));
		const meta = row.meta && typeof row.meta === "object" ? row.meta : {};
		const degradations = [];
		const customPem =
			row.provider === "other"
				? source.read(`tls/custom/npm-${row.id}/fullchain.pem`) || meta.certificate || null
				: null;
		// NPMplus can store a meaningless list for custom certificates; the certificate itself is authoritative
		if (customPem && !validNames(names) && validNames(certificateDomains(customPem))) {
			names = certificateDomains(customPem);
			degradations.push({
				option: "domain_names",
				value: null,
				effect: "invalid in NPMplus, taken from the certificate itself",
			});
		}
		const label = names.join(", ");
		const base = { type: "certificate", source_id: row.id, label };
		if (row.is_deleted) {
			add({ ...base, action: "skip", reason: "deleted in NPMplus" });
			continue;
		}
		if (!validNames(names)) {
			add({ ...base, action: "skip", reason: "invalid domain names" });
			continue;
		}
		const niceName = String(row.nice_name || label).slice(0, 255);
		const invalid = await validate("/nginx/certificates", {
			provider: row.provider,
			nice_name: niceName,
			domain_names: names,
		});
		if (invalid) {
			add({ ...base, action: "skip", reason: invalid });
			continue;
		}
		const files = {};
		let pem = null;
		let key = null;

		if (row.provider === "letsencrypt") {
			const lineage = `npm-${row.id}`;
			const archiveDir = `tls/certbot/archive/${lineage}`;
			const links = {};
			for (const n of ["cert", "chain", "fullchain", "privkey"]) {
				const t = source.links.get(`tls/certbot/live/${lineage}/${n}.pem`);
				links[n] = t ? path.posix.basename(t) : null;
			}
			if (Object.values(links).some((v) => !v)) {
				add({
					...base,
					action: "skip",
					reason: "the live/ links of this certificate are missing from the export",
				});
				continue;
			}
			pem = source.read(`tls/certbot/live/${lineage}/fullchain.pem`);
			key = source.read(`tls/certbot/live/${lineage}/privkey.pem`);
			files.archive = source.list(archiveDir).filter((f) => /^(cert|chain|fullchain|privkey)\d+\.pem$/.test(f));
			files.links = links;

			const renewalText = source.read(`tls/certbot/renewal/${lineage}.conf`);
			if (!renewalText) {
				degradations.push({
					option: "renewal",
					value: null,
					effect: "no renewal file in the export: automatic renewal will fail",
				});
			} else {
				const parsed = mapper.parseRenewalConf(renewalText);
				const built = mapper.buildRenewalConf(parsed, {
					newId: 0,
					domainNames: names,
					version: parsed.version,
				});
				files.renewal = parsed;
				if (built.problems.length) {
					degradations.push({
						option: "renewal",
						value: null,
						effect: `automatic renewal will fail: ${built.problems.join(", ")}`,
					});
				}
				if (built.hooks.length) {
					degradations.push({
						option: "renewal hooks",
						value: built.hooks.join(","),
						effect: "dropped: hooks are not imported",
					});
				}
				if (parsed.params.required_profile) {
					degradations.push({
						option: "required_profile",
						value: parsed.params.required_profile,
						effect: "dropped: the next renewal (soon, as it expires within 30 days) gets a standard 90-day certificate",
					});
				}
				if (built.accountId && built.hostDir) {
					const rel = `tls/certbot/accounts/${built.hostDir}/directory/${built.accountId}`;
					const here = path.join(paths.letsencrypt, "accounts", built.hostDir, "directory", built.accountId);
					const parts = ["meta.json", "regr.json", "private_key.json"];
					if (fs.existsSync(here)) {
						files.account = { reuse: true, hostDir: built.hostDir, id: built.accountId };
					} else if (parts.every((p) => source.resolve(`${rel}/${p}`))) {
						files.account = { reuse: false, hostDir: built.hostDir, id: built.accountId, rel, parts };
					} else {
						degradations.push({
							option: "ACME account",
							value: null,
							effect: "missing from the export: automatic renewal will fail",
						});
					}
				}
			}
			if (meta.dns_challenge) {
				if (!mapper.dnsPluginAvailable(meta.dns_provider)) {
					degradations.push({
						option: "dns_provider",
						value: meta.dns_provider,
						effect: "this DNS plugin is not available here: renewal will fail",
					});
				}
				if (!meta.dns_provider_credentials) {
					degradations.push({ option: "DNS credentials", value: null, effect: "missing: renewal will fail" });
				}
			}
		} else if (row.provider === "other") {
			pem = source.read(`tls/custom/npm-${row.id}/fullchain.pem`) || meta.certificate || null;
			key = source.read(`tls/custom/npm-${row.id}/privkey.pem`) || meta.certificate_key || null;
			if (pem && meta.intermediate_certificate && !source.resolve(`tls/custom/npm-${row.id}/fullchain.pem`)) {
				pem = `${pem}\n${meta.intermediate_certificate}`;
			}
		} else {
			add({ ...base, action: "skip", reason: `provider "${row.provider}" is not supported` });
			continue;
		}
		if (!pem || !key) {
			add({ ...base, action: "skip", reason: "the certificate or its key is missing from the export" });
			continue;
		}
		const pair = checkKeyPair(pem, key);
		if (!pair.ok) {
			add({ ...base, action: "skip", reason: pair.reason });
			continue;
		}
		if (pair.expires < new Date()) {
			degradations.push({ option: "expires_on", value: pair.expires.toISOString(), effect: "already expired" });
		}

		const existing = target.certificates.find((c) => sortedKey(c.domain_names) === sortedKey(names));
		const d = decide("certificate", row, existing?.id, "a certificate for the same domains", true);
		add({
			...base,
			...d,
			degradations,
			notes: [row.provider === "letsencrypt" ? "Let's Encrypt, automatic renewal kept" : "custom certificate"],
			_: {
				row,
				files,
				pem,
				key,
				expires: pair.expires,
				data: {
					provider: row.provider,
					nice_name: d.rename ? `${niceName}${RENAME_SUFFIX}`.slice(0, 255) : niceName,
					domain_names: names,
					meta:
						row.provider === "letsencrypt"
							? Object.fromEntries(
									Object.entries({
										letsencrypt_agree: true,
										dns_challenge: !!meta.dns_challenge,
										dns_provider: meta.dns_challenge ? meta.dns_provider : undefined,
										dns_provider_credentials: meta.dns_challenge
											? meta.dns_provider_credentials
											: undefined,
										propagation_seconds: meta.dns_challenge ? meta.propagation_seconds : undefined,
										key_type: files.renewal?.params?.key_type === "rsa" ? "rsa" : "ecdsa",
									}).filter(([, v]) => typeof v !== "undefined"),
								)
							: { certificate: pem, certificate_key: key },
				},
			},
		});
	}

	// Dependencies: what an imported host will point at
	const refUsable = (item) => item && (item.action !== "skip" || item.target_id);
	const refProblem = (type, id) => {
		if (!id) {
			return null;
		}
		const item = byKey.get(`${type}:${id}`);
		if (!item) {
			return `its ${type.replace("_", " ")} #${id} is not in the export`;
		}
		return refUsable(item) ? null : `its ${type.replace("_", " ")} could not be imported (${item.reason})`;
	};

	// Domains already used here, then by objects earlier in this plan
	const domainOwner = new Map();
	for (const [type, rows] of Object.entries(target.hosts)) {
		for (const h of rows) {
			for (const dn of h.domain_names) {
				domainOwner.set(dn, { type, id: h.id });
			}
		}
	}
	const claimed = new Set();

	for (const [type, def] of Object.entries(HOST_TYPES)) {
		for (const row of tables[type]) {
			const res = def.map(
				row,
				tables.npmplus_proxy_host_access_list
					.filter((j) => j.proxy_host_id === row.id)
					.map((j) => j.access_list_id),
			);
			const label = (res.data?.domain_names || (Array.isArray(row.domain_names) ? row.domain_names : [])).join(
				", ",
			);
			const base = { type, source_id: row.id, label };
			if (row.is_deleted) {
				add({ ...base, action: "skip", reason: "deleted in NPMplus" });
				continue;
			}
			if (res.skip) {
				add({ ...base, action: "skip", reason: res.skip, degradations: res.degradations });
				continue;
			}
			let disabled = res.disable;
			const certProblem = refProblem("certificate", res.refs.certificate_id);
			const listIds = [res.refs.access_list_id || 0, ...(res.refs.location_access_lists || [])].filter(Boolean);
			const listProblem = listIds.map((id) => refProblem("access_list", id)).find(Boolean);
			if (listProblem) {
				// Serving it without its access list would open it to everyone
				disabled = `${listProblem}: imported disabled so it is not left unprotected`;
			}
			if (certProblem) {
				res.degradations.push({
					option: "certificate_id",
					value: res.refs.certificate_id,
					effect: `${certProblem}: imported without a certificate`,
				});
				if (res.data.ssl_forced) {
					disabled = disabled || "its certificate could not be imported and HTTPS was forced";
				}
			}

			const invalid = await validate(def.schema, {
				...res.data,
				certificate_id: 0,
				access_list_id: 0,
				locations: (res.data.locations || []).map((l) => ({ ...l, access_list_id: 0 })),
			});
			if (invalid) {
				add({ ...base, action: "skip", reason: invalid, degradations: res.degradations });
				continue;
			}

			const dup = res.data.domain_names.find((dn) => claimed.has(dn));
			if (dup) {
				add({
					...base,
					action: "skip",
					reason: `${dup} is used by another host of the export`,
					degradations: res.degradations,
				});
				continue;
			}
			const done = mapped(type, row);
			const conflicts = res.data.domain_names
				.map((dn) => domainOwner.get(dn))
				.filter((o) => o && !(o.type === type && o.id === done));
			let d;
			if (!conflicts.length) {
				d = decide(type, row, null, "", false);
			} else {
				const single = conflicts.every((o) => o.type === type && o.id === conflicts[0].id);
				const what = `a host using ${res.data.domain_names.find((dn) => domainOwner.get(dn))}`;
				d = decide(type, row, conflicts[0].id, what, false);
				if (d.action === "replace" && (!single || done)) {
					d = {
						action: "skip",
						target_id: null,
						reason: `${what} already exists and is not a single ${type.replace("_", " ")}: not replaced`,
					};
				}
			}
			if (d.action !== "skip") {
				for (const dn of res.data.domain_names) {
					claimed.add(dn);
				}
			}
			add({
				...base,
				...d,
				disabled: d.action === "skip" ? null : disabled,
				degradations: res.degradations,
				_: { row, data: res.data, refs: res.refs },
			});
		}
	}

	// Streams
	const portsTaken = (port, tcp, udp) =>
		target.streams.find(
			(s) => s.incoming_port === port && ((tcp && s.tcp_forwarding) || (udp && s.udp_forwarding)),
		);
	const streamPorts = new Set();
	for (const row of tables.stream) {
		const label = `port ${row.incoming_port}`;
		const base = { type: "stream", source_id: row.id, label };
		if (row.is_deleted) {
			add({ ...base, action: "skip", reason: "deleted in NPMplus" });
			continue;
		}
		const res = mapper.mapStream(row);
		if (res.skip) {
			add({ ...base, action: "skip", reason: res.skip });
			continue;
		}
		const invalid = await validate("/nginx/streams", { ...res.data, certificate_id: 0 });
		if (invalid) {
			add({ ...base, action: "skip", reason: invalid });
			continue;
		}
		let disabled = res.disable;
		const certProblem = refProblem("certificate", res.refs.certificate_id);
		if (certProblem) {
			disabled = disabled || `${certProblem}: imported disabled`;
		}
		if (streamPorts.has(res.data.incoming_port)) {
			add({ ...base, action: "skip", reason: "another stream of the export uses this port" });
			continue;
		}
		const done = mapped("stream", row);
		const existing = portsTaken(res.data.incoming_port, res.data.tcp_forwarding, res.data.udp_forwarding);
		const d = decide(
			"stream",
			row,
			existing && existing.id !== done ? existing.id : null,
			"a stream on this port",
			false,
		);
		if (d.action !== "skip") {
			streamPorts.add(res.data.incoming_port);
		}
		add({
			...base,
			...d,
			disabled: d.action === "skip" ? null : disabled,
			degradations: res.degradations,
			_: { row, data: res.data, refs: res.refs },
		});
	}

	return { strategy, items };
};
