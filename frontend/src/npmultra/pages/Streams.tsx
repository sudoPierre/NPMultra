import { IconEdit, IconPlus, IconPower, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { deleteStream, type Stream, toggleStream } from "src/api/backend";
import { useStreams } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal, showStreamModal } from "src/modals";
import { MANAGE, STREAMS } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import signal from "../assets/signal.svg";
import { CertCell, Tile, useCan } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction, Status } from "../components/List";

export default function Streams() {
	const queryClient = useQueryClient();
	const can = useCan();
	const manage = can(STREAMS, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useStreams(["owner", "certificate"]);

	const rows = (data || []).filter(
		(s) =>
			!search ||
			`${s.incomingPort}`.includes(search) ||
			s.forwardingHost.toLowerCase().includes(search) ||
			`${s.forwardingPort}`.includes(search),
	);

	const toggle = async (s: Stream) => {
		await toggleStream(s.id, !s.enabled);
		queryClient.invalidateQueries({ queryKey: ["streams"] });
		queryClient.invalidateQueries({ queryKey: ["stream", s.id] });
		showObjectSuccess("stream", s.enabled ? "disabled" : "enabled");
	};

	const remove = (s: Stream) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "stream" }} />,
			onConfirm: async () => {
				await deleteStream(s.id);
				showObjectSuccess("stream", "deleted");
			},
			invalidations: [["streams"], ["stream", s.id], ["host-report"]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "stream" }} />
					<div className="mt-2 fw-bold text-break">
						{s.incomingPort} → {s.forwardingHost}:{s.forwardingPort}
					</div>
				</>
			),
		});

	const actions = (s: Stream): RowAction[] => [
		{ label: <T id="action.edit" />, icon: <IconEdit size={16} />, onClick: () => showStreamModal(s.id) },
		...(manage
			? [
					{
						label: <T id={s.enabled ? "action.disable" : "action.enable"} />,
						icon: <IconPower size={16} />,
						onClick: () => toggle(s),
					},
					{ divider: true, label: null },
					{
						label: <T id="action.delete" />,
						icon: <IconTrash size={16} />,
						danger: true,
						onClick: () => remove(s),
					},
				]
			: []),
	];

	return (
		<div>
			<ListHeader
				title="streams"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "streams" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? (
					<button type="button" className="btn btn-primary" onClick={() => showStreamModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "stream" }} />
					</button>
				) : null}
			</ListHeader>
			<DataTable
				rows={rows}
				rowKey={(s) => s.id}
				isLoading={isLoading}
				error={error}
				actions={actions}
				empty={
					<Empty
						objects="streams"
						filtered={!!search}
						onNew={manage ? () => showStreamModal("new") : undefined}
					/>
				}
				columns={[
					{
						header: <T id="column.incoming-port" />,
						cell: (s) => <NameCell icon={<Tile src={signal} />} primary={s.incomingPort} />,
					},
					{
						header: <T id="column.destination" />,
						cell: (s) => (
							<span className="npmu-mono text-secondary">
								{s.forwardingHost}:{s.forwardingPort}
							</span>
						),
					},
					{
						header: <T id="column.protocol" />,
						cell: (s) => (
							<span className="d-inline-flex gap-1">
								{s.tcpForwarding ? <span className="npmu-badge npmu-badge-grey">TCP</span> : null}
								{s.udpForwarding ? <span className="npmu-badge npmu-badge-grey">UDP</span> : null}
							</span>
						),
					},
					{
						header: <T id="column.ssl" />,
						cell: (s) => <CertCell certificate={s.certificate} none="npmultra.none" />,
					},
					{
						header: <T id="column.status" />,
						cell: (s) => (
							<Status
								enabled={s.enabled}
								online={s.meta?.nginxOnline !== false}
								error={s.meta?.nginxErr}
							/>
						),
					},
				]}
			/>
		</div>
	);
}
