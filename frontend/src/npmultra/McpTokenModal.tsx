import { useQueryClient } from "@tanstack/react-query";
import EasyModal, { type InnerModalProps } from "ez-modal-react";
import { type ReactNode, useState } from "react";
import { Alert } from "react-bootstrap";
import Modal from "react-bootstrap/Modal";
import { createApiToken } from "src/api/backend";
import { Button } from "src/components";
import { intl, T } from "src/locale";
import mcpIcon from "./assets/mcp.svg";
import { mcpUrl } from "./helpers";
import { MCP_SERVER_NAME } from "./mcpTools";
import { CopyButton } from "./ui";

const EXPIRY_DAYS = [7, 30, 90, 180, 365];
// Same scopes as Settings → MCP Server → Connect a client (D39)
const WRITE_SCOPES = ["proxy_hosts:write", "redirection_hosts:write", "certificates:write"];

export type ClientKind = "claude-code" | "claude-desktop" | "json";

export const clientSnippet = (kind: ClientKind, token: string) => {
	const url = mcpUrl();
	if (kind === "claude-code") {
		return `claude mcp add --transport http ${MCP_SERVER_NAME} \\\n  ${url} \\\n  --header "Authorization: Bearer ${token}"`;
	}
	if (kind === "claude-desktop") {
		// Claude Desktop starts local servers only: mcp-remote bridges to the HTTP endpoint. The header
		// goes through an environment variable because some platforms split arguments on spaces.
		// biome-ignore lint/suspicious/noTemplateCurlyInString: expanded by mcp-remote from "env", not by JavaScript
		const args = ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"];
		if (url.startsWith("http:")) {
			args.push("--allow-http");
		}
		return JSON.stringify(
			{
				mcpServers: {
					[MCP_SERVER_NAME]: { command: "npx", args, env: { AUTH_HEADER: `Bearer ${token}` } },
				},
			},
			null,
			2,
		);
	}
	return JSON.stringify(
		{ mcpServers: { [MCP_SERVER_NAME]: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
		null,
		2,
	);
};

interface Props extends InnerModalProps {
	readOnly: boolean;
}

const McpTokenModal = EasyModal.create(({ visible, remove, readOnly }: Props) => {
	const queryClient = useQueryClient();
	const [name, setName] = useState("Claude Code");
	const [write, setWrite] = useState(false);
	const [days, setDays] = useState(90);
	const [token, setToken] = useState<string | null>(null);
	const [error, setError] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const onSubmit = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setError(null);
		try {
			const created = await createApiToken({
				name: name.trim(),
				scopes: ["read", "mcp", ...(write ? WRITE_SCOPES : [])],
				expiresInDays: days,
			});
			setToken(created.token || null);
			queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
		} catch (err: any) {
			setError(<T id={err.message} />);
		}
		setIsSubmitting(false);
	};

	const title = (
		<Modal.Title className="d-flex align-items-center gap-2">
			<span className="npmu-tile-icon">
				<img src={mcpIcon} width={18} height={18} alt="" />
			</span>
			<T id={token ? "npmultra.mcp.token-created" : "npmultra.mcp.create-token"} />
		</Modal.Title>
	);

	if (token) {
		const command = clientSnippet("claude-code", token);
		return (
			<Modal show={visible} onHide={remove} backdrop="static">
				<Modal.Header closeButton>{title}</Modal.Header>
				<Modal.Body>
					<Alert variant="warning">
						<T id="api-token.shown-once" />
					</Alert>
					<div className="form-label">
						<T id="npmultra.mcp.token" />
					</div>
					<div className="npmu-code d-flex align-items-start gap-2 mb-3">
						<span className="flex-fill">{token}</span>
						<CopyButton value={token} />
					</div>
					<div className="form-label">
						<T id="settings.mcp.connect.claude-code" />
					</div>
					<div className="npmu-code d-flex align-items-start gap-2">
						<span className="flex-fill">{command}</span>
						<CopyButton value={command.replace(/\\\n\s+/g, "")} />
					</div>
				</Modal.Body>
				<Modal.Footer>
					<Button actionType="primary" onClick={remove}>
						<T id="npmultra.done" />
					</Button>
				</Modal.Footer>
			</Modal>
		);
	}

	return (
		<Modal show={visible} onHide={remove} backdrop="static">
			<Modal.Header closeButton>{title}</Modal.Header>
			<Modal.Body>
				<Alert variant="danger" show={!!error} onClose={() => setError(null)} dismissible>
					{error}
				</Alert>
				<div className="mb-3">
					<label className="form-label" htmlFor="mcp-token-name">
						<T id="column.name" />
					</label>
					<input
						id="mcp-token-name"
						type="text"
						className="form-control"
						maxLength={100}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</div>
				<div className="mb-3">
					<span className="form-label">
						<T id="settings.mcp.connect.access" />
					</span>
					<div className="form-selectgroup form-selectgroup-boxes d-flex flex-column gap-2">
						{[false, true].map((w) => (
							<label key={String(w)} className="form-selectgroup-item flex-fill">
								<input
									type="radio"
									name="mcp-token-access"
									className="form-selectgroup-input"
									checked={write === w}
									disabled={w && readOnly}
									onChange={() => setWrite(w)}
								/>
								<span className="form-selectgroup-label d-flex align-items-center p-3 text-start">
									<span className="me-3">
										<span className="form-selectgroup-check" />
									</span>
									<span>
										<span className="fw-semibold d-block">
											<T id={w ? "npmultra.mcp.read-write" : "npmultra.mcp.read-only"} />
										</span>
										<span className="text-secondary small">
											<T
												id={
													w ? "settings.mcp.connect.access.write" : "settings.mcp.connect.access.read"
												}
											/>
										</span>
									</span>
								</span>
							</label>
						))}
					</div>
				</div>
				<div>
					<label className="form-label" htmlFor="mcp-token-expiry">
						<T id="column.expires" />
					</label>
					<select
						id="mcp-token-expiry"
						className="form-select"
						value={days}
						onChange={(e) => setDays(Number(e.target.value))}
					>
						{EXPIRY_DAYS.map((d) => (
							<option key={d} value={d}>
								{intl.formatMessage({ id: "api-token.days" }, { days: d })}
							</option>
						))}
					</select>
				</div>
			</Modal.Body>
			<Modal.Footer>
				<Button onClick={remove} disabled={isSubmitting}>
					<T id="cancel" />
				</Button>
				<Button
					actionType="primary"
					isLoading={isSubmitting}
					disabled={isSubmitting || !name.trim()}
					onClick={onSubmit}
				>
					<T id="npmultra.mcp.create-token" />
				</Button>
			</Modal.Footer>
		</Modal>
	);
});

export const showMcpTokenModal = (readOnly: boolean) => {
	EasyModal.show(McpTokenModal, { readOnly });
};
