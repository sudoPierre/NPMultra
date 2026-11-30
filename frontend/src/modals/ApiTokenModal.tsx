import { useQueryClient } from "@tanstack/react-query";
import EasyModal, { type InnerModalProps } from "ez-modal-react";
import { type ReactNode, useState } from "react";
import { Alert } from "react-bootstrap";
import Modal from "react-bootstrap/Modal";
import { type ApiToken, createApiToken } from "src/api/backend";
import { Button } from "src/components";
import { intl, T } from "src/locale";
import { copyText } from "src/npmultra/clipboard";

export const API_TOKEN_SECTIONS = [
	"proxy_hosts",
	"redirection_hosts",
	"dead_hosts",
	"streams",
	"access_lists",
	"certificates",
] as const;

const SECTION_LABELS: Record<(typeof API_TOKEN_SECTIONS)[number], string> = {
	proxy_hosts: "proxy-hosts",
	redirection_hosts: "redirection-hosts",
	dead_hosts: "dead-hosts",
	streams: "streams",
	access_lists: "access-lists",
	certificates: "certificates",
};

const EXPIRY_DAYS = [7, 30, 90, 180, 365];

type Level = "none" | "read" | "write";

const showApiTokenModal = () => {
	EasyModal.show(ApiTokenModal);
};

const ApiTokenModal = EasyModal.create(({ visible, remove }: InnerModalProps) => {
	const queryClient = useQueryClient();
	const [error, setError] = useState<ReactNode | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [name, setName] = useState("");
	const [expiresInDays, setExpiresInDays] = useState(90);
	const [readAll, setReadAll] = useState(true);
	const [mcp, setMcp] = useState(false);
	const [levels, setLevels] = useState<Record<string, Level>>(
		Object.fromEntries(API_TOKEN_SECTIONS.map((s) => [s, "none"])),
	);
	const [created, setCreated] = useState<ApiToken | null>(null);
	const [copied, setCopied] = useState(false);

	const scopes = [
		...(readAll ? ["read"] : []),
		...(mcp ? ["mcp"] : []),
		...API_TOKEN_SECTIONS.filter((s) => levels[s] !== "none").map((s) => `${s}:${levels[s]}`),
	];

	const onSubmit = async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setError(null);
		try {
			const result = await createApiToken({ name: name.trim(), scopes, expiresInDays });
			setCreated(result);
			queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
		} catch (err: any) {
			setError(<T id={err.message} />);
		}
		setIsSubmitting(false);
	};

	const onCopy = async () => {
		if (created?.token) {
			setCopied(await copyText(created.token));
		}
	};

	if (created) {
		return (
			<Modal show={visible} onHide={remove} backdrop="static">
				<Modal.Header closeButton>
					<Modal.Title>
						<T id="api-token.created" />
					</Modal.Title>
				</Modal.Header>
				<Modal.Body>
					<Alert variant="warning">
						<T id="api-token.shown-once" />
					</Alert>
					<div className="input-group">
						<input
							type="text"
							readOnly
							className="form-control font-monospace"
							value={created.token}
							onFocus={(e) => e.target.select()}
							aria-label={intl.formatMessage({ id: "api-token" })}
						/>
						<Button onClick={onCopy}>
							<T id={copied ? "api-token.copied" : "api-token.copy"} />
						</Button>
					</div>
				</Modal.Body>
				<Modal.Footer>
					<Button actionType="primary" className="ms-auto" onClick={remove}>
						<T id="action.close" />
					</Button>
				</Modal.Footer>
			</Modal>
		);
	}

	return (
		<Modal show={visible} onHide={remove} size="lg">
			<Modal.Header closeButton>
				<Modal.Title>
					<T id="api-token.create" />
				</Modal.Title>
			</Modal.Header>
			<Modal.Body>
				<Alert variant="danger" show={!!error} onClose={() => setError(null)} dismissible>
					{error}
				</Alert>
				<div className="form-floating mb-3">
					<input
						id="apiTokenName"
						type="text"
						className="form-control"
						maxLength={100}
						required
						placeholder={intl.formatMessage({ id: "column.name" })}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
					<label htmlFor="apiTokenName">
						<T id="column.name" />
					</label>
				</div>
				<div className="form-floating mb-3">
					<select
						id="apiTokenExpiry"
						className="form-select"
						value={expiresInDays}
						onChange={(e) => setExpiresInDays(Number(e.target.value))}
					>
						{EXPIRY_DAYS.map((d) => (
							<option key={d} value={d}>
								{intl.formatMessage({ id: "api-token.days" }, { days: d })}
							</option>
						))}
					</select>
					<label htmlFor="apiTokenExpiry">
						<T id="column.expires" />
					</label>
				</div>
				<h4>
					<T id="api-token.scopes" />
				</h4>
				<p className="text-secondary">
					<T id="api-token.scopes-help" />
				</p>
				<label className="form-check">
					<input
						type="checkbox"
						className="form-check-input"
						checked={readAll}
						onChange={(e) => setReadAll(e.target.checked)}
					/>
					<span className="form-check-label">
						<T id="api-token.scope.read" />
					</span>
				</label>
				<label className="form-check mb-3">
					<input
						type="checkbox"
						className="form-check-input"
						checked={mcp}
						onChange={(e) => setMcp(e.target.checked)}
					/>
					<span className="form-check-label">
						<T id="api-token.scope.mcp" />
					</span>
				</label>
				{API_TOKEN_SECTIONS.map((section) => (
					<div className="row mb-2 align-items-center" key={section}>
						<div className="col-6">
							<T id={SECTION_LABELS[section]} />
						</div>
						<div className="col-6">
							<select
								className="form-select form-select-sm"
								value={levels[section]}
								aria-label={intl.formatMessage({ id: SECTION_LABELS[section] })}
								onChange={(e) => setLevels({ ...levels, [section]: e.target.value as Level })}
							>
								<option value="none">{intl.formatMessage({ id: "api-token.level.none" })}</option>
								<option value="read">{intl.formatMessage({ id: "api-token.level.read" })}</option>
								<option value="write">{intl.formatMessage({ id: "api-token.level.write" })}</option>
							</select>
						</div>
					</div>
				))}
			</Modal.Body>
			<Modal.Footer>
				<Button onClick={remove} disabled={isSubmitting}>
					<T id="cancel" />
				</Button>
				<Button
					actionType="primary"
					className="ms-auto"
					isLoading={isSubmitting}
					disabled={isSubmitting || !name.trim() || !scopes.length}
					onClick={onSubmit}
				>
					<T id="api-token.create" />
				</Button>
			</Modal.Footer>
		</Modal>
	);
});

export { showApiTokenModal };
