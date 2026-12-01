import { IconEdit, IconPlus, IconPower, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type DeadHost, deleteDeadHost, toggleDeadHost } from "src/api/backend";
import { useDeadHosts } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeadHostModal, showDeleteConfirmModal } from "src/modals";
import { DEAD_HOSTS, MANAGE } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import ban from "../assets/ban.svg";
import { CertCell, DomainLink, DomainLinks, Tile, useCan, useFormatDate } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction, Status } from "../components/List";

export default function DeadHosts() {
	const queryClient = useQueryClient();
	const can = useCan();
	const formatDate = useFormatDate();
	const manage = can(DEAD_HOSTS, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useDeadHosts(["owner", "certificate"]);

	const rows = (data || []).filter((h) => !search || h.domainNames.some((d) => d.toLowerCase().includes(search)));

	const toggle = async (h: DeadHost) => {
		await toggleDeadHost(h.id, !h.enabled);
		queryClient.invalidateQueries({ queryKey: ["dead-hosts"] });
		queryClient.invalidateQueries({ queryKey: ["dead-host", h.id] });
		showObjectSuccess("dead-host", h.enabled ? "disabled" : "enabled");
	};

	const remove = (h: DeadHost) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "dead-host" }} />,
			onConfirm: async () => {
				await deleteDeadHost(h.id);
				showObjectSuccess("dead-host", "deleted");
			},
			invalidations: [["dead-hosts"], ["dead-host", h.id], ["host-report"]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "dead-host" }} />
					<div className="mt-2 fw-bold text-break">{h.domainNames.join(", ")}</div>
				</>
			),
		});

	const actions = (h: DeadHost): RowAction[] => [
		{ label: <T id="action.edit" />, icon: <IconEdit size={16} />, onClick: () => showDeadHostModal(h.id) },
		...(manage
			? [
					{
						label: <T id={h.enabled ? "action.disable" : "action.enable"} />,
						icon: <IconPower size={16} />,
						onClick: () => toggle(h),
					},
					{ divider: true, label: null },
					{
						label: <T id="action.delete" />,
						icon: <IconTrash size={16} />,
						danger: true,
						onClick: () => remove(h),
					},
				]
			: []),
	];

	return (
		<div>
			<ListHeader
				title="dead-hosts"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "dead-hosts" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? (
					<button type="button" className="btn btn-primary" onClick={() => showDeadHostModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "dead-host" }} />
					</button>
				) : null}
			</ListHeader>
			<DataTable
				rows={rows}
				rowKey={(h) => h.id}
				isLoading={isLoading}
				error={error}
				actions={actions}
				empty={
					<Empty
						objects="dead-hosts"
						filtered={!!search}
						onNew={manage ? () => showDeadHostModal("new") : undefined}
					/>
				}
				columns={[
					{
						header: <T id="column.source" />,
						cell: (h) => (
							<NameCell
								icon={<Tile src={ban} />}
								primary={<DomainLink domain={h.domainNames[0]} https={h.certificateId > 0} />}
								secondary={
									h.domainNames.length > 1 ? (
										<DomainLinks domains={h.domainNames.slice(1)} https={h.certificateId > 0} />
									) : (
										<T id="created-on" data={{ date: formatDate(h.createdOn) }} />
									)
								}
							/>
						),
					},
					{ header: <T id="column.ssl" />, cell: (h) => <CertCell certificate={h.certificate} /> },
					{
						header: <T id="column.status" />,
						cell: (h) => (
							<Status
								enabled={h.enabled}
								online={h.meta?.nginxOnline !== false}
								error={h.meta?.nginxErr}
							/>
						),
					},
				]}
			/>
		</div>
	);
}
