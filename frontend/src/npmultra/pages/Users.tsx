import { IconEdit, IconKey, IconLogin2, IconPlus, IconPower, IconShield, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import cn from "classnames";
import { useState } from "react";
import { deleteUser, toggleUser, type User } from "src/api/backend";
import { HasPermission } from "src/components";
import { useAuthState } from "src/context";
import { useUser, useUsers } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal, showPermissionsModal, showSetPasswordModal, showUserModal } from "src/modals";
import { ADMIN, VIEW } from "src/modules/Permissions";
import { showError, showObjectSuccess } from "src/notifications";
import { useFormatDate } from "../components/cells";
import { DataTable, Empty, ListHeader, NameCell, type RowAction } from "../components/List";

export function Initial({ name, accent }: { name?: string; accent?: boolean }) {
	return (
		<span
			className={cn("npmu-tile-icon fw-bold", { "npmu-active": accent })}
			style={{ color: accent ? "#fff" : undefined }}
		>
			{(name || "?").charAt(0).toUpperCase()}
		</span>
	);
}

function UsersPage() {
	const queryClient = useQueryClient();
	const formatDate = useFormatDate();
	const { loginAs } = useAuthState();
	const [search, setSearch] = useState("");
	const { data, isLoading, error } = useUsers(["permissions"]);
	const { data: me } = useUser("me");

	const rows = (data || []).filter(
		(u) => !search || u.name.toLowerCase().includes(search) || u.email.toLowerCase().includes(search),
	);

	const toggle = async (u: User) => {
		await toggleUser(u.id, u.isDisabled);
		queryClient.invalidateQueries({ queryKey: ["users"] });
		queryClient.invalidateQueries({ queryKey: ["user", u.id] });
		showObjectSuccess("user", u.isDisabled ? "enabled" : "disabled");
	};

	const signInAs = async (u: User) => {
		try {
			await loginAs(u.id);
		} catch (err: any) {
			showError(err.message);
		}
	};

	const remove = (u: User) =>
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: "user" }} />,
			onConfirm: async () => {
				await deleteUser(u.id);
				showObjectSuccess("user", "deleted");
			},
			invalidations: [["users"], ["user", u.id]],
			children: <T id="object.delete.content" tData={{ object: "user" }} />,
		});

	const actions = (u: User): RowAction[] => [
		{ label: <T id="action.edit" />, icon: <IconEdit size={16} />, onClick: () => showUserModal(u.id) },
		...(u.id !== me?.id
			? [
					{
						label: <T id="action.permissions" />,
						icon: <IconShield size={16} />,
						onClick: () => showPermissionsModal(u.id),
					},
					{
						label: <T id="user.set-password" />,
						icon: <IconKey size={16} />,
						onClick: () => showSetPasswordModal(u.id),
					},
					{
						label: <T id={u.isDisabled ? "action.enable" : "action.disable"} />,
						icon: <IconPower size={16} />,
						onClick: () => toggle(u),
					},
					{
						label: <T id="user.login-as" data={{ name: u.name }} />,
						icon: <IconLogin2 size={16} />,
						disabled: u.isDisabled,
						onClick: () => signInAs(u),
					},
					{ divider: true, label: null },
					{
						label: <T id="action.delete" />,
						icon: <IconTrash size={16} />,
						danger: true,
						onClick: () => remove(u),
					},
				]
			: []),
	];

	return (
		<div>
			<ListHeader
				title="users"
				count={data?.length}
				searchPlaceholder={intl.formatMessage(
					{ id: "npmultra.search" },
					{ objects: intl.formatMessage({ id: "users" }) },
				)}
				onSearch={setSearch}
			>
				<button type="button" className="btn btn-primary" onClick={() => showUserModal("new")}>
					<IconPlus size={16} className="me-1" />
					<T id="object.add" tData={{ object: "user" }} />
				</button>
			</ListHeader>
			<DataTable
				rows={rows}
				rowKey={(u) => u.id}
				isLoading={isLoading}
				error={error}
				actions={actions}
				empty={<Empty objects="users" filtered={!!search} />}
				columns={[
					{
						header: <T id="column.name" />,
						cell: (u) => (
							<NameCell
								icon={<Initial name={u.name} accent={u.roles.includes("admin")} />}
								primary={
									<span className={cn({ "text-secondary": u.isDisabled })}>
										{u.name}
										{u.isDisabled ? (
											<span className="npmu-badge npmu-badge-grey ms-2">
												<T id="disabled" />
											</span>
										) : null}
									</span>
								}
								secondary={u.email}
							/>
						),
					},
					{
						header: <T id="column.roles" />,
						cell: (u) =>
							u.roles.includes("admin") ? (
								<span className="npmu-badge npmu-badge-orange">
									<T id="role.admin" />
								</span>
							) : (
								<span className="npmu-badge npmu-badge-grey">
									<T id="role.standard-user" />
								</span>
							),
					},
					{
						header: <T id="npmultra.column.created" />,
						cell: (u) => <span className="text-secondary">{formatDate(u.createdOn)}</span>,
					},
				]}
			/>
		</div>
	);
}

export default function Users() {
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<UsersPage />
		</HasPermission>
	);
}
