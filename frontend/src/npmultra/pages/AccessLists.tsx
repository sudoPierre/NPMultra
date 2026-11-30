import { IconEdit, IconPlus, IconShieldCheck, IconTrash, IconUsers } from "@tabler/icons-react";
import { useState } from "react";
import { type AccessList, deleteAccessList } from "src/api/backend";
import { useAccessLists } from "src/hooks";
import { intl, T } from "src/locale";
import { showAccessListModal, showDeleteConfirmModal } from "src/modals";
import { ACCESS_LISTS, MANAGE } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import lock from "../assets/lock.svg";
import { Tile, useCan, useFormatDate } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction } from "../components/List";

export default function AccessLists() {
	const can = useCan();
	const formatDate = useFormatDate();
	const manage = can(ACCESS_LISTS, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useAccessLists(["owner", "items", "clients"]);

	const rows = (data || []).filter((a) => !search || a.name.toLowerCase().includes(search));

	const remove = (a: AccessList) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "access-list" }} />,
			onConfirm: async () => {
				await deleteAccessList(a.id as number);
				showObjectSuccess("access-list", "deleted");
			},
			invalidations: [["access-lists"], ["access-list", a.id]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "access-list" }} />
					<div className="mt-2 fw-bold text-break">{a.name}</div>
				</>
			),
		});

	const actions = (a: AccessList): RowAction[] => [
		{
			label: <T id="action.edit" />,
			icon: <IconEdit size={16} />,
			onClick: () => showAccessListModal(a.id as number),
		},
		...(manage
			? [
					{ divider: true, label: null },
					{
						label: <T id="action.delete" />,
						icon: <IconTrash size={16} />,
						danger: true,
						onClick: () => remove(a),
					},
				]
			: []),
	];

	return (
		<div>
			<ListHeader
				title="access-lists"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "access-lists" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? (
					<button type="button" className="btn btn-primary" onClick={() => showAccessListModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "access-list" }} />
					</button>
				) : null}
			</ListHeader>
			<DataTable
				rows={rows}
				rowKey={(a) => a.id as number}
				isLoading={isLoading}
				error={error}
				actions={actions}
				empty={
					<Empty
						objects="access-lists"
						filtered={!!search}
						onNew={manage ? () => showAccessListModal("new") : undefined}
					/>
				}
				columns={[
					{
						header: <T id="column.name" />,
						cell: (a) => (
							<NameCell
								icon={<Tile src={lock} />}
								primary={a.name}
								secondary={
									a.createdOn ? (
										<T id="created-on" data={{ date: formatDate(a.createdOn) }} />
									) : undefined
								}
							/>
						),
					},
					{
						header: <T id="column.authorization" />,
						cell: (a) =>
							a.items?.length ? (
								<span className="d-inline-flex align-items-center gap-1 text-secondary">
									<IconUsers size={14} />
									<T id="access-list.auth-count" data={{ count: a.items.length }} />
								</span>
							) : (
								<span className="text-secondary">
									<T id="public" />
								</span>
							),
					},
					{
						header: <T id="column.access" />,
						cell: (a) => (
							<span className="d-inline-flex align-items-center gap-1 text-secondary">
								<IconShieldCheck size={14} />
								<T id="access-list.access-count" data={{ count: a.clients?.length || 0 }} />
							</span>
						),
					},
					{
						header: <T id="column.satisfy" />,
						cell: (a) => (
							<span className="text-secondary">
								<T id={a.satisfyAny ? "column.satisfy-any" : "column.satisfy-all"} />
							</span>
						),
					},
					{
						header: <T id="proxy-hosts" />,
						cell: (a) => <span className="fw-semibold">{a.proxyHostCount ?? 0}</span>,
					},
				]}
			/>
		</div>
	);
}
