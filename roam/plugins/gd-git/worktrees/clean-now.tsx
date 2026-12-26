// The cleanup rules run now, in Settings and in the Worktrees dialog: what they would remove is asked about first.
import { Button } from "@earendil-works/elanor-react";
import { ConfirmSheet, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import type { CleanupResult } from "./contract.ts";
import { BranchChip } from "./parts.tsx";
import type { WorktreesCan } from "./state.tsx";
import styles from "./worktrees.module.css";

export function CleanNow({
	held,
	cleanup,
}: {
	readonly held: WorktreesCan;
	readonly cleanup: NonNullable<WorktreesCan["can"]["edit"]>["cleanup"];
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [asked, setAsked] = useState<CleanupResult>();
	const [result, setResult] = useState<CleanupResult>();
	const keptWords = ({ skipped }: CleanupResult) =>
		t("keptSome", skipped.length, skipped.map(({ branch, reason }) => `${branch} (${reason})`).join(", "));
	return (
		<>
			<Button
				className={styles.button}
				data-git-clean=""
				density="compact"
				hierarchy="secondary"
				onClick={() =>
					void action.run(async (ctx) => {
						setResult(undefined);
						const found = await cleanup({ dryRun: true }, ctx);
						if (found.removed.length === 0) setResult(found);
						else setAsked(found);
					})
				}
				pending={action.pending}
			>
				{t("cleanNow")}
			</Button>
			{asked === undefined ? null : (
				<ConfirmSheet
					act={t("remove")}
					data={{ "data-git-cleanup-confirm": "" }}
					onClose={() => setAsked(undefined)}
					onConfirm={async (ctx) => {
						const worktreeIds = asked.removed.map(({ id }) => id);
						setResult(await cleanup({ worktreeIds }, ctx));
					}}
					text={t("cleanupAskText")}
					title={t("cleanupAsk", asked.removed.length)}
				>
					<div className={styles.going}>
						<ul>
							{asked.removed.map(({ id, branch, reason }) => (
								<li key={id}>
									<BranchChip branch={branch} />
									<span>{reason}</span>
								</li>
							))}
						</ul>
						{asked.skipped.length === 0 ? null : <p>{keptWords(asked)}</p>}
					</div>
				</ConfirmSheet>
			)}
			{result === undefined ? null : (
				<output className={styles.summary} data-git-cleanup-result="">
					{result.removed.length === 0
						? t("removedNone")
						: t("removedSome", result.removed.length, result.removed.map(({ branch }) => branch).join(", "))}
					{result.skipped.length === 0 ? null : ` ${keptWords(result)}`}
				</output>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}
