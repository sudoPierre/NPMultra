import { IconDownload, IconPencil } from "@tabler/icons-react";
import { useState } from "react";
import Modal from "react-bootstrap/Modal";
import { HasPermission } from "src/components";
import { useSetting } from "src/hooks";
import { intl, T } from "src/locale";
import { ADMIN, VIEW } from "src/modules/Permissions";
import DefaultSite from "src/pages/Settings/DefaultSite";
import NpmplusImport from "src/pages/Settings/NpmplusImport";
import globe from "../assets/globe.svg";
import { Tile } from "../components/cells";
import { DataTable, ListHeader, NameCell } from "../components/List";

type Panel = "default-site" | "npmplus-import";

interface Row {
	id: Panel;
	icon: React.ReactNode;
	title: string;
	description: string;
	value?: React.ReactNode;
}

function SettingsPage() {
	const { data: defaultSite } = useSetting("default-site");
	// "/settings#npmplus-import" opens a given panel
	const [panel, setPanel] = useState<Panel | null>(() => {
		const hash = window.location.hash.slice(1);
		return hash === "default-site" || hash === "npmplus-import" ? hash : null;
	});

	const rows: Row[] = [
		{
			id: "default-site",
			icon: <Tile src={globe} />,
			title: "settings.default-site",
			description: "settings.default-site.description",
			value: defaultSite ? (
				<span className="fw-semibold">
					<T id={`settings.default-site.${defaultSite.value}`} />
				</span>
			) : null,
		},
		{
			id: "npmplus-import",
			icon: (
				<Tile>
					<IconDownload size={16} />
				</Tile>
			),
			title: "npmplus-import.title",
			description: "npmultra.settings.import-description",
		},
	];

	return (
		<div>
			<ListHeader title="settings" />
			<DataTable
				rows={rows}
				rowKey={(r) => r.id}
				columns={[
					{
						header: <T id="column.name" />,
						cell: (r) => (
							<NameCell
								icon={r.icon}
								primary={<T id={r.title} />}
								secondary={
									<span className="text-wrap">{intl.formatMessage({ id: r.description })}</span>
								}
							/>
						),
					},
					{ header: <T id="npmultra.column.value" />, cell: (r) => r.value },
					{
						header: null,
						className: "text-end w-1",
						cell: (r) =>
							r.id === "default-site" ? (
								<button
									type="button"
									className="btn btn-sm btn-icon"
									aria-label={intl.formatMessage({ id: "action.edit" })}
									onClick={() => setPanel(r.id)}
								>
									<IconPencil size={16} />
								</button>
							) : (
								<button type="button" className="btn btn-sm text-nowrap" onClick={() => setPanel(r.id)}>
									<IconDownload size={16} className="me-1" />
									<T id="npmultra.import" />
								</button>
							),
					},
				]}
			/>
			<Modal show={!!panel} onHide={() => setPanel(null)} size={panel === "npmplus-import" ? "lg" : undefined}>
				<Modal.Header closeButton>
					{/* The import panel carries its own title */}
					{panel === "default-site" ? (
						<Modal.Title>
							<T id="settings.default-site" />
						</Modal.Title>
					) : null}
				</Modal.Header>
				{/* The upstream panels are card sections: the wrapper gives them their spacing */}
				<div className="card border-0 bg-transparent shadow-none">
					{panel === "default-site" ? <DefaultSite /> : null}
					{panel === "npmplus-import" ? <NpmplusImport /> : null}
				</div>
			</Modal>
		</div>
	);
}

export default function Settings() {
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<SettingsPage />
		</HasPermission>
	);
}
