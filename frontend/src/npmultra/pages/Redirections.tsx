import { IconEdit, IconPlus, IconPower, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { deleteRedirectionHost, type RedirectionHost, toggleRedirectionHost } from "src/api/backend";
import { useRedirectionHosts } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal, showRedirectionHostModal } from "src/modals";
import { MANAGE, REDIRECTION_HOSTS } from "src/modules/Permissions";
import { showObjectSuccess } from "src/notifications";
import shuffle from "../assets/shuffle.svg";
import { CertCell, DomainLink, DomainLinks, Tile, useCan } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction, Status } from "../components/List";

export default function Redirections() {
	const queryClient = useQueryClient();
	const can = useCan();
	const manage = can(REDIRECTION_HOSTS, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useRedirectionHosts(["owner", "certificate"]);

	const rows = (data || []).filter(
		(h) =>
			!search ||
			h.domainNames.some((d) => d.toLowerCase().includes(search)) ||
			h.forwardDomainName.toLowerCase().includes(search),
	);

	const toggle = async (h: RedirectionHost) => {
		await toggleRedirectionHost(h.id, !h.enabled);
		queryClient.invalidateQueries({ queryKey: ["redirection-hosts"] });
		queryClient.invalidateQueries({ queryKey: ["redirection-host", h.id] });
		showObjectSuccess("redirection-host", h.enabled ? "disabled" : "enabled");
	};

	const remove = (h: RedirectionHost) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "redirection-host" }} />,
			onConfirm: async () => {
				await deleteRedirectionHost(h.id);
				showObjectSuccess("redirection-host", "deleted");
			},
			invalidations: [["redirection-hosts"], ["redirection-host", h.id], ["host-report"]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "redirection-host" }} />
					<div className="mt-2 fw-bold text-break">{h.domainNames.join(", ")}</div>
				</>
			),
		});

	const actions = (h: RedirectionHost): RowAction[] => [
		{ label: <T id="action.edit" />, icon: <IconEdit size={16} />, onClick: () => showRedirectionHostModal(h.id) },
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
				title="redirection-hosts"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "redirection-hosts" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? (
					<button type="button" className="btn btn-primary" onClick={() => showRedirectionHostModal("new")}>
						<IconPlus size={16} className="me-1" />
						<T id="object.add" tData={{ object: "redirection-host" }} />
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
						objects="redirection-hosts"
						filtered={!!search}
						onNew={manage ? () => showRedirectionHostModal("new") : undefined}
					/>
				}
				columns={[
					{
						header: <T id="column.source" />,
						cell: (h) => (
							<NameCell
								icon={<Tile src={shuffle} />}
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
						header: <T id="column.http-code" />,
						cell: (h) => <span className="npmu-mono">{h.forwardHttpCode}</span>,
					},
					{
						header: <T id="column.scheme" />,
						cell: (h) => (
							<span className="text-secondary">
								{h.forwardScheme === "$scheme" ? "auto" : h.forwardScheme}
							</span>
						),
					},
					{
						header: <T id="column.destination" />,
						cell: (h) => <span className="npmu-mono text-secondary">{h.forwardDomainName}</span>,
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
