// A checkpoint on a subagent: a stored task that sleeps, so nothing runs meanwhile and a restart forgets none. It wakes
// the main agent only when the subagent is still at work then: one that ended has told it already.
import { type Context, type RegistryValue, until } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, defineDoc, defineTask, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import type { KnownSettings, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Line } from "./contract.ts";
import { CHECK_NAME } from "./names.ts";
import { threadsPlugin } from "./plugin.ts";

/** When each subagent is looked at next, by conversation: a later choice for one replaces the earlier. */
export const ChecksDoc = defineDoc<{ at: { [conversation: string]: number } }>({
	kind: threadsPlugin.id("checks"),
	version: 1,
	scope: "session",
	initial: () => ({ at: {} }),
	checkpointWhen: () => true,
});

type Input = { readonly to: ConversationId; readonly name: string; readonly minutes: number; readonly at: number };
type State = { phase: "wait" } | { phase: "due" };

type Sources = {
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	/** The newest line of a subagent. */
	readonly line: (conversation: ConversationId, context: Context) => Promise<Line | undefined>;
	readonly passed: () => void;
};

const OVER = { status: "terminal", outcome: { status: "completed", result: null } } as const;

export function checkInTask({ settings, line, passed }: Sources) {
	return defineTask<Input, State, null>({
		name: threadsPlugin.id("check-in"),
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: (task, runtime, context) => runtime.sleepUntil(task.input.at, { phase: "due" }, context),
			due: async (task, runtime, context) => {
				const { to, name, minutes, at } = task.input;
				const known = (await until(settings, (now) => now?.known === true, context)) as KnownSettings;
				const main = (await runtime.conversation(conversationId(known.main), context))!;
				const now = await line(to, context);
				await runtime.commit(async (tx) => {
					const checks = await tx.doc(ChecksDoc);
					if (checks.at[conversationKey(to)] !== at) return OVER;
					delete checks.at[conversationKey(to)];
					if ((await tx.doc(LiveDoc, to)).run === undefined) return OVER;
					const author = { kind: "plugin", plugin: threadsPlugin.name, name: CHECK_NAME } as const;
					await main.admit(tx, { ...inputDraft(author, news(name, minutes, now), []), whenBusy: "steer" });
					return OVER;
				}, context);
				passed();
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});
}

const news = (name: string, minutes: number, line: Line | undefined) =>
	`Checkpoint: ${name} is still at work, ${minutes} minutes after you asked to be woken. What it does now:\n${JSON.stringify(line ?? null)}\n` +
	"If all is well, set the next check_in and call all_well last in the same script, and write nothing: your turn ends " +
	"there and the person sees nothing of it. If something is wrong or they should know something, act and tell them.";
