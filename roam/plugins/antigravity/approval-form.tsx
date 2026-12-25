// Antigravity's question before it acts: the whole command, or the change as a diff. It stands above the message box; in
// the transcript it is one line under the action's card once it is answered.
import { announce, Button } from "@earendil-works/elanor-react";
import { type RequestFormProps, useMessages, usePageSlot, useRequest } from "@earendil-works/pi-roam/v1/web";
import { useRef } from "react";
import { ShownInDock } from "../questions/contract.web.ts";
import styles from "./antigravity.module.css";
import type { ApprovalAnswer, ApprovalInput } from "./contract.ts";
import { messages } from "./messages.ts";
import { Patch } from "./patch-view.tsx";

type Props = RequestFormProps<ApprovalInput, ApprovalAnswer>;

export function ApprovalForm(props: Props) {
	const { t } = useMessages(messages);
	const { request, compact, status, input, canAnswer, pending, refreshing, failed, answer } = props;
	const [docked] = usePageSlot(ShownInDock, request);
	const card = useRef<HTMLElement>(null);
	const { action, text, given, changes, subagent, asker, folder, cut } = input;
	if (status !== "open") return <Settled {...props} />;
	if (compact && docked) return <span data-question-docked="" hidden />;
	if (!canAnswer && !refreshing && !pending) return null;
	const decide = (allow: boolean) => {
		if (card.current) announce(t(allow ? "allowed" : "refused"), card.current);
		void answer({ allow });
	};
	const [first] = changes;
	const who = asker === "" ? t("who") : t("whoSubagent", asker);
	return (
		<section aria-label={t("requestTitle")} className={styles.approval} data-antigravity-approval={action} ref={card}>
			<p className={styles.question}>
				{action === "command"
					? t("wantsCommand", who)
					: action === "edit"
						? changes.length > 1
							? t("wantsEdits", who, first!.path, changes.length - 1)
							: t("wantsEdit", who, first?.path ?? text)
						: t("wantsTool", who, text)}
			</p>
			{subagent ? <p className={styles.note}>{t("bySubagent")}</p> : null}
			{folder === undefined ? null : <p className={styles.note}>{t("inFolder", folder)}</p>}
			{action === "command" ? <pre className={styles.command}>{text}</pre> : null}
			{given === "" ? null : <pre className={styles.command}>{given}</pre>}
			{changes.length === 0 ? null : (
				<div className={styles.changes}>
					{changes.map((change) => (
						<Patch change={change} key={change.path + change.patch} named={changes.length > 1} />
					))}
				</div>
			)}
			{cut ? <p className={styles.note}>{t("cut")}</p> : null}
			{failed ? (
				<p className={styles.failed} role="alert">
					{t("failed")}
				</p>
			) : null}
			<div className={styles.acts}>
				<Button
					density="compact"
					className={styles.refuse}
					data-antigravity-refuse=""
					disabled={!canAnswer || pending}
					onClick={() => decide(false)}
					hierarchy="tertiary"
				>
					{t("refuse")}
				</Button>
				<Button
					density="compact"
					data-antigravity-allow=""
					data-gd-solid=""
					disabled={cut || !canAnswer || pending}
					onClick={() => decide(true)}
					pending={pending}
				>
					{t("allow")}
				</Button>
			</div>
		</section>
	);
}

/** The action's card says what came of it, so the transcript repeats nothing; the Inbox has only this. */
function Settled({ request, status, mine, compact }: Props) {
	const { t } = useMessages(messages);
	const { shown } = useRequest(mine ? undefined : request);
	const outcome = shown?.outcome;
	const given = mine ?? (outcome?.kind === "resolved" ? (outcome.result as ApprovalAnswer) : undefined);
	if (compact) return <span data-question-docked="" hidden />;
	const word =
		given?.allow === true ? "allowed" : status === "resolved" || status === "declined" ? "refused" : "closed";
	return <p className={styles.note}>{t(word)}</p>;
}
