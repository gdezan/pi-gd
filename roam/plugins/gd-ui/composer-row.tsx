import { createPortal } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./composer.module.css";
import { OfflineNotice } from "./continue-on.tsx";
import { CloneNotices } from "./folders/clone-notice.tsx";
import { useShows } from "./look.tsx";
import { StartRunOn } from "./run-on.tsx";
import { StepsInPlace } from "./steps-in-place.tsx";

/** The footer moves here, between Attach and Send below the draft. */
export function ComposerTray() {
	return <span className={styles.tray} data-gd-tray="" />;
}

/**
 * What gd-ui does at every message box, none of it a button in it. A part below the box: a phone has two places beside
 * Send, which the tray and one more part take, and counts a part there whether or not it draws anything.
 */
export function ComposerHold(props: ComposerButtonProps) {
	const machine = useShows("machine");
	const { session, workspace } = props.where;
	return (
		<>
			{session !== undefined ? (
				<>
					<StepsInPlace {...props} />
					<OfflineNotice where={props.where} />
				</>
			) : machine ? (
				<InStart part="[data-coding-start-places]">
					<StartRunOn workspace={workspace} />
				</InStart>
			) : null}
			<CloneNotices {...props} />
		</>
	);
}

/** A place for another plugin's button that belongs with the model. */
const BesideModel = () => <span className={styles.besideModel} data-gd-beside-model="" />;

/** Puts `children` into a part of the start screen, which is Pi Roam's own. */
function InStart({ part, children }: { readonly part: string; readonly children: ReactNode }) {
	const [target, setTarget] = useState<Element>();
	if (target !== undefined) return createPortal(children, target);
	const find = (here: HTMLElement | null) => {
		const found = here?.closest("[data-coding-start-composer]")?.querySelector(part);
		if (found) setTarget(found);
	};
	return <span hidden ref={find} />;
}

/** The session composer's footer, drawn between Attach and Send when there is a tray. */
export function ComposerFooter(props: ComposerFooterViewProps) {
	const { BuiltIn, pickers, location, figures } = props;
	const folder = useShows("folder");
	return (
		<InTray pickers={pickers} fallback={<BuiltIn {...props} />}>
			<span className={styles.details}>
				{figures}
				{folder ? location : null}
			</span>
		</InTray>
	);
}

/** Both start and session pickers stay beside Attach when Pi Roam hides the footer above a phone keyboard. */
export function InTray({
	pickers,
	fallback = pickers,
	children,
}: {
	readonly pickers: ReactNode;
	readonly fallback?: ReactNode;
	readonly children?: ReactNode;
}) {
	const place = useRef<HTMLSpanElement>(null);
	const [tray, setTray] = useState<Element | null>(null);
	useLayoutEffect(() => {
		setTray(place.current?.closest("[data-composer]")?.querySelector("[data-gd-tray]") ?? null);
	}, []);
	return (
		<>
			<span data-gd-footer={tray === null ? undefined : ""} hidden ref={place} />
			{tray === null
				? fallback
				: createPortal(
						<>
							<span className={styles.pickers}>
								{pickers}
								<BesideModel />
							</span>
							{children}
						</>,
						tray,
					)}
		</>
	);
}
