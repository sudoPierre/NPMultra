import cn from "classnames";
import type { ReactNode } from "react";
import type { Certificate } from "src/api/backend";
import { useLocaleState } from "src/context";
import { useUser } from "src/hooks";
import { T } from "src/locale";
import { hasPermission, type MANAGE, type Section, type VIEW } from "src/modules/Permissions";
import lock from "../assets/lock.svg";
import shield from "../assets/shield.svg";
import { daysUntil, EXPIRY_WARNING_DAYS } from "../helpers";
import { MaskIcon } from "../ui";

export function Tile({ src, children, accent }: { src?: string; children?: ReactNode; accent?: boolean }) {
	return (
		<span className={cn("npmu-tile-icon", { "npmu-active": accent })}>
			{src ? <img src={src} width={16} height={16} alt="" /> : children}
		</span>
	);
}

/**
 * Let's Encrypt in green, custom in grey, a warning when it expires soon, "HTTP only" without one
 */
export function CertCell({ certificate, none = "http-only" }: { certificate?: Certificate; none?: string }) {
	if (!certificate) {
		return (
			<span className="text-secondary">
				<T id={none} />
			</span>
		);
	}
	const days = certificate.expiresOn ? daysUntil(certificate.expiresOn) : null;
	if (days !== null && days <= EXPIRY_WARNING_DAYS) {
		return (
			<span className={cn("d-inline-flex align-items-center gap-1", days < 0 ? "text-danger" : "text-warning")}>
				<MaskIcon src={shield} color="currentColor" size={14} />
				<T id="npmultra.expires-in" data={{ days: Math.max(days, 0) }} />
			</span>
		);
	}
	const le = certificate.provider === "letsencrypt";
	return (
		<span className={cn("d-inline-flex align-items-center gap-1", le ? "text-success" : "text-secondary")}>
			<MaskIcon src={le ? lock : shield} color="currentColor" size={14} />
			<span className={le ? "text-secondary" : undefined}>
				<T id={le ? "lets-encrypt" : "certificates.custom"} />
			</span>
		</span>
	);
}

/**
 * A host's domain, opened in a new tab: https when the host has a certificate.
 * A wildcard domain has no single address, so it stays plain text.
 */
export function DomainLink({ domain, https }: { domain: string; https?: boolean }) {
	if (!domain || domain.includes("*")) {
		return <span>{domain}</span>;
	}
	return (
		<a
			className="npmu-link"
			href={`${https ? "https" : "http"}://${domain}`}
			target="_blank"
			rel="noopener noreferrer"
		>
			{domain}
		</a>
	);
}

/**
 * The other domains of a host, each one a link
 */
export function DomainLinks({ domains, https }: { domains: string[]; https?: boolean }) {
	return (
		<>
			{domains.map((d, i) => (
				<span key={d}>
					{i ? ", " : null}
					<DomainLink domain={d} https={https} />
				</span>
			))}
		</>
	);
}

export function useCan() {
	const { data: me } = useUser("me");
	return (section: Section, perm: typeof VIEW | typeof MANAGE) =>
		hasPermission(section, perm, me?.permissions, me?.roles);
}

export function useFormatDate() {
	const { locale } = useLocaleState();
	return (date: string, withTime = false) =>
		new Intl.DateTimeFormat(locale, {
			day: "numeric",
			month: "short",
			year: "numeric",
			...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
		}).format(new Date(date));
}
