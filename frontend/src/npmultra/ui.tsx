import { IconCheck, IconCopy } from "@tabler/icons-react";
import cn from "classnames";
import { useState } from "react";
import { intl } from "src/locale";

/**
 * One of the NPMultra icons, painted in a given colour (the SVG is used as a mask)
 */
export function MaskIcon({ src, color, size = 18 }: { src: string; color: string; size?: number }) {
	return (
		<span
			aria-hidden
			style={{
				display: "inline-block",
				width: size,
				height: size,
				backgroundColor: color,
				WebkitMask: `url("${src}") center / contain no-repeat`,
				mask: `url("${src}") center / contain no-repeat`,
			}}
		/>
	);
}

export function CopyButton({ value, label, className }: { value: string; label?: boolean; className?: string }) {
	const [copied, setCopied] = useState(false);
	const text = intl.formatMessage({ id: copied ? "api-token.copied" : "api-token.copy" });
	return (
		<button
			type="button"
			className={cn("btn btn-sm", { "btn-icon": !label, "npmu-copied": copied }, className)}
			aria-label={text}
			title={text}
			onClick={async () => {
				await navigator.clipboard?.writeText(value);
				setCopied(true);
				setTimeout(() => setCopied(false), 2000);
			}}
		>
			{copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
			{label ? <span className="ms-1">{text}</span> : null}
		</button>
	);
}
