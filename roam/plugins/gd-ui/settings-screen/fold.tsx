import { ExpandMoreIcon } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useState } from "react";
import styles from "./screen.module.css";

/** A head that unfolds what is under it in place. The body is made at the first opening. */
export function Fold({
	open,
	onToggle,
	head,
	children,
	data,
}: {
	readonly open: boolean;
	readonly onToggle: () => void;
	readonly head: ReactNode;
	readonly children: ReactNode;
	readonly data: Readonly<Record<`data-${string}`, string>>;
}) {
	const [made, setMade] = useState(open);
	if (open && !made) setMade(true);
	const id = useId();
	return (
		<div className={styles.fold} data-open={open ? "" : undefined} {...data}>
			<button aria-controls={id} aria-expanded={open} className={styles.foldHead} onClick={onToggle} type="button">
				{head}
				<span className={styles.chevron}>
					<ExpandMoreIcon />
				</span>
			</button>
			<div className={styles.panel} id={id} inert={!open}>
				<div className={styles.clip}>{made ? children : null}</div>
			</div>
		</div>
	);
}
