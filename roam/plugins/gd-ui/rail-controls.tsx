import { IconButton, type IconButtonProps, Sidebar, Tooltip } from "@earendil-works/elanor-react";
import { DockToRightIcon, homePath, PiMark, useLinkHref, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactElement, ReactNode } from "react";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";

type Side = "top" | "bottom" | "inline-end";

export function Tip({
	text,
	side,
	children,
}: {
	readonly text: ReactNode;
	readonly side: Side;
	readonly children: ReactElement;
}) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={children} />
			<Tooltip.Portal>
				<Tooltip.Positioner side={side}>
					<Tooltip.Popup data-coding-tip="">{text}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

export function RailButton({
	label,
	tip = label,
	side,
	children,
	...props
}: Omit<IconButtonProps, "children" | "density"> & {
	readonly label: string;
	readonly tip?: string;
	readonly side: Side;
	readonly children: ReactNode;
}) {
	return (
		<Tip side={side} text={tip}>
			<IconButton aria-label={label} density="compact" hierarchy="tertiary" {...props}>
				{children}
			</IconButton>
		</Tip>
	);
}

export function HomeMark({ side }: { readonly side: Side }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<Tip side={side} text={t("home")}>
			<a aria-label={t("home")} className={styles.mark} data-coding-pi-mark="" href={href(homePath([]))}>
				<PiMark size={18} />
			</a>
		</Tip>
	);
}

/** The button is at the top of the open sidebar, for a finger behind its gear, and at the foot of the collapsed one: the focus follows it. */
function focusShown() {
	for (const button of document.querySelectorAll<HTMLElement>("[data-coding-rail-collapse], [data-gd-rail-more]"))
		if (button.checkVisibility()) button.focus({ preventScroll: true });
}

export function Collapse({ collapsed }: { readonly collapsed: boolean }) {
	const { t } = useMessages(messages);
	return (
		<Sidebar.Trigger
			aria-expanded={!collapsed}
			aria-label={t(collapsed ? "expand" : "collapse")}
			// biome-ignore lint/a11y/useValidAriaValues: a disclosure says aria-expanded; Elanor's own toggle state would say it twice.
			aria-pressed={undefined}
			className={styles.collapse}
			data-coding-rail-collapse=""
			onClick={() => requestAnimationFrame(focusShown)}
		>
			<DockToRightIcon aria-hidden="true" />
		</Sidebar.Trigger>
	);
}
