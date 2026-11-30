import { IconEye } from "@tabler/icons-react";
import { useState } from "react";
import type { AuditLog as Event } from "src/api/backend";
import { getEventValue, HasPermission } from "src/components";
import { useAuditLogs } from "src/hooks";
import { intl, T } from "src/locale";
import { showEventDetailsModal } from "src/modals";
import { ADMIN, VIEW } from "src/modules/Permissions";
import mcp from "../assets/mcp.svg";
import { useFormatDate } from "../components/cells";
import { DataTable, ListHeader, NameCell } from "../components/List";
import { MaskIcon } from "../ui";
import { Initial } from "./Users";

const ACTION_COLOR: Record<string, string> = {
	created: "#22c55e",
	enabled: "#22c55e",
	renewed: "#22c55e",
	deleted: "#ef4444",
	revoked: "#ef4444",
	disabled: "#ef4444",
};

function Source({ event }: { event: Event }) {
	const token = event.meta?.apiToken;
	if (event.meta?.mcpTool) {
		return (
			<span className="d-inline-flex align-items-center gap-1 text-orange">
				<MaskIcon src={mcp} color="currentColor" size={14} />
				MCP · {token?.name}
			</span>
		);
	}
	if (token) {
		return <span className="text-orange">API · {token.name}</span>;
	}
	return (
		<span className="text-secondary">
			<T id="npmultra.source.web" />
		</span>
	);
}

function AuditLogPage() {
	const formatDate = useFormatDate();
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useAuditLogs(["user"]);

	const rows = (data || []).filter(
		(e) =>
			!search ||
			`${getEventValue(e)}`.toLowerCase().includes(search) ||
			e.objectType.includes(search) ||
			(e.user?.name || "").toLowerCase().includes(search),
	);

	return (
		<div>
			<ListHeader
				title="auditlogs"
				searchPlaceholder={intl.formatMessage({ id: "npmultra.search-events" })}
				onSearch={setSearch}
			/>
			<DataTable
				rows={rows}
				rowKey={(e) => e.id}
				isLoading={isLoading}
				error={error}
				empty={<T id={search ? "empty-search" : "npmultra.no-events"} />}
				columns={[
					{
						header: <T id="column.event" />,
						cell: (e) => (
							<NameCell
								icon={<Initial name={e.user?.name} accent={e.user?.roles?.includes("admin")} />}
								primary={
									<span>
										<span>{e.user?.name}</span>{" "}
										<span style={{ color: ACTION_COLOR[e.action] || "#f59e0b" }}>
											<T id={`object.event.${e.action}`} tData={{ object: e.objectType }} />
										</span>{" "}
										<span className="fw-semibold">{getEventValue(e)}</span>
									</span>
								}
							/>
						),
					},
					{
						header: <T id="npmultra.column.object" />,
						cell: (e) => (
							<span className="text-secondary">
								<T id={e.objectType} />
							</span>
						),
					},
					{ header: <T id="npmultra.column.source" />, cell: (e) => <Source event={e} /> },
					{
						header: <T id="npmultra.column.date" />,
						cell: (e) => (
							<span className="text-secondary text-nowrap">{formatDate(e.createdOn, true)}</span>
						),
					},
					{
						header: null,
						className: "w-1",
						cell: (e) => (
							<button
								type="button"
								className="btn btn-sm btn-icon"
								aria-label={intl.formatMessage({ id: "action.view-details" })}
								onClick={() => showEventDetailsModal(e.id)}
							>
								<IconEye size={16} />
							</button>
						),
					},
				]}
			/>
		</div>
	);
}

export default function AuditLog() {
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<AuditLogPage />
		</HasPermission>
	);
}
