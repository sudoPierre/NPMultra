import { IconChevronDown, IconClock, IconDownload, IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import cn from "classnames";
import { useState } from "react";
import { type Certificate, deleteCertificate, downloadCertificate } from "src/api/backend";
import { useCertificates } from "src/hooks";
import { intl, T } from "src/locale";
import {
	showCustomCertificateModal,
	showDeleteConfirmModal,
	showDNSCertificateModal,
	showHTTPCertificateModal,
	showRenewCertificateModal,
} from "src/modals";
import { CERTIFICATES, MANAGE } from "src/modules/Permissions";
import { showError, showObjectSuccess } from "src/notifications";
import shield from "../assets/shield.svg";
import { CertCell, Tile, useCan, useFormatDate } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction } from "../components/List";
import { daysUntil, EXPIRY_WARNING_DAYS } from "../helpers";

export default function Certificates() {
	const can = useCan();
	const formatDate = useFormatDate();
	const manage = can(CERTIFICATES, MANAGE);
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useCertificates([
		"owner",
		"dead_hosts",
		"proxy_hosts",
		"redirection_hosts",
		"streams",
	]);

	const rows = (data || []).filter(
		(c) =>
			!search ||
			c.domainNames.some((d) => d.toLowerCase().includes(search)) ||
			c.niceName.toLowerCase().includes(search),
	);

	const remove = (c: Certificate) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "certificate" }} />,
			onConfirm: async () => {
				await deleteCertificate(c.id);
				showObjectSuccess("certificate", "deleted");
			},
			invalidations: [["certificates"], ["certificate", c.id]],
			children: (
				<>
					<T id="object.delete.content" tData={{ object: "certificate" }} />
					<div className="mt-2 fw-bold text-break">{c.niceName || c.domainNames.join(", ")}</div>
				</>
			),
		});

	const download = async (c: Certificate) => {
		try {
			await downloadCertificate(c.id);
		} catch (err: any) {
			showError(err.message);
		}
	};

	const actions = (c: Certificate): RowAction[] =>
		manage
			? [
					...(c.provider === "letsencrypt"
						? [
								{
									label: <T id="action.renew" />,
									icon: <IconRefresh size={16} />,
									onClick: () => showRenewCertificateModal(c.id),
								},
							]
						: []),
					{ label: <T id="action.download" />, icon: <IconDownload size={16} />, onClick: () => download(c) },
					{ divider: true, label: null },
					{
						label: <T id="action.delete" />,
						icon: <IconTrash size={16} />,
						danger: true,
						onClick: () => remove(c),
					},
				]
			: [];

	const addMenu = (
		<div className="dropdown">
			<button type="button" className="btn btn-primary" data-bs-toggle="dropdown">
				<IconPlus size={16} className="me-1" />
				<T id="object.add" tData={{ object: "certificate" }} />
				<IconChevronDown size={14} className="ms-1" />
			</button>
			<div className="dropdown-menu dropdown-menu-end">
				<button type="button" className="dropdown-item" onClick={() => showHTTPCertificateModal()}>
					<T id="lets-encrypt-via-http" />
				</button>
				<button type="button" className="dropdown-item" onClick={() => showDNSCertificateModal()}>
					<T id="lets-encrypt-via-dns" />
				</button>
				<div className="dropdown-divider" />
				<button type="button" className="dropdown-item" onClick={() => showCustomCertificateModal()}>
					<T id="certificates.custom" />
				</button>
			</div>
		</div>
	);

	return (
		<div>
			<ListHeader
				title="certificates"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "certificates" }) },
				)}
				onSearch={setSearch}
			>
				{manage ? addMenu : null}
			</ListHeader>
			<DataTable
				rows={rows}
				rowKey={(c) => c.id}
				isLoading={isLoading}
				error={error}
				actions={manage ? actions : undefined}
				empty={<Empty objects="certificates" filtered={!!search} />}
				columns={[
					{
						header: <T id="column.name" />,
						cell: (c) => (
							<NameCell
								icon={<Tile src={shield} />}
								primary={c.niceName || c.domainNames[0]}
								secondary={c.domainNames.join(", ")}
							/>
						),
					},
					{
						header: <T id="column.provider" />,
						cell: (c) => <CertCell certificate={{ ...c, expiresOn: "" }} />,
					},
					{
						header: <T id="column.expires" />,
						cell: (c) => {
							if (!c.expiresOn) return <span className="text-secondary">—</span>;
							const days = daysUntil(c.expiresOn);
							const warn = days <= EXPIRY_WARNING_DAYS;
							return (
								<span
									className={cn("d-inline-flex align-items-center gap-1", {
										"text-secondary": !warn,
										"text-warning": warn && days >= 0,
										"text-danger": days < 0,
									})}
								>
									<IconClock size={14} />
									{formatDate(c.expiresOn)}
									{warn && days >= 0 ? (
										<>
											{" · "}
											<T id="npmultra.in-days" data={{ days }} />
										</>
									) : null}
								</span>
							);
						},
					},
				]}
			/>
		</div>
	);
}
