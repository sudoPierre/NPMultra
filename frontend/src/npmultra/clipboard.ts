/**
 * Copies text, and says whether it worked.
 *
 * navigator.clipboard only exists on secure pages (HTTPS or localhost). The admin UI is often
 * opened over plain HTTP on a LAN address, so the older execCommand("copy") on a hidden
 * textarea is used when it is missing or refused.
 */
export async function copyText(text: string): Promise<boolean> {
	if (window.isSecureContext && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Refused (permissions, focus): try the fallback below
		}
	}
	const area = document.createElement("textarea");
	area.value = text;
	area.setAttribute("readonly", "");
	area.style.position = "fixed";
	area.style.top = "0";
	area.style.left = "0";
	area.style.opacity = "0";
	// Inside an open modal, focus is trapped in the dialog: the textarea has to live there
	const host = (document.activeElement?.closest(".modal") as HTMLElement | null) || document.body;
	host.appendChild(area);
	const focused = document.activeElement as HTMLElement | null;
	area.select();
	area.setSelectionRange(0, text.length);
	let ok = false;
	try {
		ok = document.execCommand("copy");
	} catch {
		ok = false;
	}
	host.removeChild(area);
	focused?.focus();
	return ok;
}
