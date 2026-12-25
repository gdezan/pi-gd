import { createPortal } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./composer.module.css";
import { OfflineNotice } from "./continue-on.tsx";
import { CloneNotices } from "./folders/clone-notice.tsx";
import { useShows } from "./look.tsx";
import { SessionRunOn, StartRunOn } from "./run-on.tsx";
import { StepsInPlace } from "./steps-in-place.tsx";

/** The room inside the message box, between Attach and Send, that a session's footer and its machine move into. */
export function ComposerTray({ where: { session, conversation } }: ComposerButtonProps) {
	const machine = useShows("machine");
	return (
		<span className={styles.tray} data-gd-tray="">
			{machine && session !== undefined ? <SessionRunOn conversation={conversation} session={session} /> : null}
		</span>
	);
}

/**
 * What gd-ui does at every message box, none of it a button in it. A part below the box: a phone has two places beside
 * Send, which the tray and one more part take, and counts a part there whether or not it draws anything.
 */
export function ComposerHold(props: ComposerButtonProps) {
	const box = useShows("box");
	const machine = useShows("machine");
	const { session, workspace } = props.where;
	return (
		<>
			{session !== undefined ? (
				<>
					<StepsInPlace {...props} />
					<OfflineNotice where={props.where} />
				</>
			) : box ? (
				<BesideStartModel>{machine ? <StartRunOn workspace={workspace} /> : null}</BesideStartModel>
			) : null}
			<CloneNotices {...props} />
		</>
	);
}

/** A place for another plugin's button that belongs with the model. */
const BesideModel = () => <span className={styles.besideModel} data-gd-beside-model="" />;

/** The same on the start screen, whose footer is Pi Roam's own; its machine goes there too. */
function BesideStartModel({ children }: { readonly children: ReactNode }) {
	const [footer, setFooter] = useState<Element>();
	if (footer !== undefined)
		return createPortal(
			<>
				<BesideModel />
				{children}
			</>,
			footer,
		);
	const find = (here: HTMLElement | null) => {
		const box = here?.closest("[data-composer-below]")?.parentElement;
		const found = box?.querySelector("[data-composer-footer]");
		if (found) setFooter(found);
	};
	return <span hidden ref={find} />;
}

/** The session composer's footer, drawn inside its message box; below it, as built in, where there is no tray. */
export function ComposerFooter(props: ComposerFooterViewProps) {
	const { BuiltIn, pickers, location, figures } = props;
	const folder = useShows("folder");
	const place = useRef<HTMLSpanElement>(null);
	const [tray, setTray] = useState<Element | null>(null);
	useLayoutEffect(() => {
		setTray(place.current?.closest("[data-composer]")?.querySelector("[data-gd-tray]") ?? null);
	}, []);
	return (
		<>
			<span data-gd-footer={tray === null ? undefined : ""} hidden ref={place} />
			{tray === null ? (
				<BuiltIn {...props} />
			) : (
				createPortal(
					<>
						<span className={styles.pickers}>
							{pickers}
							<BesideModel />
						</span>
						<span className={styles.details}>
							{figures}
							{folder ? location : null}
						</span>
					</>,
					tray,
				)
			)}
		</>
	);
}
