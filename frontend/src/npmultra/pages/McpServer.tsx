import { IconCode, IconDotsVertical, IconPlus, IconServer, IconSettings, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import cn from "classnames";
import { useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { useNavigate } from "react-router-dom";
import { revokeApiToken, updateSetting } from "src/api/backend";
import { HasPermission, Loading } from "src/components";
import { useLocaleState } from "src/context";
import { useApiTokens, useSetting } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal } from "src/modals";
import { ADMIN, VIEW } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import { effectiveMcp, mcpUrl, timeAgo } from "../helpers";
import { type ClientKind, clientSnippet, showMcpTokenModal } from "../McpTokenModal";
import { MCP_TOOLS } from "../mcpTools";
import { CopyButton } from "../ui";
import styles from "./McpServer.module.css";

const CLIENTS: { id: ClientKind; label: string }[] = [
	{ id: "claude-code", label: "Claude Code" },
	{ id: "claude-desktop", label: "Claude Desktop" },
	{ id: "json", label: "JSON" },
];

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function McpServerPage() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const { locale } = useLocaleState();
	const { data: setting, isLoading, error } = useSetting("mcp");
	const { data: tokens } = useApiTokens(true);
	const [client, setClient] = useState<ClientKind>("claude-code");
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);

	useEffect(() => {
		if (window.location.hash === "#tools") {
			document.getElementById("tools")?.scrollIntoView();
		}
	}, []);

	if (error) {
		return <Alert variant="danger">{error.message}</Alert>;
	}
	if (isLoading || !setting) {
		return <Loading noLogo />;
	}

	const state = effectiveMcp(setting);
	const hosts = state.hosts.length ? state.hosts : DEFAULT_HOSTS;
	const localOnly = hosts.every((h) => DEFAULT_HOSTS.includes(h.toLowerCase()));
	const mcpTokens = (tokens || []).filter((t) => t.state === "active" && t.scopes.includes("mcp"));
	const exposed = MCP_TOOLS.filter((t) => !state.readOnly || !t.write);
	const snippet = clientSnippet(client, "<token>");
	const hostOk = hosts.map((h) => h.toLowerCase()).includes(window.location.hostname.toLowerCase());

	const setEnabled = async (enabled: boolean) => {
		setSaving(true);
		setSaveError(null);
		try {
			await updateSetting({
				id: "mcp",
				value: enabled ? "enabled" : "disabled",
				meta: {
					read_only: setting.meta?.readOnly === true,
					allowed_hosts: setting.meta?.allowedHosts || [],
					forward_allowlist: setting.meta?.forwardAllowlist || [],
				},
			});
			await queryClient.invalidateQueries({ queryKey: ["setting", "mcp"] });
			queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
			showObjectSuccess("setting", "saved");
		} catch (err: any) {
			setSaveError(err.message);
		}
		setSaving(false);
	};

	const onRevoke = (id: number, name: string) =>
		showDeleteConfirmModal({
			tTitle: "api-token.revoke",
			onConfirm: async () => {
				await revokeApiToken(id);
			},
			invalidations: [["api-tokens"]],
			children: <T id="api-token.revoke-confirm" data={{ name }} />,
		});

	return (
		<div>
			<div className="npmu-page-header">
				<h1>
					<T id="npmultra.mcp-server" />
				</h1>
				<span className={cn("npmu-badge", state.enabled ? "npmu-badge-green" : "npmu-badge-grey")}>
					<span className={cn("npmu-dot", state.enabled ? "npmu-dot-live" : "npmu-dot-off")} />
					<T id={state.enabled ? "npmultra.mcp.running" : "npmultra.mcp.stopped"} />
				</span>
				<div className="ms-auto d-flex align-items-center gap-3">
					<label className="form-check form-switch mb-0" title={"enabled" in state.env ? "MCP_ENABLED" : undefined}>
						<input
							type="checkbox"
							className="form-check-input"
							checked={state.enabled}
							disabled={saving || "enabled" in state.env}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						<span className="form-check-label">
							<T id="npmultra.enabled" />
						</span>
					</label>
					<button type="button" className="btn btn-primary" onClick={() => showMcpTokenModal(state.readOnly)}>
						<IconPlus size={16} className="me-1" />
						<T id="npmultra.mcp.create-token" />
					</button>
				</div>
			</div>

			{"enabled" in state.env ? (
				<Alert variant="info">
					<T id="settings.mcp.environment" data={{ name: "MCP_ENABLED" }} />
				</Alert>
			) : null}
			<Alert variant="danger" show={!!saveError} onClose={() => setSaveError(null)} dismissible>
				{saveError ? <T id={saveError} /> : null}
			</Alert>
			{state.enabled && !hostOk ? (
				<Alert variant="warning">
					<T id="settings.mcp.host-warning" data={{ host: window.location.hostname }} />
				</Alert>
			) : null}

			<div className={styles.layout}>
				<div className={styles.column}>
					<div className="card">
						<div className="card-body">
							<h3 className="card-title">
								<T id="npmultra.mcp.connection" />
							</h3>
							<div className={styles.urlBox}>
								<IconServer size={16} className="text-secondary" />
								<code>{mcpUrl()}</code>
								<CopyButton value={mcpUrl()} />
							</div>
							<div className={styles.facts}>
								<div>
									<div className={styles.factLabel}>
										<T id="npmultra.mcp.transport" />
									</div>
									<div>Streamable HTTP</div>
								</div>
								<div>
									<div className={styles.factLabel}>
										<T id="npmultra.mcp.auth" />
									</div>
									<div>
										<T id="npmultra.mcp.bearer" />
									</div>
								</div>
								<div>
									<div className={styles.factLabel}>
										<T id="npmultra.mcp.clients" />
									</div>
									<div>{mcpTokens.length}</div>
								</div>
								<div>
									<div className={styles.factLabel}>
										<T id="npmultra.mcp.exposure" />
									</div>
									<div title={hosts.join(", ")}>
										<T
											id={localOnly ? "npmultra.mcp.local-only" : "npmultra.mcp.addresses"}
											data={{ count: hosts.length }}
										/>
									</div>
								</div>
							</div>
							<div className="d-flex flex-wrap align-items-center gap-2 mb-2">
								<span className="fw-semibold d-inline-flex align-items-center gap-2">
									<IconCode size={16} />
									<T id="npmultra.mcp.add-to-client" />
								</span>
								<div className={cn("ms-auto", styles.segmented)} role="tablist">
									{CLIENTS.map((c) => (
										<button
											key={c.id}
											type="button"
											role="tab"
											aria-selected={client === c.id}
											className={cn({ [styles.selected]: client === c.id })}
											onClick={() => setClient(c.id)}
										>
											{c.label}
										</button>
									))}
								</div>
							</div>
							<div className="npmu-code d-flex align-items-start gap-2">
								<span className="flex-fill">
									{client === "claude-code" ? <span className="text-orange">$ </span> : null}
									{snippet}
								</span>
								<CopyButton value={client === "claude-code" ? snippet.replace(/\\\n\s+/g, "") : snippet} label />
							</div>
							<p className="text-secondary small mt-2 mb-0">
								<T id="npmultra.mcp.snippet-help" data={{ token: "<token>" }} />
							</p>
						</div>
					</div>

					<div className="card">
						<div className="card-header">
							<h3 className="card-title">
								<T id="npmultra.mcp.access-tokens" />
							</h3>
							<span className="ms-auto text-secondary small">
								<T id="npmultra.count-active" data={{ count: mcpTokens.length }} />
							</span>
						</div>
						<div className="table-responsive">
							<table className="table table-vcenter card-table mb-0">
								<thead>
									<tr>
										<th>
											<T id="column.name" />
										</th>
										<th>
											<T id="api-token.scopes" />
										</th>
										<th>
											<T id="api-token.last-used" />
										</th>
										<th className="w-1" />
									</tr>
								</thead>
								<tbody>
									{mcpTokens.length ? (
										mcpTokens.map((t) => {
											const canWrite = t.scopes.some((s) => s.endsWith(":write"));
											return (
												<tr key={t.id}>
													<td>
														<div className="npmu-mono">{t.name}</div>
														<div className="text-secondary small">
															{t.prefix}
															{t.user ? ` · ${t.user.name}` : ""}
														</div>
													</td>
													<td>
														<span
															className={cn(
																"npmu-badge",
																canWrite ? "npmu-badge-orange" : "npmu-badge-grey",
															)}
														>
															<T id={canWrite ? "npmultra.mcp.read-write" : "npmultra.mcp.read-only"} />
														</span>
													</td>
													<td className="text-secondary">
														{t.lastUsedOn ? timeAgo(t.lastUsedOn, locale) : <T id="api-token.never" />}
													</td>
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
																	className="dropdown-item text-danger"
																	onClick={() => onRevoke(t.id, t.name)}
																>
																	<IconTrash size={16} />
																	<T id="api-token.revoke" />
																</button>
															</div>
														</div>
													</td>
												</tr>
											);
										})
									) : (
										<tr>
											<td colSpan={4} className="text-secondary text-center py-4">
												<T id="api-token.none" />
											</td>
										</tr>
									)}
								</tbody>
							</table>
						</div>
					</div>

					<button
						type="button"
						className="btn align-self-start"
						onClick={() => navigate("/settings#mcp")}
					>
						<IconSettings size={16} className="me-1" />
						<T id="npmultra.mcp.advanced" />
					</button>
				</div>

				<div className="card" id="tools">
					<div className="card-header">
						<h3 className="card-title">
							<T id="npmultra.mcp.tools" />
						</h3>
						<span className="ms-auto text-secondary small">
							<T id="npmultra.mcp.exposed" data={{ count: exposed.length }} />
						</span>
					</div>
					<div className="table-responsive">
						<table className="table table-vcenter card-table mb-0">
							<thead>
								<tr>
									<th>
										<T id="npmultra.mcp.tool" />
									</th>
									<th>
										<T id="column.access" />
									</th>
									<th className="w-1" />
								</tr>
							</thead>
							<tbody>
								{MCP_TOOLS.map((tool) => {
									const on = !state.readOnly || !tool.write;
									return (
										<tr key={tool.name} className={cn({ "text-secondary": !on })}>
											<td className="npmu-mono">{tool.name}</td>
											<td>
												<span
													className={cn(
														"npmu-badge",
														tool.write ? "npmu-badge-orange" : "npmu-badge-grey",
													)}
												>
													<T id={tool.write ? "npmultra.mcp.write" : "npmultra.mcp.read"} />
												</span>
											</td>
											<td>
												<span
													className={cn("npmu-dot", { "npmu-dot-off": !on })}
													title={intl.formatMessage({
														id: on ? "npmultra.enabled" : "settings.mcp.read-only",
													})}
												/>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
					<div className="card-footer text-secondary small">
						<T id="npmultra.mcp.tools-help" />
					</div>
				</div>
			</div>
		</div>
	);
}

export default function McpServer() {
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<McpServerPage />
		</HasPermission>
	);
}
