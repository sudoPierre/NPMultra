import { IconEdit, IconFileText, IconPlus, IconPower, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { deleteProxyHost, type ProxyHost, toggleProxyHost } from "src/api/backend";
import { useProxyHosts } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal, showHostLogsModal, showProxyHostModal } from "src/modals";
import { MANAGE, PROXY_HOSTS } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import globe from "../assets/globe.svg";
import { CertCell, DomainLink, DomainLinks, Tile, useCan } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction, Status } from "../components/List";

export default function ProxyHosts() {
	const queryClient = useQueryClient();
	const can = useCan();
	const manage = can(PROXY_HOSTS, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useProxyHosts(["owner", "access_list", "certificate"]);

	const rows = (data || []).filter(
		(h) =>
			!search ||
			h.domainNames.some((d) => d.toLowerCase().includes(search)) ||
			h.forwardHost.toLowerCase().includes(search) ||
			`${h.forwardPort}`.includes(search),
	);

	const toggle = async (h: ProxyHost) => {
		await toggleProxyHost(h.id, !h.enabled);
		queryClient.invalidateQueries({ queryKey: ["proxy-hosts"] });
		queryClient.invalidateQueries({ queryKey: ["proxy-host", h.id] });
		showObjectSuccess("proxy-host", h.enabled ? "disabled" : "enabled");
	};

	const remove = (h: ProxyHost) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "proxy-host" }} />,
			onConfirm: async () => {
				await deleteProxyHost(h.id);
				showObjectSuccess("proxy-host", "deleted");
			},
			invalidations: [["proxy-hosts"], ["proxy-host", h.id], ["host-report"]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "proxy-host" }} />
					<div className="mt-2 fw-bold text-break">{h.domainNames.join(", ")}</div>
				</>
			),
		});

	const actions = (h: ProxyHost): RowAction[] => [
		{ label: <T id="action.edit" />, icon: <IconEdit size={16} />, onClick: () => showProxyHostModal(h.id) },
		...(manage
			? [
					{
						label: <T id="action.logs" />,
						icon: <IconFileText size={16} />,
						onClick: () => showHostLogsModal(h.id),
					},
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
				title="proxy-hosts"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "proxy-hosts" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? (
					<button type="button" className="btn btn-primary" onClick={() => showProxyHostModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "proxy-host" }} />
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
						objects="proxy-hosts"
						filtered={!!search}
						onNew={manage ? () => showProxyHostModal("new") : undefined}
					/>
				}
				columns={[
					{
						header: <T id="column.source" />,
						cell: (h) => (
							<NameCell
								icon={<Tile src={globe} />}
								primary={<DomainLink domain={h.domainNames[0]} https={h.certificateId > 0} />}
								secondary={
									h.domainNames.length > 1 ? (
										<DomainLinks domains={h.domainNames.slice(1)} https={h.certificateId > 0} />
									) : undefined
								}
							/>
						),
					},
					{
						header: <T id="column.destination" />,
						cell: (h) => (
							<span className="npmu-mono text-secondary">
								{h.forwardScheme}://{h.forwardHost}:{h.forwardPort}
							</span>
						),
					},
					{ header: <T id="column.ssl" />, cell: (h) => <CertCell certificate={h.certificate} /> },
					{
						header: <T id="column.access" />,
						cell: (h) =>
							h.accessList ? (
								<span className="text-orange">{h.accessList.name}</span>
							) : (
								<span className="text-secondary">
									<T id="public" />
								</span>
							),
					},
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
