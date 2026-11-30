import { IconMenu2 } from "@tabler/icons-react";
import cn from "classnames";
import { type ReactNode, useState } from "react";
import { Brand } from "./Brand";
import styles from "./Shell.module.css";
import { Sidebar } from "./Sidebar";

interface Props {
	children: ReactNode;
}

export function Shell({ children }: Props) {
	const [open, setOpen] = useState(false);

	return (
		<div className={cn(styles.shell, { [styles.open]: open })}>
			<div className={styles.topbar}>
				<Brand showVersion={false} />
				<button type="button" className="btn btn-icon" aria-label="Menu" onClick={() => setOpen(true)}>
					<IconMenu2 width={20} />
				</button>
			</div>
			<button type="button" className={styles.backdrop} aria-label="Close menu" onClick={() => setOpen(false)} />
			<aside className={styles.aside}>
				<Sidebar onNavigate={() => setOpen(false)} />
			</aside>
			<main className={styles.main}>{children}</main>
		</div>
	);
}
