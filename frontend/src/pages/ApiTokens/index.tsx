import { useState } from "react";
import Alert from "react-bootstrap/Alert";
import { revokeApiToken } from "src/api/backend";
import { Button, LoadingPage } from "src/components";
import { useLocaleState } from "src/context";
import { useApiTokens, useUser } from "src/hooks";
import { formatDateTime, T } from "src/locale";
import { showApiTokenModal, showDeleteConfirmModal } from "src/modals";

const stateColor: Record<string, string> = {
	active: "bg-green-lt",
	expired: "bg-yellow-lt",
	revoked: "bg-red-lt",
};

const ApiTokens = () => {
	const { locale } = useLocaleState();
	const { data: currentUser } = useUser("me");
	const isAdmin = !!currentUser?.roles.includes("admin");
	const [all, setAll] = useState(false);
	const { isLoading, isError, error, data } = useApiTokens(all && isAdmin);

	if (isLoading) {
		return <LoadingPage />;
	}

	if (isError) {
		return <Alert variant="danger">{error?.message || "Unknown error"}</Alert>;
	}

	const onRevoke = (id: number, name: string) => {
		showDeleteConfirmModal({
			tTitle: "api-token.revoke",
			onConfirm: async () => {
				await revokeApiToken(id);
			},
			invalidations: [["api-tokens"]],
			children: <T id="api-token.revoke-confirm" data={{ name }} />,
		});
	};

	return (
		<div className="card mt-4">
			<div className="card-status-top bg-azure" />
			<div className="card-table">
				<div className="card-header">
					<div className="row w-full">
						<div className="col">
							<h2 className="mt-1 mb-0">
								<T id="api-tokens" />
							</h2>
						</div>
						<div className="col-md-auto col-sm-12">
							<div className="ms-auto d-flex flex-wrap btn-list align-items-center">
								{isAdmin ? (
									<label className="form-check form-switch mb-0 me-3">
										<input
											type="checkbox"
											className="form-check-input"
											checked={all}
											onChange={(e) => setAll(e.target.checked)}
										/>
										<span className="form-check-label">
											<T id="api-token.all-users" />
										</span>
									</label>
								) : null}
								<Button size="sm" className="btn-azure" onClick={showApiTokenModal}>
									<T id="api-token.create" />
								</Button>
							</div>
						</div>
					</div>
				</div>
				<div className="table-responsive">
					<table className="table table-vcenter card-table">
						<thead>
							<tr>
								<th>
									<T id="column.name" />
								</th>
								<th>
									<T id="api-token" />
								</th>
								<th>
									<T id="api-token.scopes" />
								</th>
								<th>
									<T id="column.expires" />
								</th>
								<th>
									<T id="api-token.last-used" />
								</th>
								<th>
									<T id="column.status" />
								</th>
								<th className="w-1" />
							</tr>
						</thead>
						<tbody>
							{!data?.length ? (
								<tr>
									<td colSpan={7} className="text-center text-secondary">
										<T id="api-token.none" />
									</td>
								</tr>
							) : null}
							{data?.map((token) => (
								<tr key={token.id}>
									<td>
										{token.name}
										{all && token.user ? (
											<div className="text-secondary small">{token.user.email}</div>
										) : null}
									</td>
									<td>
										<code>{token.prefix}_…</code>
									</td>
									<td>
										{token.scopes.map((s) => (
											<span key={s} className="badge me-1">
												{s}
											</span>
										))}
									</td>
									<td>{formatDateTime(token.expiresOn, locale)}</td>
									<td>
										{token.lastUsedOn ? (
											formatDateTime(token.lastUsedOn, locale)
										) : (
											<T id="api-token.never" />
										)}
									</td>
									<td>
										<span className={`badge ${stateColor[token.state]}`}>
											<T id={`api-token.state.${token.state}`} />
										</span>
									</td>
									<td className="text-end">
										{token.state === "active" ? (
											<Button
												size="sm"
												className="btn-red"
												onClick={() => onRevoke(token.id, token.name)}
											>
												<T id="api-token.revoke" />
											</Button>
										) : null}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	);
};

export default ApiTokens;
