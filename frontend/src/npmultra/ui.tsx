import { IconCheck, IconCopy } from "@tabler/icons-react";
import cn from "classnames";
import { useState } from "react";
import { intl } from "src/locale";
import { copyText } from "./clipboard";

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
	const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
	const copied = state === "copied";
	const text = intl.formatMessage({
		id: state === "copied" ? "api-token.copied" : state === "failed" ? "npmultra.copy-failed" : "api-token.copy",
	});
	return (
		<button
			type="button"
			className={cn(
				"btn btn-sm",
				{ "btn-icon": !label, "npmu-copied": copied, "text-danger": state === "failed" },
				className,
			)}
			aria-label={text}
			title={text}
			onClick={async () => {
				setState((await copyText(value)) ? "copied" : "failed");
				setTimeout(() => setState("idle"), 2000);
			}}
		>
			{copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
			{label ? <span className="ms-1">{text}</span> : null}
		</button>
	);
}
