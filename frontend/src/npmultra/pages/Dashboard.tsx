import { IconDotsVertical, IconPencil, IconPlus, IconPower, IconSearch, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import cn from "classnames";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { type AuditLog, deleteProxyHost, type ProxyHost, toggleProxyHost } from "src/api/backend";
import { getEventValue } from "src/components";
import { useLocaleState } from "src/context";
import { useApiTokens, useAuditLogs, useHostReport, useProxyHosts, useSetting, useUser } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal, showProxyHostModal } from "src/modals";
import {
	DEAD_HOSTS,
	hasPermission,
	isAdmin,
	MANAGE,
	PROXY_HOSTS,
	REDIRECTION_HOSTS,
	STREAMS,
	VIEW,
} from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import ban from "../assets/ban.svg";
import globe from "../assets/globe.svg";
import lock from "../assets/lock.svg";
import mcp from "../assets/mcp.svg";
import shield from "../assets/shield.svg";
import shuffle from "../assets/shuffle.svg";
import signal from "../assets/signal.svg";
import zap from "../assets/zap.svg";
import { daysUntil, EXPIRY_WARNING_DAYS, effectiveMcp, mcpUrl, timeAgo } from "../helpers";
import { MCP_TOOLS } from "../mcpTools";
import { CopyButton, MaskIcon } from "../ui";
import styles from "./Dashboard.module.css";

const DASHBOARD_HOSTS = 8;
const DASHBOARD_EVENTS = 5;

function SslCell({ host }: { host: ProxyHost }) {
	const cert = host.certificate;
	if (!cert) {
		return (
			<span className="text-secondary">
				<T id="http-only" />
			</span>
		);
	}
	const days = cert.expiresOn ? daysUntil(cert.expiresOn) : null;
	if (days !== null && days <= EXPIRY_WARNING_DAYS) {
		return (
			<span className={days < 0 ? "text-danger" : "text-warning"}>
				<MaskIcon src={shield} color="currentColor" size={14} />{" "}
				<T id="npmultra.expires-in" data={{ days: Math.max(days, 0) }} />
			</span>
		);
	}
	return (
		<span className={cert.provider === "letsencrypt" ? "text-success" : "text-secondary"}>
			<MaskIcon src={lock} color="currentColor" size={14} />{" "}
			<T id={cert.provider === "letsencrypt" ? "lets-encrypt" : "certificates.custom"} />
		</span>
	);
}

function eventTone(event: AuditLog) {
	if (event.action === "deleted" || event.action === "revoked") return "#ef4444";
	if (event.action === "created") return "#22c55e";
	return "#f97316";
}

function McpCard() {
	const navigate = useNavigate();
	const { locale } = useLocaleState();
	const { data: setting } = useSetting("mcp");
	const { data: tokens } = useApiTokens(true);
	const mcpState = effectiveMcp(setting);
	const clients = (tokens || [])
		.filter((t) => t.state === "active" && t.scopes.includes("mcp"))
		.sort((a, b) => (b.lastUsedOn || "").localeCompare(a.lastUsedOn || ""));
	const lastCall = clients.find((c) => c.lastUsedOn)?.lastUsedOn;
	const tools = MCP_TOOLS.filter((t) => !mcpState.readOnly || !t.write).length;

	return (
		<section>
			<div className={styles.sectionTitle}>
				<T id="npmultra.mcp-server" />
				<span className="npmu-badge npmu-badge-orange">
					<T id="npmultra.new" />
				</span>
			</div>
			<div className={cn("card", styles.mcpCard)}>
				<div className="d-flex align-items-center gap-2">
					<span className={cn("npmu-dot", mcpState.enabled ? "npmu-dot-live" : "npmu-dot-off")} />
					<span className="fw-semibold">
						<T id={mcpState.enabled ? "npmultra.mcp.running" : "npmultra.mcp.stopped"} />
					</span>
					<span className={cn("ms-auto", styles.small)}>Streamable HTTP</span>
				</div>
				<div className={styles.urlBox}>
					<code>{mcpUrl()}</code>
					<CopyButton value={mcpUrl()} />
				</div>
				<div className={styles.miniStats}>
					<div className={styles.miniStat}>
						<div className={styles.miniValue}>{tools}</div>
						<div className={styles.miniLabel}>
							<T id="npmultra.mcp.tools" />
						</div>
					</div>
					<div className={styles.miniStat}>
						<div className={styles.miniValue}>{clients.length}</div>
						<div className={styles.miniLabel}>
							<T id="npmultra.mcp.clients" />
						</div>
					</div>
					<div className={styles.miniStat}>
						<div className={styles.miniValue}>{lastCall ? timeAgo(lastCall, locale) : "—"}</div>
						<div className={styles.miniLabel}>
							<T id="npmultra.mcp.last-call" />
						</div>
					</div>
				</div>
				{clients.length ? (
					<>
						<div className="npmu-section-label mb-1">
							<T id="npmultra.mcp.connected-clients" />
						</div>
						{clients.slice(0, 3).map((c) => (
							<div key={c.id} className={styles.client}>
								<span className="npmu-tile-icon" style={{ width: 30, height: 30 }}>
									<img src={mcp} width={16} height={16} alt="" />
								</span>
								<div className={styles.clientText}>
									<div className="fw-semibold text-truncate">{c.name}</div>
									<div className={styles.small}>
										<T id="npmultra.mcp.token-of" data={{ name: c.user?.name || c.prefix }} />
									</div>
								</div>
								<span className={styles.small}>
									{c.lastUsedOn ? timeAgo(c.lastUsedOn, locale) : <T id="api-token.never" />}
								</span>
							</div>
						))}
					</>
				) : null}
				<div className="d-flex gap-2 mt-3">
					<button type="button" className="btn flex-fill" onClick={() => navigate("/mcp")}>
						<T id="npmultra.mcp.manage-tokens" />
					</button>
					<button type="button" className="btn flex-fill" onClick={() => navigate("/mcp#tools")}>
						<T id="npmultra.mcp.view-tools" />
					</button>
				</div>
			</div>
		</section>
	);
}

function AuditCard() {
	const navigate = useNavigate();
	const { locale } = useLocaleState();
	const { data } = useAuditLogs(["user"]);
	const events = (data || []).slice(0, DASHBOARD_EVENTS);

	return (
		<section>
			<div className={styles.sectionTitle}>
				<a
					href="/audit-log"
					className="text-reset"
					onClick={(e) => {
						e.preventDefault();
						navigate("/audit-log");
					}}
				>
					<T id="auditlogs" />
				</a>
			</div>
			<div className="card">
				{events.length ? (
					events.map((event) => (
						<div key={event.id} className={styles.logItem}>
							<div className={styles.logTitle}>{getEventValue(event)}</div>
							<div className={styles.logLine}>
								<span className="npmu-dot" style={{ background: eventTone(event) }} />
								<span>
									<T id={`object.event.${event.action}`} tData={{ object: event.objectType }} />
								</span>
								<span className={styles.small}>
									{event.user?.name}
									{event.meta?.mcpTool ? " · MCP" : event.meta?.apiToken ? " · API" : ""}
								</span>
								<span className={cn(styles.small, styles.time)}>{timeAgo(event.createdOn, locale)}</span>
							</div>
						</div>
					))
				) : (
					<div className={cn(styles.logItem, "text-secondary")}>
						<T id="npmultra.no-events" />
					</div>
				)}
			</div>
		</section>
	);
}

function HostsTable({ canManage }: { canManage: boolean }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const [search, setSearch] = useState("");
	const { data } = useProxyHosts(["access_list", "certificate"]);
	const hosts = (data || [])
		.filter(
			(h) =>
				!search ||
				h.domainNames.some((d) => d.toLowerCase().includes(search)) ||
				h.forwardHost.toLowerCase().includes(search),
		)
		.slice(0, DASHBOARD_HOSTS);

	const toggle = async (host: ProxyHost) => {
		await toggleProxyHost(host.id, !host.enabled);
		queryClient.invalidateQueries({ queryKey: ["proxy-hosts"] });
		queryClient.invalidateQueries({ queryKey: ["host-report"] });
		showObjectSuccess("proxy-host", host.enabled ? "disabled" : "enabled");
	};

	const remove = (host: ProxyHost) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "proxy-host" }} />,
			onConfirm: async () => {
				await deleteProxyHost(host.id);
				showObjectSuccess("proxy-host", "deleted");
			},
			invalidations: [["proxy-hosts"], ["proxy-host", host.id], ["host-report"]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "proxy-host" }} />
					<div className="mt-2 fw-bold text-break">{host.domainNames.join(", ")}</div>
				</>
			),
		});

	return (
		<section>
			<div className={styles.sectionTitle}>
				<a
					href="/nginx/proxy"
					className="text-reset"
					onClick={(e) => {
						e.preventDefault();
						navigate("/nginx/proxy");
					}}
				>
					<T id="proxy-hosts" />
				</a>
				{canManage ? (
					<button
						type="button"
						className="btn btn-sm btn-icon"
						aria-label={intl.formatMessage({ id: "object.add" }, { object: intl.formatMessage({ id: "proxy-host" }) })}
						onClick={() => showProxyHostModal("new")}
					>
						<IconPlus size={14} />
					</button>
				) : null}
				<div className={cn("input-group input-group-flat", styles.filter)}>
					<span className="input-group-text">
						<IconSearch size={14} />
					</span>
					<input
						type="text"
						className="form-control form-control-sm"
						placeholder={intl.formatMessage({ id: "npmultra.filter-hosts" })}
						onChange={(e) => setSearch(e.target.value.toLowerCase().trim())}
					/>
				</div>
			</div>
			<div className="card">
				<div className="table-responsive">
					<table className="table table-vcenter card-table mb-0">
						<thead>
							<tr>
								<th>
									<T id="npmultra.column.host" />
								</th>
								<th>
									<T id="column.ssl" />
								</th>
								<th>
									<T id="column.access" />
								</th>
								<th>
									<T id="column.status" />
								</th>
								{canManage ? <th className="w-1" /> : null}
							</tr>
						</thead>
						<tbody>
							{hosts.length ? (
								hosts.map((host) => (
									<tr key={host.id}>
										<td>
											<div className={styles.hostCell}>
												<span className="npmu-tile-icon">
													<img src={globe} width={18} height={18} alt="" />
												</span>
												<div className="min-w-0">
													<div className={styles.hostName}>{host.domainNames[0]}</div>
													<div className={cn("npmu-mono", styles.forward)}>
														→ {host.forwardScheme}://{host.forwardHost}:{host.forwardPort}
													</div>
												</div>
											</div>
										</td>
										<td>
											<SslCell host={host} />
										</td>
										<td className={host.accessList ? "text-orange" : "text-secondary"}>
											{host.accessList ? host.accessList.name : <T id="public" />}
										</td>
										<td>
											<span className="d-inline-flex align-items-center gap-2">
												<span className={cn("npmu-dot", { "npmu-dot-off": !host.enabled })} />
												<T id={host.enabled ? "online" : "disabled"} />
											</span>
										</td>
										{canManage ? (
											<td>
												<div className="dropdown">
													<button
														type="button"
														className="btn btn-sm btn-icon"
														data-bs-toggle="dropdown"
														aria-label={intl.formatMessage({ id: "npmultra.column.actions" })}
													>
														<IconDotsVertical size={16} />
													</button>
													<div className="dropdown-menu dropdown-menu-end">
														<button
															type="button"
															className="dropdown-item"
															onClick={() => showProxyHostModal(host.id)}
														>
															<IconPencil size={16} />
															<T id="action.edit" />
														</button>
														<button type="button" className="dropdown-item" onClick={() => toggle(host)}>
															<IconPower size={16} />
															<T id={host.enabled ? "action.disable" : "action.enable"} />
														</button>
														<button
															type="button"
															className="dropdown-item text-danger"
															onClick={() => remove(host)}
														>
															<IconTrash size={16} />
															<T id="action.delete" />
														</button>
													</div>
												</div>
											</td>
										) : null}
									</tr>
								))
							) : (
								<tr>
									<td colSpan={5} className="text-secondary text-center py-4">
										<T id="npmultra.no-hosts" />
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
			</div>
		</section>
	);
}

export default function Dashboard() {
	const navigate = useNavigate();
	const { data: me } = useUser("me");
	const { data: report } = useHostReport();
	const can = (section: Parameters<typeof hasPermission>[0], perm: typeof VIEW | typeof MANAGE = VIEW) =>
		hasPermission(section, perm, me?.permissions, me?.roles);
	const admin = isAdmin(me?.roles);

	const stats = [
		{ to: "/nginx/proxy", icon: zap, color: "#fb923c", value: report?.proxy, label: "proxy-hosts", ok: can(PROXY_HOSTS) },
		{
			to: "/nginx/redirection",
			icon: shuffle,
			color: "#f97316",
			value: report?.redirection,
			label: "redirection-hosts",
			ok: can(REDIRECTION_HOSTS),
		},
		{ to: "/nginx/stream", icon: signal, color: "#f472b6", value: report?.stream, label: "streams", ok: can(STREAMS) },
		{ to: "/nginx/404", icon: ban, color: "#c084fc", value: report?.dead, label: "dead-hosts", ok: can(DEAD_HOSTS) },
	].filter((s) => s.ok);

	return (
		<div>
			<div className="npmu-page-header">
				<h1>
					<T id="dashboard" />
				</h1>
				{can(PROXY_HOSTS, MANAGE) ? (
					<button type="button" className="btn btn-primary ms-auto" onClick={() => showProxyHostModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "proxy-host" }} />
					</button>
				) : null}
			</div>
			<div className={cn(styles.layout, { [styles.single]: !admin })}>
				<div className={styles.column}>
					{stats.length ? (
						<section>
							<div className={styles.sectionTitle}>
								<T id="npmultra.overview" />
							</div>
							<div className={styles.stats}>
								{stats.map((s) => (
									<a
										key={s.to}
										href={s.to}
										className={styles.stat}
										onClick={(e) => {
											e.preventDefault();
											navigate(s.to);
										}}
									>
										<span className="npmu-tile-icon">
											<MaskIcon src={s.icon} color={s.color} />
										</span>
										<span className={styles.statValue}>{s.value ?? "—"}</span>
										<span className={styles.statLabel}>
											<T id={s.label} />
										</span>
									</a>
								))}
							</div>
						</section>
					) : null}
					{can(PROXY_HOSTS) ? <HostsTable canManage={can(PROXY_HOSTS, MANAGE)} /> : null}
				</div>
				{admin ? (
					<div className={styles.column}>
						<McpCard />
						<AuditCard />
					</div>
				) : null}
			</div>
		</div>
	);
}
