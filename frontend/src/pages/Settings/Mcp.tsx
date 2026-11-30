import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { createApiToken, updateSetting } from "src/api/backend";
import { Button, Loading } from "src/components";
import { useSetting } from "src/hooks";
import { intl, T } from "src/locale";
import { showObjectSuccess } from "src/notifications";

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const EXPIRY_DAYS = [7, 30, 90, 180, 365];
const WRITE_SCOPES = ["proxy_hosts:write", "redirection_hosts:write", "certificates:write"];
const SERVER_NAME = "nginx-proxy-manager";

const ENV_NAMES: Record<string, string> = {
	enabled: "MCP_ENABLED",
	read_only: "MCP_READ_ONLY",
	allowed_hosts: "MCP_ALLOWED_HOSTS",
	forward_allowlist: "MCP_FORWARD_ALLOWLIST",
};

const toLines = (list?: string[]) => (list || []).join("\n");
const fromLines = (text: string) =>
	text
		.split(/[\n,]/)
		.map((l) => l.trim())
		.filter(Boolean);

function FromEnvironment({ name }: { name: string }) {
	return (
		<div className="form-hint text-orange">
			<T id="settings.mcp.environment" data={{ name: ENV_NAMES[name] }} />
		</div>
	);
}

function Snippet({ label, value }: { label: string; value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="mb-3">
			<div className="d-flex align-items-center mb-1">
				<span className="form-label mb-0">
					<T id={label} />
				</span>
				<Button
					className="btn-sm ms-auto"
					onClick={async () => {
						await navigator.clipboard?.writeText(value);
						setCopied(true);
					}}
				>
					<T id={copied ? "api-token.copied" : "api-token.copy"} />
				</Button>
			</div>
			<textarea
				readOnly
				className="form-control font-monospace small"
				rows={value.split("\n").length + 1}
				value={value}
				onFocus={(e) => e.target.select()}
				aria-label={intl.formatMessage({ id: label })}
			/>
		</div>
	);
}

export default function Mcp() {
	const queryClient = useQueryClient();
	const { data, isLoading, error } = useSetting("mcp");
	const [enabled, setEnabled] = useState(false);
	const [readOnly, setReadOnly] = useState(false);
	const [allowedHosts, setAllowedHosts] = useState("");
	const [forwardAllowlist, setForwardAllowlist] = useState("");
	const [errorMsg, setErrorMsg] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const [clientName, setClientName] = useState("Claude Code");
	const [clientWrite, setClientWrite] = useState(false);
	const [clientDays, setClientDays] = useState(90);
	const [token, setToken] = useState<string | null>(null);
	const [clientError, setClientError] = useState<ReactNode | null>(null);
	const [isCreating, setIsCreating] = useState(false);

	useEffect(() => {
		if (data) {
			setEnabled(data.value === "enabled");
			setReadOnly(data.meta?.readOnly === true);
			setAllowedHosts(toLines(data.meta?.allowedHosts));
			setForwardAllowlist(toLines(data.meta?.forwardAllowlist));
		}
	}, [data]);

	if (!isLoading && error) {
		return (
			<div className="card-body">
				<Alert variant="danger">{error.message}</Alert>
			</div>
		);
	}
	if (isLoading || !data) {
		return (
			<div className="card-body">
				<Loading noLogo />
			</div>
		);
	}

	const env = data.meta?.environment || {};
	// What the server uses: the environment wins over what is saved here
	const effective = {
		enabled: "enabled" in env ? env.enabled : data.value === "enabled",
		readOnly: "readOnly" in env ? env.readOnly : data.meta?.readOnly === true,
		hosts: ("allowedHosts" in env ? env.allowedHosts : data.meta?.allowedHosts) || [],
	};
	const hosts = (effective.hosts.length ? effective.hosts : DEFAULT_HOSTS).map((h: string) => h.toLowerCase());
	const currentHost = window.location.hostname.toLowerCase();
	const url = `${window.location.origin}/api/mcp`;

	// Saved, then read back: the server normalises the lists and adds what the environment fixes
	const onSave = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMsg(null);
		try {
			await updateSetting({
				id: "mcp",
				value: enabled ? "enabled" : "disabled",
				meta: {
					read_only: readOnly,
					allowed_hosts: fromLines(allowedHosts),
					forward_allowlist: fromLines(forwardAllowlist),
				},
			});
			await queryClient.invalidateQueries({ queryKey: ["setting", "mcp"] });
			queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
			showObjectSuccess("setting", "saved");
		} catch (err: any) {
			setErrorMsg(<T id={err.message} />);
		}
		setIsSubmitting(false);
	};

	const onCreateClient = async () => {
		if (isCreating) return;
		setIsCreating(true);
		setClientError(null);
		try {
			const created = await createApiToken({
				name: clientName.trim(),
				scopes: ["read", "mcp", ...(clientWrite ? WRITE_SCOPES : [])],
				expiresInDays: clientDays,
			});
			setToken(created.token || null);
			queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
		} catch (err: any) {
			setClientError(<T id={err.message} />);
		}
		setIsCreating(false);
	};

	const claudeCommand = `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`;
	const jsonConfig = JSON.stringify(
		{ mcpServers: { [SERVER_NAME]: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
		null,
		2,
	);

	return (
		<>
			<div className="card-body">
				<h3 className="card-title">
					<T id="settings.mcp" />
				</h3>
				<p className="text-secondary">
					<T id="settings.mcp.description" />
				</p>
				<Alert variant="danger" show={!!errorMsg} onClose={() => setErrorMsg(null)} dismissible>
					{errorMsg}
				</Alert>

				<div className="mb-3">
					<label className="form-check form-switch">
						<input
							type="checkbox"
							className="form-check-input"
							checked={enabled}
							disabled={"enabled" in env}
							onChange={(e) => setEnabled(e.target.checked)}
						/>
						<span className="form-check-label">
							<T id="settings.mcp.enabled" />
						</span>
					</label>
					{"enabled" in env ? <FromEnvironment name="enabled" /> : null}
				</div>
				<div className="mb-3">
					<label className="form-check form-switch">
						<input
							type="checkbox"
							className="form-check-input"
							checked={readOnly}
							disabled={"readOnly" in env}
							onChange={(e) => setReadOnly(e.target.checked)}
						/>
						<span className="form-check-label">
							<T id="settings.mcp.read-only" />
						</span>
					</label>
					{"readOnly" in env ? <FromEnvironment name="read_only" /> : null}
				</div>
				<div className="mb-3">
					<label className="form-label" htmlFor="mcp-allowed-hosts">
						<T id="settings.mcp.allowed-hosts" />
					</label>
					<textarea
						id="mcp-allowed-hosts"
						className="form-control font-monospace"
						rows={3}
						placeholder={DEFAULT_HOSTS.join("\n")}
						value={"allowedHosts" in env ? toLines(env.allowedHosts) : allowedHosts}
						disabled={"allowedHosts" in env}
						onChange={(e) => setAllowedHosts(e.target.value)}
					/>
					<div className="form-hint">
						<T id="settings.mcp.allowed-hosts.help" />
					</div>
					{"allowedHosts" in env ? <FromEnvironment name="allowed_hosts" /> : null}
				</div>
				<div className="mb-3">
					<label className="form-label" htmlFor="mcp-forward-allowlist">
						<T id="settings.mcp.forward-allowlist" />
					</label>
					<textarea
						id="mcp-forward-allowlist"
						className="form-control font-monospace"
						rows={3}
						placeholder={"192.168.1.0/24\n*.lan.example.com"}
						value={"forwardAllowlist" in env ? toLines(env.forwardAllowlist) : forwardAllowlist}
						disabled={"forwardAllowlist" in env}
						onChange={(e) => setForwardAllowlist(e.target.value)}
					/>
					<div className="form-hint">
						<T id="settings.mcp.forward-allowlist.help" />
					</div>
					{"forwardAllowlist" in env ? <FromEnvironment name="forward_allowlist" /> : null}
				</div>
			</div>
			<div className="card-footer bg-transparent">
				<div className="btn-list justify-content-end">
					<Button
						actionType="primary"
						className="ms-auto bg-teal"
						isLoading={isSubmitting}
						disabled={isSubmitting}
						onClick={onSave}
					>
						<T id="save" />
					</Button>
				</div>
			</div>

			<div className="card-body border-top">
				<h3 className="card-title">
					<T id="settings.mcp.connect" />
				</h3>
				{!effective.enabled ? (
					<p className="text-secondary">
						<T id="settings.mcp.connect.disabled" />
					</p>
				) : (
					<>
						<p className="text-secondary">
							<T id="settings.mcp.connect.description" />
						</p>
						{!hosts.includes(currentHost) ? (
							<Alert variant="warning">
								<T id="settings.mcp.host-warning" data={{ host: currentHost }} />
							</Alert>
						) : null}
						<div className="mb-3">
							<span className="form-label">
								<T id="settings.mcp.url" />
							</span>
							<code>{url}</code>
						</div>
						<Alert variant="danger" show={!!clientError} onClose={() => setClientError(null)} dismissible>
							{clientError}
						</Alert>
						{token ? (
							<>
								<Alert variant="warning">
									<T id="api-token.shown-once" />
								</Alert>
								<Snippet label="settings.mcp.connect.claude-code" value={claudeCommand} />
								<Snippet label="settings.mcp.connect.json" value={jsonConfig} />
								<Button onClick={() => setToken(null)}>
									<T id="action.close" />
								</Button>
							</>
						) : (
							<div className="row g-2 align-items-end">
								<div className="col-md-4">
									<label className="form-label" htmlFor="mcp-client-name">
										<T id="column.name" />
									</label>
									<input
										id="mcp-client-name"
										type="text"
										className="form-control"
										maxLength={100}
										value={clientName}
										onChange={(e) => setClientName(e.target.value)}
									/>
								</div>
								<div className="col-md-4">
									<label className="form-label" htmlFor="mcp-client-access">
										<T id="settings.mcp.connect.access" />
									</label>
									<select
										id="mcp-client-access"
										className="form-select"
										value={clientWrite ? "write" : "read"}
										onChange={(e) => setClientWrite(e.target.value === "write")}
									>
										<option value="read">
											{intl.formatMessage({ id: "settings.mcp.connect.access.read" })}
										</option>
										<option value="write" disabled={effective.readOnly}>
											{intl.formatMessage({ id: "settings.mcp.connect.access.write" })}
										</option>
									</select>
								</div>
								<div className="col-md-2">
									<label className="form-label" htmlFor="mcp-client-expiry">
										<T id="column.expires" />
									</label>
									<select
										id="mcp-client-expiry"
										className="form-select"
										value={clientDays}
										onChange={(e) => setClientDays(Number(e.target.value))}
									>
										{EXPIRY_DAYS.map((d) => (
											<option key={d} value={d}>
												{intl.formatMessage({ id: "api-token.days" }, { days: d })}
											</option>
										))}
									</select>
								</div>
								<div className="col-md-2">
									<Button
										actionType="primary"
										className="w-100"
										isLoading={isCreating}
										disabled={isCreating || !clientName.trim()}
										onClick={onCreateClient}
									>
										<T id="settings.mcp.connect.create" />
									</Button>
								</div>
							</div>
						)}
					</>
				)}
			</div>
		</>
	);
}
