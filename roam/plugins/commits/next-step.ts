// What there is to do next with a repository, one thing at a time: what the header's button and the card's line press.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { Run } from "./contract.ts";
import { messages } from "./messages.ts";
import { DialogOf, REPOSITORY, useCommits, useUpTo, WatchedRun } from "./page-state.ts";
import { reachable, refusalOf } from "./reach.ts";
import { progressWords } from "./run-words.ts";

export type NextStep =
	| { readonly kind: "running"; readonly words: string }
	| { readonly kind: "commit" | "open" | "push"; readonly words: string; readonly press: () => void }
	| { readonly kind: "pull"; readonly words: string; readonly pull: NonNullable<Run["pull"]> };

export function useNextStep(session: SessionId) {
	const { t } = useMessages(messages);
	const held = useCommits(session, REPOSITORY);
	const send = held?.can.send;
	const { upTo } = useUpTo();
	const [, openDialog] = usePageSlot(DialogOf);
	const [watched, watch] = usePageSlot(WatchedRun, session);
	const pushing = useAction(held);
	const where = useConversationLocation(session, undefined);
	const at = where.kind === "ready" ? where.chosen : undefined;
	const read = held?.data.repository ?? undefined;
	// Read where the session no longer works, it offers nothing.
	const repository = read?.at.machine === at?.machine && read?.at.folder === at?.folder ? read : undefined;
	const last = held?.data.run ?? undefined;
	// Only a run of the repository shown: after a move, the one of the place left has nothing to say here.
	const run = last?.machine === repository?.at.machine && last?.root === repository?.root ? last : undefined;

	const next = (): NextStep | undefined => {
		if (repository === undefined) return undefined;
		if (run?.state === "running") return { kind: "running", words: progressWords(t, run) };
		const { pull, dirty } = repository;
		const link: NextStep | undefined =
			pull === null ? undefined : { kind: "pull", words: t("viewPull", pull.number), pull };
		if (send === undefined) return link;
		if (dirty) return { kind: "commit", words: t("commit"), press: () => openDialog(session) };
		const opens =
			refusalOf(repository, "pull", 0) === undefined &&
			(repository.ahead === 0 ? !repository.onBase : reachable(repository, upTo, 0) === "pull");
		if (opens) return { kind: "open", words: t("openPull"), press: () => openDialog(session) };
		if (refusalOf(repository, "push", 0) !== undefined) return link;
		// It runs at once, with no dialog.
		const push = () =>
			pushing.run(async (ctx) => {
				const found = await send.changes({}, ctx);
				if (found.kind === "none") return;
				watch((await send.start({ snapshot: found.changes.snapshot, commits: [], upTo: "push" }, ctx)).run);
			});
		return { kind: "push", words: t("push"), press: push };
	};

	return { send, repository, run, watched, step: next(), pending: pushing.pending };
}
