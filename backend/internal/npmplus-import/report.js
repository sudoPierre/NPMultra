/**
 * The simulation (or import) report. It is shown in the UI and the terminal, so it carries labels,
 * actions and reasons only, and is checked for anything that looks like a secret before it leaves.
 */

const SECRET_PATTERNS = [
	/-----BEGIN/,
	/\$2[aby]\$/,
	/\$apr1\$/,
	/\$[56]\$/,
	/dns_provider_credentials/,
	/totp_secret/,
	/backup_codes/,
	/private_key/,
	/certificate_key/,
	/npmat_[0-9a-f]{12}_/,
];

export const assertNoSecrets = (text) => {
	const hit = SECRET_PATTERNS.find((re) => re.test(text));
	if (hit) {
		// Never print the match itself
		throw new Error("The import report would contain secret material and was withheld");
	}
	return text;
};

const TYPES = ["user", "access_list", "certificate", "proxy_host", "redirection_host", "dead_host", "stream"];

/**
 * @param   {Object} plan
 * @param   {Object} [extra]  e.g. { applied: true, backup: "/data/backups/..." }
 * @returns {Object}
 */
export const buildReport = (plan, extra = {}) => {
	const items = plan.items.map((i) => ({
		type: i.type,
		source_id: i.source_id,
		label: i.label,
		action: i.action === "create" && i.rename ? "rename" : i.action,
		target_id: i.target_id ?? null,
		reason: i.reason,
		disabled: i.disabled,
		degradations: i.degradations,
		notes: i.notes,
	}));
	const counters = {};
	for (const type of TYPES) {
		const own = items.filter((i) => i.type === type);
		counters[type] = {
			total: own.length,
			create: own.filter((i) => i.action === "create").length,
			rename: own.filter((i) => i.action === "rename").length,
			replace: own.filter((i) => i.action === "replace").length,
			skip: own.filter((i) => i.action === "skip").length,
			disabled: own.filter((i) => i.action !== "skip" && i.disabled).length,
			degraded: own.filter((i) => i.action !== "skip" && i.degradations.length).length,
		};
	}
	const report = { strategy: plan.strategy, applied: false, ...extra, counters, items };
	assertNoSecrets(JSON.stringify(report));
	return report;
};

const LABELS = {
	user: "Users",
	access_list: "Access lists",
	certificate: "Certificates",
	proxy_host: "Proxy hosts",
	redirection_host: "Redirection hosts",
	dead_host: "404 hosts",
	stream: "Streams",
};

const cell = (v) =>
	String(v ?? "")
		.replace(/\|/g, "\\|")
		.replace(/\n/g, " ");

/**
 * @param   {Object} report
 * @returns {string} Markdown
 */
export const reportToMarkdown = (report) => {
	const out = [
		`# NPMplus import ${report.applied ? "result" : "simulation"}`,
		"",
		`Strategy: \`${report.strategy}\`${report.backup ? ` · backup: \`${report.backup}\`` : ""}`,
		"",
		"| Type | Total | Create | Rename | Replace | Skip | Disabled | Degraded |",
		"|---|---|---|---|---|---|---|---|",
	];
	for (const [type, c] of Object.entries(report.counters)) {
		out.push(
			`| ${LABELS[type]} | ${c.total} | ${c.create} | ${c.rename} | ${c.replace} | ${c.skip} | ${c.disabled} | ${c.degraded} |`,
		);
	}
	for (const type of Object.keys(report.counters)) {
		const own = report.items.filter((i) => i.type === type);
		if (!own.length) {
			continue;
		}
		out.push("", `## ${LABELS[type]}`, "", "| # | Name | Action | Reason | Changes |", "|---|---|---|---|---|");
		for (const i of own) {
			const changes = [
				i.disabled ? `**imported disabled**: ${i.disabled}` : "",
				...i.degradations.map((d) => `${d.option}${d.value !== null ? ` (${d.value})` : ""}: ${d.effect}`),
				...i.notes,
			].filter(Boolean);
			out.push(
				`| ${i.source_id} | ${cell(i.label)} | ${i.action}${i.target_id ? ` → #${i.target_id}` : ""} | ${cell(i.reason)} | ${cell(changes.join("; "))} |`,
			);
		}
	}
	return assertNoSecrets(`${out.join("\n")}\n`);
};
