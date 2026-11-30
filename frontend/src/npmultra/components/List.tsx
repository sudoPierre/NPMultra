import { IconDotsVertical, IconSearch } from "@tabler/icons-react";
import cn from "classnames";
import type { ReactNode } from "react";
import { Loading } from "src/components";
import { intl, T } from "src/locale";
import styles from "./List.module.css";

interface HeaderProps {
	title: string;
	count?: number;
	searchPlaceholder?: string;
	onSearch?: (value: string) => void;
	children?: ReactNode;
}

/**
 * Page title with its count, a search box and the page's main actions, as in the design
 */
export function ListHeader({ title, count, searchPlaceholder, onSearch, children }: HeaderProps) {
	return (
		<div className={styles.header}>
			<h1 className={styles.title}>
				<T id={title} />
				{typeof count === "number" ? <span className={styles.count}>{count}</span> : null}
			</h1>
			<div className={styles.tools}>
				{onSearch ? (
					<div className={cn("input-group input-group-flat", styles.search)}>
						<span className="input-group-text">
							<IconSearch size={14} />
						</span>
						<input
							type="text"
							className="form-control"
							autoComplete="off"
							placeholder={searchPlaceholder}
							onChange={(e) => onSearch(e.target.value.toLowerCase().trim())}
						/>
					</div>
				) : null}
				{children}
			</div>
		</div>
	);
}

export interface RowAction {
	label: ReactNode;
	icon?: ReactNode;
	onClick?: () => void;
	danger?: boolean;
	disabled?: boolean;
	divider?: boolean;
}

export interface Column<T> {
	header: ReactNode;
	cell: (row: T) => ReactNode;
	className?: string;
}

interface TableProps<T> {
	columns: Column<T>[];
	rows: T[] | undefined;
	rowKey: (row: T) => string | number;
	isLoading?: boolean;
	error?: Error | null;
	actions?: (row: T) => RowAction[];
	empty?: ReactNode;
}

function RowMenu({ items }: { items: RowAction[] }) {
	if (!items.length) return null;
	return (
		<div className="dropdown">
			<button
				type="button"
				className="btn btn-sm btn-icon"
				data-bs-toggle="dropdown"
				data-bs-boundary="viewport"
				aria-label={intl.formatMessage({ id: "npmultra.column.actions" })}
			>
				<IconDotsVertical size={16} />
			</button>
			<div className="dropdown-menu dropdown-menu-end">
				{items.map((item, i) =>
					item.divider ? (
						<div key={i} className="dropdown-divider" />
					) : (
						<button
							key={i}
							type="button"
							className={cn("dropdown-item", { "text-danger": item.danger })}
							disabled={item.disabled}
							onClick={item.onClick}
						>
							{item.icon}
							{item.label}
						</button>
					),
				)}
			</div>
		</div>
	);
}

/**
 * The design's list card: a plain table, a name column with an icon tile, a menu at the end of each row
 */
export function DataTable<T>({ columns, rows, rowKey, isLoading, error, actions, empty }: TableProps<T>) {
	if (error) {
		return <div className="alert alert-danger">{error.message}</div>;
	}
	return (
		<div className="card">
			<div className="table-responsive">
				<table className={cn("table table-vcenter card-table", styles.table)}>
					<thead>
						<tr>
							{columns.map((c, i) => (
								<th key={i} className={c.className}>
									{c.header}
								</th>
							))}
							{actions ? <th className={styles.actionsCell} /> : null}
						</tr>
					</thead>
					<tbody>
						{isLoading ? (
							<tr>
								<td colSpan={columns.length + 1} className={styles.empty}>
									<Loading noLogo />
								</td>
							</tr>
						) : rows?.length ? (
							rows.map((row) => (
								<tr key={rowKey(row)}>
									{columns.map((c, i) => (
										<td key={i} className={c.className}>
											{c.cell(row)}
										</td>
									))}
									{actions ? (
										<td className={styles.actionsCell}>
											<RowMenu items={actions(row)} />
										</td>
									) : null}
								</tr>
							))
						) : (
							<tr>
								<td colSpan={columns.length + 1} className={cn(styles.empty, "text-secondary")}>
									{empty}
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
		</div>
	);
}

export function NameCell({
	icon,
	primary,
	secondary,
	mono,
}: {
	icon: ReactNode;
	primary: ReactNode;
	secondary?: ReactNode;
	mono?: boolean;
}) {
	return (
		<div className={styles.name}>
			{icon}
			<div className={styles.nameText}>
				<div className={cn(styles.primary, { "npmu-mono": mono })}>{primary}</div>
				{secondary ? <div className={styles.secondary}>{secondary}</div> : null}
			</div>
		</div>
	);
}

export function Status({ enabled, online = true, error }: { enabled: boolean; online?: boolean; error?: string }) {
	const state = !enabled ? "disabled" : online ? "online" : "offline";
	return (
		<span className="d-inline-flex align-items-center gap-2" title={error}>
			<span
				className={cn("npmu-dot", { "npmu-dot-off": state === "disabled" })}
				style={state === "offline" ? { background: "#ef4444" } : undefined}
			/>
			<T id={state} />
		</span>
	);
}

/**
 * Empty state: the upstream wording, and the add button when the user may create
 */
export function Empty({ objects, onNew, filtered }: { objects: string; onNew?: () => void; filtered?: boolean }) {
	if (filtered) {
		return <T id="empty-search" />;
	}
	return (
		<>
			<div className="fw-semibold text-body mb-1">
				<T id="object.empty" tData={{ objects }} />
			</div>
			{onNew ? (
				<button type="button" className="btn btn-primary mt-2" onClick={onNew}>
					<T id="object.add" tData={{ object: objects.replace(/s$/, "") }} />
				</button>
			) : null}
		</>
	);
}
