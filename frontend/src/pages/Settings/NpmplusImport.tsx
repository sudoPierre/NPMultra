import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import Alert from "react-bootstrap/Alert";
import {
	applyNpmplusImport,
	discardNpmplusImport,
	type NpmplusImportReport,
	type NpmplusImportStrategy,
	simulateNpmplusImport,
	uploadNpmplusImport,
} from "src/api/backend";
import { Button } from "src/components";
import { T } from "src/locale";

const TYPES = ["user", "access_list", "certificate", "proxy_host", "redirection_host", "dead_host", "stream"] as const;

const actionColor: Record<string, string> = {
	create: "bg-green-lt",
	rename: "bg-azure-lt",
	replace: "bg-orange-lt",
	skip: "bg-secondary-lt",
};

export default function NpmplusImport() {
	const queryClient = useQueryClient();
	const [file, setFile] = useState<File | null>(null);
	const [strategy, setStrategy] = useState<NpmplusImportStrategy>("skip");
	const [report, setReport] = useState<NpmplusImportReport | null>(null);
	const [confirmed, setConfirmed] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const run = async (fn: () => Promise<NpmplusImportReport | null>) => {
		setBusy(true);
		setError(null);
		try {
			setReport(await fn());
		} catch (err: any) {
			setError(err?.message || "Error");
		} finally {
			setBusy(false);
		}
	};

	const onSimulate = () =>
		run(async () => {
			if (report && !report.applied) {
				return simulateNpmplusImport(report.id, strategy);
			}
			const data = new FormData();
			data.append("archive", file as File);
			data.append("strategy", strategy);
			return uploadNpmplusImport(data);
		});

	const onApply = () =>
		run(async () => {
			const result = await applyNpmplusImport((report as NpmplusImportReport).id, strategy);
			setConfirmed(false);
			await queryClient.invalidateQueries();
			return result;
		});

	const onDiscard = () =>
		run(async () => {
			if (report && !report.applied) {
				await discardNpmplusImport(report.id);
			}
			setFile(null);
			setConfirmed(false);
			return null;
		});

	return (
		<div className="card-body">
			<h3 className="card-title">
				<T id="npmplus-import.title" />
			</h3>
			<p className="text-secondary">
				<T id="npmplus-import.description" />
			</p>

			{error ? <Alert variant="danger">{error}</Alert> : null}

			<div className="row g-2 align-items-end mb-3">
				{!report || report.applied ? (
					<div className="col-md-6">
						<label className="form-label" htmlFor="npmplus-archive">
							<T id="npmplus-import.archive" />
						</label>
						<input
							id="npmplus-archive"
							type="file"
							className="form-control"
							accept=".tar.gz,.tgz,application/gzip"
							onChange={(e) => {
								setFile(e.target.files?.[0] || null);
								setReport(null);
							}}
						/>
					</div>
				) : null}
				<div className="col-md-3">
					<label className="form-label" htmlFor="npmplus-strategy">
						<T id="npmplus-import.strategy" />
					</label>
					<select
						id="npmplus-strategy"
						className="form-select"
						value={strategy}
						onChange={(e) => setStrategy(e.target.value as NpmplusImportStrategy)}
					>
						{(["skip", "replace", "rename"] as const).map((s) => (
							<option key={s} value={s}>
								<T id={`npmplus-import.strategy.${s}`} />
							</option>
						))}
					</select>
				</div>
				<div className="col-md-auto">
					<Button
						className="btn-azure"
						disabled={busy || (!file && !(report && !report.applied))}
						isLoading={busy}
						onClick={onSimulate}
					>
						<T id="npmplus-import.simulate" />
					</Button>
				</div>
			</div>

			{report ? (
				<>
					<Alert variant={report.applied ? "success" : "info"}>
						{report.applied ? (
							<T id="npmplus-import.applied" data={{ backup: report.backup }} />
						) : (
							<T id="npmplus-import.simulated" />
						)}
					</Alert>

					<div className="table-responsive mb-3">
						<table className="table table-sm table-vcenter">
							<thead>
								<tr>
									<th />
									<th>
										<T id="npmplus-import.action.create" />
									</th>
									<th>
										<T id="npmplus-import.action.rename" />
									</th>
									<th>
										<T id="npmplus-import.action.replace" />
									</th>
									<th>
										<T id="npmplus-import.action.skip" />
									</th>
									<th>
										<T id="npmplus-import.disabled" />
									</th>
									<th>
										<T id="npmplus-import.degraded" />
									</th>
								</tr>
							</thead>
							<tbody>
								{TYPES.map((type) => {
									const c = report.counters[type];
									return (
										<tr key={type}>
											<td>
												<T id={`npmplus-import.type.${type}`} />
											</td>
											<td>{c.create}</td>
											<td>{c.rename}</td>
											<td>{c.replace}</td>
											<td>{c.skip}</td>
											<td>{c.disabled}</td>
											<td>{c.degraded}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>

					<div className="table-responsive mb-3">
						<table className="table table-sm table-vcenter card-table">
							<thead>
								<tr>
									<th>
										<T id="npmplus-import.column.type" />
									</th>
									<th>
										<T id="npmplus-import.column.name" />
									</th>
									<th>
										<T id="npmplus-import.column.action" />
									</th>
									<th>
										<T id="npmplus-import.column.details" />
									</th>
								</tr>
							</thead>
							<tbody>
								{report.items.map((i) => (
									<tr key={`${i.type}-${i.source_id}`}>
										<td className="text-nowrap">
											<T id={`npmplus-import.type.${i.type}`} /> #{i.source_id}
										</td>
										<td className="text-break">{i.label}</td>
										<td>
											<span className={`badge ${actionColor[i.action]}`}>
												<T id={`npmplus-import.action.${i.action}`} />
											</span>
										</td>
										<td className="small">
											{i.reason ? <div>{i.reason}</div> : null}
											{i.disabled ? (
												<div className="text-orange">
													<T
														id="npmplus-import.imported-disabled"
														data={{ reason: i.disabled }}
													/>
												</div>
											) : null}
											{i.degradations.map((d) => (
												<div key={d.option} className="text-secondary">
													{d.option}
													{d.value !== null ? ` (${d.value})` : ""}: {d.effect}
												</div>
											))}
											{i.notes.map((n) => (
												<div key={n} className="text-secondary">
													{n}
												</div>
											))}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>

					{!report.applied ? (
						<div className="d-flex flex-wrap align-items-center gap-3">
							<label className="form-check mb-0">
								<input
									type="checkbox"
									className="form-check-input"
									checked={confirmed}
									onChange={(e) => setConfirmed(e.target.checked)}
								/>
								<span className="form-check-label">
									<T id="npmplus-import.confirm" />
								</span>
							</label>
							<Button
								className="btn-red"
								disabled={busy || !confirmed || report.strategy !== strategy}
								isLoading={busy}
								onClick={onApply}
							>
								<T id="npmplus-import.apply" />
							</Button>
							<Button disabled={busy} onClick={onDiscard}>
								<T id="npmplus-import.discard" />
							</Button>
						</div>
					) : null}
				</>
			) : null}
		</div>
	);
}
