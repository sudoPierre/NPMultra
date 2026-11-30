const DAY = 24 * 60 * 60 * 1000;

// Certificates are renewed within 30 days of expiry: past this point, one needs attention
export const EXPIRY_WARNING_DAYS = 14;

export const daysUntil = (date: string) => Math.floor((new Date(date).getTime() - Date.now()) / DAY);

export const expiringSoon = (date?: string) => !!date && daysUntil(date) <= EXPIRY_WARNING_DAYS;

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	["day", DAY],
	["hour", 60 * 60 * 1000],
	["minute", 60 * 1000],
];

/**
 * "5 min ago", in the UI language
 */
export const timeAgo = (date: string | null | undefined, locale?: string) => {
	if (!date) return null;
	const diff = new Date(date).getTime() - Date.now();
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
	for (const [unit, ms] of UNITS) {
		if (Math.abs(diff) >= ms) {
			return rtf.format(Math.round(diff / ms), unit);
		}
	}
	return rtf.format(0, "minute");
};

/**
 * What the MCP server actually uses: an environment variable wins over the saved setting
 */
export const effectiveMcp = (setting?: { value: any; meta?: Record<string, any> }) => {
	const env = setting?.meta?.environment || {};
	return {
		enabled: "enabled" in env ? env.enabled === true : setting?.value === "enabled",
		readOnly: "readOnly" in env ? env.readOnly === true : setting?.meta?.readOnly === true,
		hosts: (("allowedHosts" in env ? env.allowedHosts : setting?.meta?.allowedHosts) || []) as string[],
		env,
	};
};

export const mcpUrl = () => `${window.location.origin}/api/mcp`;
