import cn from "classnames";
import { useState } from "react";
import { T } from "src/locale";
import DefaultSite from "./DefaultSite";
import Mcp from "./Mcp";
import NpmplusImport from "./NpmplusImport";

const tabs = [
	{ id: "default-site", label: "settings.default-site", Component: DefaultSite },
	{ id: "mcp", label: "settings.mcp", Component: Mcp },
	{ id: "npmplus-import", label: "npmplus-import.title", Component: NpmplusImport },
];

export default function Layout() {
	// Taken from https://preview.tabler.io/settings.html
	// Refer to that when updating this content
	// "/settings#mcp" opens a given tab
	const [tab, setTab] = useState(() => {
		const hash = window.location.hash.slice(1);
		return tabs.some((t) => t.id === hash) ? hash : tabs[0].id;
	});
	const Current = (tabs.find((t) => t.id === tab) || tabs[0]).Component;

	return (
		<div className="card mt-4">
			<div className="card-status-top bg-teal" />
			<div className="card-table">
				<div className="card-header">
					<div className="row w-full">
						<h2 className="mt-1 mb-0">
							<T id="settings" />
						</h2>
					</div>
				</div>
				<div className="row g-0">
					<div className="col-12 col-md-3 border-end">
						<div className="card-body mt-0 pt-0">
							<div className="list-group list-group-transparent">
								{tabs.map((t) => (
									<a
										key={t.id}
										href="#"
										className={cn(
											"list-group-item list-group-item-action d-flex align-items-center",
											{
												active: t.id === tab,
											},
										)}
										onClick={(e) => {
											e.preventDefault();
											setTab(t.id);
										}}
									>
										<T id={t.label} />
									</a>
								))}
							</div>
						</div>
					</div>
					<div className="col-12 col-md-9 d-flex flex-column">
						<Current />
					</div>
				</div>
			</div>
		</div>
	);
}
