import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { type Setting, updateSetting } from "src/api/backend";
import { Button } from "src/components";
import { T } from "src/locale";
import { showObjectSuccess } from "src/notifications";

const DEFAULT_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const ENV_NAMES: Record<string, string> = {
	readOnly: "MCP_READ_ONLY",
	allowedHosts: "MCP_ALLOWED_HOSTS",
	forwardAllowlist: "MCP_FORWARD_ALLOWLIST",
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

/**
 * Read-only mode, allowed addresses and forward targets (D49).
 * A value set in the environment wins and is shown locked.
 */
export function McpSecurity({ setting }: { setting: Setting }) {
	const queryClient = useQueryClient();
	const env = setting.meta?.environment || {};
	const [readOnly, setReadOnly] = useState(false);
	const [allowedHosts, setAllowedHosts] = useState("");
	const [forwardAllowlist, setForwardAllowlist] = useState("");
	const [errorMsg, setErrorMsg] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	useEffect(() => {
		setReadOnly(setting.meta?.readOnly === true);
		setAllowedHosts(toLines(setting.meta?.allowedHosts));
		setForwardAllowlist(toLines(setting.meta?.forwardAllowlist));
	}, [setting]);

	// Saved, then read back: the server normalises the lists and adds what the environment fixes
	const onSave = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setErrorMsg(null);
		try {
			await updateSetting({
				id: "mcp",
				value: setting.value,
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

	return (
		<div className="card" id="security">
			<div className="card-header">
				<h3 className="card-title">
					<T id="npmultra.mcp.security" />
				</h3>
			</div>
			<div className="card-body">
				<Alert variant="danger" show={!!errorMsg} onClose={() => setErrorMsg(null)} dismissible>
					{errorMsg}
				</Alert>
				<div className="mb-3">
					<label className="form-check form-switch mb-1">
						<input
							type="checkbox"
							className="form-check-input"
							checked={"readOnly" in env ? env.readOnly : readOnly}
							disabled={"readOnly" in env}
							onChange={(e) => setReadOnly(e.target.checked)}
						/>
						<span className="form-check-label">
							<T id="settings.mcp.read-only" />
						</span>
					</label>
					{"readOnly" in env ? <FromEnvironment name="readOnly" /> : null}
				</div>
				<div className="mb-3">
					<label className="form-label" htmlFor="mcp-allowed-hosts">
						<T id="settings.mcp.allowed-hosts" />
					</label>
					<textarea
						id="mcp-allowed-hosts"
						className="form-control npmu-mono"
						rows={3}
						placeholder={DEFAULT_HOSTS.join("\n")}
						value={"allowedHosts" in env ? toLines(env.allowedHosts) : allowedHosts}
						disabled={"allowedHosts" in env}
						onChange={(e) => setAllowedHosts(e.target.value)}
					/>
					<div className="form-hint">
						<T id="settings.mcp.allowed-hosts.help" />
					</div>
					{"allowedHosts" in env ? <FromEnvironment name="allowedHosts" /> : null}
				</div>
				<div>
					<label className="form-label" htmlFor="mcp-forward-allowlist">
						<T id="settings.mcp.forward-allowlist" />
					</label>
					<textarea
						id="mcp-forward-allowlist"
						className="form-control npmu-mono"
						rows={3}
						placeholder={"192.168.1.0/24\n*.lan.example.com"}
						value={"forwardAllowlist" in env ? toLines(env.forwardAllowlist) : forwardAllowlist}
						disabled={"forwardAllowlist" in env}
						onChange={(e) => setForwardAllowlist(e.target.value)}
					/>
					<div className="form-hint">
						<T id="settings.mcp.forward-allowlist.help" />
					</div>
					{"forwardAllowlist" in env ? <FromEnvironment name="forwardAllowlist" /> : null}
				</div>
			</div>
			<div className="card-footer d-flex justify-content-end">
				<Button actionType="primary" isLoading={isSubmitting} disabled={isSubmitting} onClick={onSave}>
					<T id="save" />
				</Button>
			</div>
		</div>
	);
}
