import cn from "classnames";
import { useHealth } from "src/hooks";
import logo from "./assets/logo.svg";
import styles from "./Brand.module.css";

interface Props {
	size?: "md" | "lg";
	showVersion?: boolean;
}

export function Wordmark({ className }: { className?: string }) {
	return (
		<span className={cn(styles.wordmark, className)}>
			NPM<span className={styles.ultra}>ultra</span>
		</span>
	);
}

export function Brand({ size = "md", showVersion = true }: Props) {
	const health = useHealth();
	const v = health.data?.version;

	if (size === "lg") {
		return (
			<div className={styles.stacked}>
				<img src={logo} width={36} height={36} alt="" className={styles.bigLogo} />
				<Wordmark className={styles.bigWordmark} />
			</div>
		);
	}

	return (
		<div className={styles.brand}>
			<img src={logo} width={36} height={36} alt="" />
			<div className={styles.text}>
				<Wordmark />
				{showVersion ? (
					<div className={styles.meta}>
						{v ? <span>{`v${v.major}.${v.minor}.${v.revision}`}</span> : null}
						<span className="npmu-badge npmu-badge-orange">MCP</span>
					</div>
				) : null}
			</div>
		</div>
	);
}
