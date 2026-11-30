import { IconKey, IconLock, IconLogout, IconShieldLock, IconUser } from "@tabler/icons-react";
import cn from "classnames";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthState, useLocaleState } from "src/context";
import { useCertificates, useHostReport, useTheme, useUser } from "src/hooks";
import { changeLocale, localeOptions, T } from "src/locale";
import { showChangePasswordModal, showTwoFactorModal, showUserModal } from "src/modals";
import {
	ACCESS_LISTS,
	ADMIN,
	CERTIFICATES,
	DEAD_HOSTS,
	hasPermission,
	PROXY_HOSTS,
	REDIRECTION_HOSTS,
	type Section,
	STREAMS,
	VIEW,
} from "src/modules/Permissions";
import ban from "./assets/ban.svg";
import book from "./assets/book.svg";
import down from "./assets/down.svg";
import file from "./assets/file.svg";
import gear from "./assets/gear.svg";
import globe from "./assets/globe.svg";
import home from "./assets/home.svg";
import lock from "./assets/lock.svg";
import mcp from "./assets/mcp.svg";
import shield from "./assets/shield.svg";
import shuffle from "./assets/shuffle.svg";
import signal from "./assets/signal.svg";
import sun from "./assets/sun.svg";
import users from "./assets/users.svg";
import zap from "./assets/zap.svg";
import { Brand } from "./Brand";
import { expiringSoon } from "./helpers";
import styles from "./Sidebar.module.css";

interface Item {
	to: string;
	label: string;
	icon: string;
	section?: Section | typeof ADMIN;
	count?: number;
	badge?: { text: React.ReactNode; tone: "orange" | "yellow" };
}

interface Props {
	onNavigate?: () => void;
}

export function Sidebar({ onNavigate }: Props) {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const { data: me } = useUser("me");
	const { logout } = useAuthState();
	const { locale, setLocale } = useLocaleState();
	const { theme, toggleTheme } = useTheme();
	const { data: report } = useHostReport();
	const canSeeCerts = hasPermission(CERTIFICATES, VIEW, me?.permissions, me?.roles);
	const { data: certificates } = useCertificates(undefined, { enabled: canSeeCerts });
	const expiring = (certificates || []).filter((c) => expiringSoon(c.expiresOn)).length;

	const groups: { label?: string; items: Item[] }[] = [
		{ items: [{ to: "/", label: "dashboard", icon: home }] },
		{
			label: "hosts",
			items: [
				{ to: "/nginx/proxy", label: "proxy-hosts", icon: zap, section: PROXY_HOSTS, count: report?.proxy },
				{
					to: "/nginx/redirection",
					label: "redirection-hosts",
					icon: shuffle,
					section: REDIRECTION_HOSTS,
					count: report?.redirection,
				},
				{ to: "/nginx/stream", label: "streams", icon: signal, section: STREAMS, count: report?.stream },
				{ to: "/nginx/404", label: "dead-hosts", icon: ban, section: DEAD_HOSTS, count: report?.dead },
			],
		},
		{
			label: "npmultra.nav.security",
			items: [
				{ to: "/access", label: "access-lists", icon: lock, section: ACCESS_LISTS },
				{
					to: "/certificates",
					label: "certificates",
					icon: shield,
					section: CERTIFICATES,
					badge: expiring ? { text: expiring, tone: "yellow" } : undefined,
				},
			],
		},
		{
			label: "npmultra.nav.manage",
			items: [
				{
					to: "/mcp",
					label: "npmultra.mcp-server",
					icon: mcp,
					section: ADMIN,
					badge: { text: <T id="npmultra.new" />, tone: "orange" },
				},
				{ to: "/users", label: "users", icon: users, section: ADMIN },
				{ to: "/audit-log", label: "auditlogs", icon: book, section: ADMIN },
				{ to: "/logs", label: "logs", icon: file, section: ADMIN },
				{ to: "/settings", label: "settings", icon: gear, section: ADMIN },
			],
		},
	];

	const visible = (item: Item) => !item.section || hasPermission(item.section, VIEW, me?.permissions, me?.roles);
	const isActive = (to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to));
	const go = (to: string) => {
		navigate(to);
		onNavigate?.();
	};

	return (
		<nav className={styles.sidebar}>
			<a
				href="/"
				className={styles.logo}
				onClick={(e) => {
					e.preventDefault();
					go("/");
				}}
			>
				<Brand />
			</a>

			<div className={styles.nav}>
				{groups.map((group, gi) => {
					const items = group.items.filter(visible);
					if (!items.length) return null;
					return (
						<div key={group.label || gi} className={styles.group}>
							{group.label ? (
								<div className={cn("npmu-section-label", styles.groupLabel)}>
									<T id={group.label} />
								</div>
							) : null}
							{items.map((item) => (
								<a
									key={item.to}
									href={item.to}
									className={cn(styles.item, { [styles.active]: isActive(item.to) })}
									aria-current={isActive(item.to) ? "page" : undefined}
									onClick={(e) => {
										e.preventDefault();
										go(item.to);
									}}
								>
									<span className={cn("npmu-tile-icon", { "npmu-active": isActive(item.to) })}>
										<img src={item.icon} width={16} height={16} alt="" />
									</span>
									<span className={styles.label}>
										<T id={item.label} />
									</span>
									{item.badge ? (
										<span className={cn("npmu-badge", `npmu-badge-${item.badge.tone}`)}>
											{item.badge.text}
										</span>
									) : typeof item.count === "number" ? (
										<span className={styles.count}>{item.count}</span>
									) : null}
								</a>
							))}
						</div>
					);
				})}
			</div>

			<div className={styles.footer}>
				<div className={cn("dropup", styles.userWrap)}>
					<button type="button" className={styles.user} data-bs-toggle="dropdown" aria-expanded="false">
						<span className={styles.avatar}>{(me?.nickname || me?.name || "?").charAt(0).toUpperCase()}</span>
						<span className={styles.userName}>{me?.nickname || me?.name}</span>
						<img src={down} width={16} height={16} alt="" className={styles.chevron} />
					</button>
					<div className="dropdown-menu">
						<div className={styles.menuHeader}>
							<div className="fw-semibold">{me?.name}</div>
							<div className="small text-secondary text-truncate">{me?.email}</div>
						</div>
						<div className="dropdown-divider" />
						<a
							href="?"
							className="dropdown-item"
							onClick={(e) => {
								e.preventDefault();
								showUserModal("me");
							}}
						>
							<IconUser width={18} />
							<T id="user.edit-profile" />
						</a>
						<a
							href="?"
							className="dropdown-item"
							onClick={(e) => {
								e.preventDefault();
								showChangePasswordModal("me");
							}}
						>
							<IconLock width={18} />
							<T id="user.change-password" />
						</a>
						<a
							href="?"
							className="dropdown-item"
							onClick={(e) => {
								e.preventDefault();
								showTwoFactorModal("me");
							}}
						>
							<IconShieldLock width={18} />
							<T id="user.two-factor" />
						</a>
						<a
							href="/api-tokens"
							className="dropdown-item"
							onClick={(e) => {
								e.preventDefault();
								go("/api-tokens");
							}}
						>
							<IconKey width={18} />
							<T id="api-tokens" />
						</a>
						<div className="dropdown-divider" />
						<a
							href="?"
							className="dropdown-item text-danger"
							onClick={(e) => {
								e.preventDefault();
								logout();
							}}
						>
							<IconLogout width={18} />
							<T id="user.logout" />
						</a>
					</div>
				</div>

				<div className="dropup">
					<button
						type="button"
						className={styles.iconButton}
						data-bs-toggle="dropdown"
						aria-expanded="false"
						aria-label="Language"
					>
						<img src={globe} width={16} height={16} alt="" />
					</button>
					<div className={cn("dropdown-menu dropdown-menu-end", styles.localeMenu)}>
						{localeOptions.map((item: any) => (
							<a
								className={cn("dropdown-item", { active: item[0] === locale })}
								href={`/locale/${item[0]}`}
								key={`locale-${item[0]}`}
								onClick={(e) => {
									e.preventDefault();
									changeLocale(item[0]);
									setLocale(item[0]);
									location.reload();
								}}
							>
								<T id={`locale-${item[1]}`} />
							</a>
						))}
					</div>
				</div>

				<button
					type="button"
					className={styles.iconButton}
					onClick={toggleTheme}
					aria-label={theme === "dark" ? "Enable light mode" : "Enable dark mode"}
				>
					<img src={sun} width={16} height={16} alt="" />
				</button>
			</div>
		</nav>
	);
}
