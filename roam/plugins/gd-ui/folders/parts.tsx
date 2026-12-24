// The small controls the folder dialogs, menu rows and clone notices share.
import { Button, Checkbox, IconButton } from "@earendil-works/elanor-react";
import { CheckIcon } from "@earendil-works/pi-roam/v1/web";
import type { ComponentProps, ReactNode } from "react";
import { Tip } from "../rail-controls.tsx";
import styles from "./folders.module.css";
import panel from "./panel.module.css";

export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

/** A clone's progress: a ring that fills once. `unknown`: it turns. */
export function Ring({
	overall,
	stalled,
	unknown,
}: {
	readonly overall: number;
	readonly stalled?: boolean;
	readonly unknown?: boolean;
}) {
	return (
		<svg
			aria-hidden="true"
			className={styles.ring}
			data-stalled={stalled ? "" : undefined}
			data-unknown={unknown ? "" : undefined}
			style={{ "--done": unknown ? 0.25 : overall } as never}
			viewBox="0 0 16 16"
		>
			<circle cx="8" cy="8" r="6.5" />
			<circle cx="8" cy="8" pathLength="100" r="6.5" />
		</svg>
	);
}

export const Spinner = () => <span aria-hidden="true" className={panel.spinner} />;

/** A square button of one icon, named by its tip. */
export function Tool({
	label,
	children,
	onClick,
}: {
	readonly label: string;
	readonly children: ReactNode;
	readonly onClick: () => void;
}) {
	return (
		<Tip side="bottom" text={label}>
			<IconButton aria-label={label} className={panel.tool} hierarchy="tertiary" onClick={onClick}>
				{children}
			</IconButton>
		</Tip>
	);
}

/** A button with no fill; `main` stands filled, `outlined` with a hairline. */
export const Act = ({
	main,
	outlined,
	className,
	...props
}: ComponentProps<"button"> & { readonly main?: boolean; readonly outlined?: boolean }) => (
	<button
		className={cx(styles.act, className)}
		data-main={main ? "" : undefined}
		data-outlined={outlined ? "" : undefined}
		type="button"
		{...props}
	/>
);

/** The dialog's one main button. */
export const Solid = ({ busy, ...props }: ComponentProps<typeof Button> & { readonly busy?: boolean }) => (
	<Button
		className={styles.solid}
		data-gd-solid=""
		density="compact"
		iconStart={busy ? <Spinner /> : undefined}
		{...props}
	/>
);

/** Too long, a path loses the middle: what is before its last folder. */
export function Path({ path, quiet }: { readonly path: string; readonly quiet?: boolean }) {
	const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
	return (
		<span className={styles.path} data-quiet={quiet ? "" : undefined} title={path}>
			<span>{path.slice(0, at)}</span>
			<b>{path.slice(at)}</b>
		</span>
	);
}

export function Check({
	label,
	checked,
	disabled,
	tabIndex,
	onChange,
}: {
	readonly label: string;
	readonly checked: boolean;
	readonly disabled?: boolean;
	readonly tabIndex?: number;
	readonly onChange: (on: boolean) => void;
}) {
	return (
		<Checkbox.Root
			aria-label={label}
			checked={checked}
			className={panel.check}
			data-commits-check="file"
			disabled={disabled ?? false}
			onCheckedChange={onChange}
			tabIndex={tabIndex}
		>
			<Checkbox.Indicator keepMounted>
				<CheckIcon />
			</Checkbox.Indicator>
		</Checkbox.Root>
	);
}
