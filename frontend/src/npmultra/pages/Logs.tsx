import { IconDownload, IconRefresh, IconWorld } from "@tabler/icons-react";
import cn from "classnames";
import { useEffect, useMemo, useRef, useState } from "react";
import Alert from "react-bootstrap/Alert";
import type { LogChannel, LogHostType, LogSourceType } from "src/api/backend";
import { HasPermission, Loading } from "src/components";
import { useLogSources, useLogTail } from "src/hooks";
import { intl, T } from "src/locale";
import { ADMIN, VIEW } from "src/modules/Permissions";
import { ListHeader } from "../components/List";
import styles from "./Logs.module.css";

// Same sources and options as the upstream viewer (src/pages/Logs/LogViewer.tsx), laid out after the design
const LINES_OPTIONS = [100, 200, 500, 1000];
const LEVEL_OPTIONS = ["INFO", "WARN", "ERROR", "DEBUG", "SUCCESS", "FATAL", "COMPLETE"];
const SEARCH_DEBOUNCE_MS = 300;
const AUTO_SCROLL_THRESHOLD_PX = 40;

const HOST_TYPES: { type: LogHostType; labelId: string }[] = [
	{ type: "proxy", labelId: "proxy-hosts" },
	{ type: "redirection", labelId: "redirection-hosts" },
	{ type: "dead", labelId: "dead-hosts" },
	{ type: "stream", labelId: "streams" },
];

interface Selection {
	type: LogSourceType;
	hostType?: LogHostType;
	hostId?: number;
}

const encodeSelection = (s: Selection) => (s.type === "host" ? `host:${s.hostType}:${s.hostId}` : s.type);

const decodeSelection = (value: string): Selection => {
	if (value === "system" || value === "letsencrypt") {
		return { type: value };
	}
	const [, hostType, hostId] = value.split(":");
	return { type: "host", hostType: hostType as LogHostType, hostId: Number(hostId) };
};

const formatBytes = (bytes: number) => {
	if (bytes < 1024) return `${bytes} B`;
	const units = ["KB", "MB", "GB"];
	let value = bytes / 1024;
	let i = 0;
	while (value >= 1024 && i < units.length - 1) {
		value /= 1024;
		i++;
	}
	return `${value.toFixed(1)} ${units[i]}`;
};

// Access lines are coloured by status code, other logs by level, as in the design
const ACCESS_STATUS = /" (\d{3}) \d+ /;
const LEVEL = /\b(ERROR|FATAL|WARN|SUCCESS|COMPLETE|DEBUG)\b/;

const lineClass = (line: string) => {
	const status = line.match(ACCESS_STATUS)?.[1];
	if (status) {
		if (status >= "500") return "text-danger";
		if (status >= "400") return "text-warning";
		return undefined;
	}
	switch (line.match(LEVEL)?.[1]) {
		case "ERROR":
		case "FATAL":
			return "text-danger";
		case "WARN":
			return "text-warning";
		case "SUCCESS":
		case "COMPLETE":
			return "text-success";
		case "DEBUG":
			return "text-secondary";
		default:
			return undefined;
	}
};

function Lines({ lines }: { lines: string[] }) {
	const ref = useRef<HTMLPreElement>(null);
	const stick = useRef(true);

	// biome-ignore lint/correctness/useExhaustiveDependencies: lines is a re-scroll trigger, not read in the body
	useEffect(() => {
		if (ref.current && stick.current) {
			ref.current.scrollTop = ref.current.scrollHeight;
		}
	}, [lines]);

	if (!lines.length) {
		return (
			<div className={cn(styles.box, "text-secondary")}>
				<T id="logs.empty" />
			</div>
		);
	}
	return (
		<pre
			ref={ref}
			className={styles.box}
			onScroll={() => {
				const el = ref.current;
				if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < AUTO_SCROLL_THRESHOLD_PX;
			}}
		>
			{lines.map((line, i) => (
				<span key={i} className={cn(styles.line, lineClass(line))}>
					{line}
				</span>
			))}
		</pre>
	);
}

function LogsPage() {
	const sources = useLogSources();
	const [selection, setSelection] = useState<Selection>({ type: "system" });
	const [channel, setChannel] = useState<LogChannel>("access");
	const [level, setLevel] = useState("");
	const [lines, setLines] = useState(LINES_OPTIONS[1]);
	const [live, setLive] = useState(true);
	const [searchInput, setSearchInput] = useState("");
	const [search, setSearch] = useState("");

	useEffect(() => {
		const handle = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(handle);
	}, [searchInput]);

	const tail = useLogTail({
		type: selection.type,
		hostType: selection.hostType,
		hostId: selection.hostId,
		channel: selection.type === "host" ? channel : undefined,
		lines,
		level: selection.type === "system" && level ? level : undefined,
		search: search || undefined,
		live,
	});

	const hostGroups = useMemo(
		() =>
			sources.data
				? HOST_TYPES.map(({ type, labelId }) => ({
						type,
						labelId,
						options: sources.data.hosts[type] || [],
					})).filter((g) => g.options.length > 0)
				: [],
		[sources.data],
	);

	const download = () => {
		const blob = new Blob([(tail.data?.lines || []).join("\n")], { type: "text/plain" });
		const url = window.URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `${encodeSelection(selection).replace(/:/g, "-")}.log`;
		a.click();
		window.URL.revokeObjectURL(url);
	};

	return (
		<div>
			<ListHeader title="logs">
				<div className="input-group input-group-flat w-auto">
					<span className="input-group-text">
						<IconWorld size={14} />
					</span>
					<select
						className={cn("form-select", styles.select)}
						aria-label={intl.formatMessage({ id: "npmultra.logs.source" })}
						value={encodeSelection(selection)}
						onChange={(e) => {
							setSelection(decodeSelection(e.target.value));
							setChannel("access");
						}}
					>
						<option value="system">{intl.formatMessage({ id: "logs.source.system" })}</option>
						<option value="letsencrypt">{intl.formatMessage({ id: "lets-encrypt" })}</option>
						{hostGroups.map((g) => (
							<optgroup key={g.type} label={intl.formatMessage({ id: g.labelId })}>
								{g.options.map((o) => (
									<option key={o.id} value={`host:${g.type}:${o.id}`}>
										{o.label}
									</option>
								))}
							</optgroup>
						))}
					</select>
				</div>
				{selection.type === "host" ? (
					<div className="npmu-segmented" role="tablist">
						{(["access", "error"] as LogChannel[]).map((c) => (
							<button
								key={c}
								type="button"
								role="tab"
								aria-selected={channel === c}
								onClick={() => setChannel(c)}
							>
								<T id={`logs.channel.${c}`} />
							</button>
						))}
					</div>
				) : (
					<select
						className={cn("form-select", styles.select)}
						aria-label={intl.formatMessage({ id: "logs.level.all" })}
						value={level}
						onChange={(e) => setLevel(e.target.value)}
					>
						<option value="">{intl.formatMessage({ id: "logs.level.all" })}</option>
						{LEVEL_OPTIONS.map((l) => (
							<option key={l} value={l}>
								{l}
							</option>
						))}
					</select>
				)}
				<button type="button" className="btn" disabled={!tail.data?.lines.length} onClick={download}>
					<IconDownload size={16} className="me-1" />
					<T id="logs.download" />
				</button>
			</ListHeader>

			{tail.isError ? <Alert variant="danger">{tail.error?.message || "Unknown error"}</Alert> : null}
			{tail.data?.truncated ? (
				<Alert variant="warning">
					<T id="logs.truncated-warning" />
				</Alert>
			) : null}

			<div className="card">
				{sources.isLoading || (tail.isLoading && !tail.data) ? (
					<div className="card-body">
						<Loading noLogo />
					</div>
				) : (
					<Lines lines={tail.data?.lines || []} />
				)}
			</div>

			<div className={styles.footer}>
				<button type="button" className={styles.live} onClick={() => setLive((v) => !v)}>
					<span className={cn("npmu-dot", live ? "npmu-dot-live" : "npmu-dot-off")} />
					<T id={live ? "logs.live" : "logs.paused"} />
				</button>
				{typeof tail.data?.size === "number" ? <span>· {formatBytes(tail.data.size)}</span> : null}
				<button
					type="button"
					className="btn btn-sm btn-icon"
					aria-label={intl.formatMessage({ id: "logs.refresh" })}
					onClick={() => tail.refetch()}
				>
					<IconRefresh size={14} />
				</button>
				<div className="ms-auto d-flex gap-2">
					<input
						type="search"
						className="form-control"
						placeholder={intl.formatMessage({ id: "logs.search-placeholder" })}
						value={searchInput}
						onChange={(e) => setSearchInput(e.target.value)}
					/>
					<select
						className="form-select"
						aria-label={intl.formatMessage({ id: "npmultra.logs.lines" })}
						value={lines}
						onChange={(e) => setLines(Number(e.target.value))}
					>
						{LINES_OPTIONS.map((n) => (
							<option key={n} value={n}>
								{n}
							</option>
						))}
					</select>
				</div>
			</div>
		</div>
	);
}

export default function Logs() {
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<LogsPage />
		</HasPermission>
	);
}
