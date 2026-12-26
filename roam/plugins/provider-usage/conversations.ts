// The conversations of a session that a failed model request stopped, as the server and the agents' tools read them.
import { type Ctx, type EpochMs, type PiRoamPrincipal, type Reference, until } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { AgentKind } from "@earendil-works/pi-roam/v1/sessions";

export type StoppedConversation = {
	readonly conversation: ConversationKey;
	/** When it failed, which tells this failure from the conversation's earlier and later ones. */
	readonly failedAt: EpochMs;
	readonly detail: string | undefined;
	readonly model: ModelChoice | null;
	readonly isSubagent: boolean;
};

/** Pi Roam's `AgentKind.conversations` already excludes archived subagents. */
export async function stoppedConversations(
	agent: Pick<Reference<typeof AgentKind.contract>, "conversations" | "main">,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<StoppedConversation[]> {
	const [all, main] = await Promise.all([
		until(agent.conversations!, () => true, ctx),
		agent.main === undefined ? Promise.resolve(null) : until(agent.main, () => true, ctx),
	]);
	return all.rows.flatMap(({ conversation, run, lastActivityAt, model }) =>
		run.kind === "failed" && run.reason === "model_error"
			? [
					{
						conversation,
						failedAt: lastActivityAt,
						detail: run.detail,
						model: model ?? null,
						isSubagent: main !== null && conversation !== main,
					},
				]
			: [],
	);
}
