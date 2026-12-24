import { createPortal, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps, ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./composer.module.css";
import { OfflineNotice } from "./continue-on.tsx";
import { useShows } from "./look.tsx";
import { SessionRunOn, StartRunOn } from "./run-on.tsx";
import { StepsInPlace } from "./steps-in-place.tsx";

/**
 * The room inside the message box, between Attach and Send, that a session's footer moves into. One part with the steps:
 * a phone shows two parts' buttons and puts the rest behind a ⋯.
 */
export function ComposerTray(props: ComposerButtonProps) {
	const box = useShows("box");
	const machine = useShows("machine");
	const { session, conversation, workspace } = props.where;
	if (useNarrowViewport()) return null;
	return (
		<>
			{box ? (
				<span className={styles.tray} data-gd-tray="">
					{machine && session !== undefined ? (
						<SessionRunOn conversation={conversation} session={session} />
					) : null}
				</span>
			) : null}
			{box && session === undefined ? (
				<BesideStartModel>{machine ? <StartRunOn workspace={workspace} /> : null}</BesideStartModel>
			) : null}
			<StepsInPlace {...props} />
			<OfflineNotice where={props.where} />
		</>
	);
}

/** A place for another plugin's button that belongs with the model. */
const BesideModel = () => <span className={styles.besideModel} data-gd-beside-model="" />;

/** The same on the start screen, whose footer is Pi Roam's own. */
function BesideStartModel({ children }: { readonly children: ReactNode }) {
	const here = useRef<HTMLSpanElement>(null);
	const [footer, setFooter] = useState<Element | null>(null);
	useLayoutEffect(() => {
		setFooter(here.current?.closest("[data-composer]")?.querySelector("[data-composer-footer]") ?? null);
	}, []);
	return (
		<>
			<span hidden ref={here} />
			{footer === null
				? null
				: createPortal(
						<>
							<BesideModel />
							{children}
						</>,
						footer,
					)}
		</>
	);
}

/** The session composer's footer, drawn inside its message box; below it, as built in, on a phone. */
export function ComposerFooter(props: ComposerFooterViewProps) {
	const { BuiltIn, pickers, location, figures } = props;
	const narrow = useNarrowViewport();
	const folder = useShows("folder");
	const place = useRef<HTMLSpanElement>(null);
	const [tray, setTray] = useState<Element | null>(null);
	useLayoutEffect(() => {
		setTray(narrow ? null : (place.current?.closest("[data-composer]")?.querySelector("[data-gd-tray]") ?? null));
	}, [narrow]);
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
