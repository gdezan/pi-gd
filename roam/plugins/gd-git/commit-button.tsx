// The session header's part: the next step there is, how far a run is, and then its pull request.
import { Button } from "@earendil-works/elanor-react";
import { useAction, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent } from "react";
import styles from "./commits.module.css";
import { messages } from "./messages.ts";
import { useNextStep } from "./next-step.ts";
import { ButtonShown } from "./page-state.ts";
import { CommitIcon, PullIcon, PullLink, PushIcon, Spinner } from "./parts.tsx";

/** A page coming back to the front reads again at most this often. */
const FRESH_MS = 5_000;
const ICONS = { commit: CommitIcon, open: PullIcon, push: PushIcon };

export function CommitButton({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const { send, run, watched, step, pending } = useNextStep(session);
	const [, setShown] = usePageSlot(ButtonShown, session);
	const reading = useAction(send);

	const refresh = useEffectEvent(() => {
		if (send !== undefined) void reading.run((ctx) => send.refresh({}, ctx));
	});
	const may = send !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another session is another repository.
	useEffect(() => {
		if (!may) return;
		refresh();
		let last = Date.now();
		const back = () => {
			if (document.visibilityState !== "visible" || Date.now() - last < FRESH_MS) return;
			last = Date.now();
			refresh();
		};
		window.addEventListener("focus", back);
		return () => window.removeEventListener("focus", back);
	}, [may, session]);
	useEffect(() => {
		setShown(true);
		return () => setShown(false);
	}, [setShown]);

	if (step === undefined) return null;
	// The notice of the run that opened it links it already.
	const told = run !== undefined && run.id === watched && run.state === "done" && run.pull !== null;
	if (step.kind === "pull") return told ? null : <PullLink next pull={step.pull} />;
	const Icon = step.kind === "running" ? Spinner : ICONS[step.kind];
	return (
		<Button
			className={styles.headerButton}
			data-commits-button={step.kind === "running" ? "running" : ""}
			data-gd-next=""
			density="compact"
			hierarchy="secondary"
			iconStart={<Icon />}
			onClick={step.kind === "running" ? undefined : step.press}
			pending={step.kind === "running" || pending}
			title={step.kind === "commit" || step.kind === "open" ? t("modelUse") : undefined}
		>
			{/* A push runs at once, with no dialog, so it always says so: its words stay where room is short. */}
			{step.kind === "push" ? (
				step.words
			) : (
				<span className={styles.headerWords} data-gd-next-words="">
					{step.words}
				</span>
			)}
		</Button>
	);
}
