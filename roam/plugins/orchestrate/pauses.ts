// The subagents that wait for their provider's usage limit. One that an agent starts or wakes while Provider usage knows
// a cooldown of its model's provider keeps its place, its model and its message, and its first request waits: Pi's own
// run of it is what is pending, so a stop cancels it, a restart brings it back, and it goes on once.
import {
	type Context,
	type EpochMs,
	type FacetSelf,
	type Reference,
	type Self,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type HookApi, LiveDoc, type ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import { type KnownSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Paused } from "./contract.ts";
import { SEND, SPAWN } from "./helpers.ts";
import { orchestratePlugin } from "./plugin.ts";
import { ProviderUsageKind } from "./usage-contract.ts";

/** Provider usage continues the conversations that the limit stopped first: a refusal then moves the reset. */
const DEFER_MS = 5_000;
/** A timer stands still while the computer sleeps. */
const LOOK_AGAIN_MS = 60_000;
const FIRST_ENTRIES = 20;
/** Kept with a request that waited, for the worker after a restart. */
const WAITED = orchestratePlugin.id("waited-for-provider");

/** Whose a pause is: a conversation's, or that of a start whose conversation isn't there yet. */
type Owner = ConversationKey | `call:${string}`;

type Sources = {
	/** The session's settings, once they are known. */
	readonly settings: () => KnownSettings | undefined;
	/**
	 * Lets a paused subagent take a place among those at work. Once one is free, `goOn` decides, with nothing awaited
	 * between the count and its answer. `false`: it goes on waiting.
	 */
	readonly takePlace: (goOn: () => boolean, api: HookApi, context: Context) => Promise<boolean>;
};

export function providerPauses(self: FacetSelf & Pick<Self, "writable">, { settings, takePlace }: Sources) {
	let usage: Reference<typeof ProviderUsageKind.contract> | undefined;
	thingHarness(self, ProviderUsageKind, (held) => {
		usage = held.at(-1)?.ref;
		return {};
	});
	const paused = self.writable<Paused[]>([]);
	/** Counts what can make room. */
	const changes = self.writable(0);
	/** The runs that waited and went on. */
	const wentOn = new Map<ConversationKey, HookApi["taskId"]>();
	/** By whose they are, not by name: a new subagent can have the name of an archived one. */
	const pauses = new Map<Owner, Paused>();
	/** Each call under way that starts or wakes a subagent, and whom. */
	const calls = new Map<HookApi["taskId"], { readonly name: string; owner: Owner }>();
	/** The calls that made their subagent's pause. */
	const marked = new Set<HookApi["taskId"]>();
	/** The conversations whose run may ask its provider. */
	const asking = new Set<ConversationKey>();

	const publish = () => paused.set([...new Map([...pauses.values()].map((each) => [each.name, each])).values()]);
	const drop = (owner: Owner) => {
		if (pauses.delete(owner)) publish();
	};
	const put = (owner: Owner, pause: Paused) => {
		const before = pauses.get(owner);
		if (before !== undefined && before.resetAt === pause.resetAt) return;
		pauses.set(owner, pause);
		publish();
	};
	const pauseFor = (name: string, provider: string | undefined): (Paused & { resetAt: EpochMs }) | undefined => {
		const read = usage?.state.value.kind === "live" ? withTicks(usage, "read") : undefined;
		const cooldown = provider === undefined ? undefined : read?.cooldowns.value[provider];
		if (cooldown === undefined || cooldown.resetAt <= Date.now()) return undefined;
		const account = read!.usage.value.accounts.find((each) => each.provider === provider);
		const id = provider as ProviderId;
		return { name, provider: id, providerName: account?.name ?? id, resetAt: cooldown.resetAt };
	};
	/** The conversation that a message to `name` reaches, as Pi finds it. */
	const named = (name: string) => {
		const all = [...(settings()?.conversations ?? [])].filter(([, each]) => each.name === name);
		return all.findLast(([, { archived }]) => archived !== true) ?? all[0];
	};
	/** Whose pause the one of `conversation` is: that of the call which starts it, until the conversation takes it over. */
	const ownerOf = (conversation: ConversationKey): Owner => {
		const own = settings()?.conversations.get(conversation);
		if (pauses.has(conversation) || asking.has(conversation) || own === undefined || own.archived === true)
			return conversation;
		const start = [...pauses].find(([owner, { name }]) => owner.startsWith("call:") && name === own.name);
		return start?.[0] ?? conversation;
	};
	const takeOver = (conversation: ConversationKey, owner: Owner) => {
		const pause = pauses.get(owner);
		if (owner === conversation || pause === undefined) return;
		pauses.delete(owner);
		pauses.set(conversation, pause);
		for (const call of calls.values()) if (call.owner === owner) call.owner = conversation;
	};
	const runOf = async (conversation: ConversationKey, api: HookApi, context: Context) =>
		(await api.snapshot(LiveDoc, conversationId(conversation), context))?.run;

	/** Whether the request is the first of a run that only agents' messages started. */
	const isDispatch = async (api: HookApi, context: Context) => {
		const first = (await runOf(conversationKey(api.conversationId), api, context))?.first;
		if (first === undefined) return false;
		const query = { minEntryId: first, order: "ascending" } as const;
		const { items } = await api.entries(query, FIRST_ENTRIES, undefined, context);
		const authors = items.flatMap((entry) => inputAuthor(entry) ?? []);
		return (
			authors.length > 0 &&
			authors.every(({ kind }) => kind === "conversation") &&
			!items.some(({ model }) => model?.some(({ role }) => role === "assistant"))
		);
	};
	/** Until something ended or `ms` passed since `seen` was read. */
	const change = async (seen: number, ms: number, context: Context) => {
		try {
			await until(changes, (now) => now !== seen, withAbortSignal(AbortSignal.timeout(ms), context));
		} catch {
			context.abortSignal?.throwIfAborted();
		}
	};

	return {
		paused,
		/** Whether the run of `conversation` waits, and so takes no place among those at work. */
		waits: (conversation: ConversationKey) => pauses.has(ownerOf(conversation)),
		/** Whether the subagent that a call under way starts or wakes waits. */
		isForPaused: (call: HookApi["taskId"]) => {
			const owner = calls.get(call)?.owner;
			return owner !== undefined && pauses.has(owner);
		},
		/** Something ended: a paused subagent may have room now. */
		changed: () => changes.set(changes.value + 1),
		/**
		 * Marks the subagent that a call starts or wakes as paused, before it can count as one at work; `model`: the one a
		 * new one gets. Refuses a call that would wait for its answer: nobody could tell its caller of the pause. Refuses a
		 * second start of a name while the first is under way: Pi would make only one.
		 */
		mark: async (
			{ name: tool, arguments: args }: ToolHookCall,
			model: ModelChoice | undefined,
			api: HookApi,
			context: Context,
		): Promise<{ readonly block: string } | undefined> => {
			if (tool !== SPAWN && tool !== SEND) return undefined;
			const name = String(tool === SPAWN ? args.name : args.to);
			const now = settings();
			if (tool === SPAWN && [...calls.values()].some((each) => each.name === name))
				return { block: `${name} was not started. Another call starts a subagent of that name already.` };
			const holder = named(name);
			// A start makes a new subagent where an archived one had the name. Pi refuses it where another one has it.
			const [conversation, target] = tool === SPAWN && holder?.[1].archived === true ? [] : (holder ?? []);
			const owner = conversation === undefined ? (`call:${api.taskId}` as const) : ownerOf(conversation);
			calls.set(api.taskId, { name, owner });
			if (tool === SPAWN ? conversation !== undefined : conversation === undefined || conversation === now?.main)
				return undefined;
			const before = pauses.get(owner);
			const provider = model ?? target?.model ?? now?.model;
			const pause = before ?? pauseFor(name, provider?.provider);
			if (pause === undefined) return undefined;
			const isAtWork =
				before === undefined &&
				conversation !== undefined &&
				(await runOf(conversation, api, context)) !== undefined;
			if (isAtWork) return undefined;
			if (args.wait === true || args.once === true)
				return {
					block: `${name} was not ${tool === SPAWN ? "started" : "sent this"}. ${saysOf(pause)} ${NO_WAIT}`,
				};
			if (pauses.has(owner) || (conversation !== undefined && asking.has(conversation))) return undefined;
			marked.add(api.taskId);
			put(owner, pause);
			return undefined;
		},
		/** After a call: one that started nobody leaves no pause. */
		settle: async (
			{ name: tool }: ToolHookCall,
			{ isError, details }: { readonly isError?: boolean; readonly details?: unknown },
			api: HookApi,
			context: Context,
		) => {
			const call = calls.get(api.taskId);
			calls.delete(api.taskId);
			if (!marked.delete(api.taskId) || call === undefined) return;
			const { conversation } = (details ?? {}) as { readonly conversation?: ConversationKey };
			if (isError !== true && (tool !== SPAWN || conversation === undefined)) return;
			const { owner } = call;
			const target = conversation ?? (owner.startsWith("call:") ? undefined : (owner as ConversationKey));
			if (target !== undefined && (await runOf(target, api, context)) !== undefined) {
				takeOver(target, owner);
				return;
			}
			// Another call that wakes it was let through because of this pause.
			const other = [...calls].find(([, each]) => each.owner === owner)?.[0];
			if (other === undefined) drop(owner);
			else marked.add(other);
		},
		/** Before a request of a subagent, or a summary its run needs first: returns once its provider may be asked. */
		hold: async (isOn: boolean, api: HookApi, context: Context) => {
			const now = settings();
			const conversation = conversationKey(api.conversationId);
			const name = now?.conversations.get(conversation)?.name;
			if (name === undefined || conversation === now?.main || wentOn.get(conversation) === api.taskId) return;
			const goOn = () => {
				context.abortSignal?.throwIfAborted();
				drop(conversation);
				asking.add(conversation);
				return true;
			};
			if (usage !== undefined) await until(usage.state, ({ kind }) => kind !== "loading", context);
			const provider = (await api.agent(context)).model?.provider;
			takeOver(conversation, ownerOf(conversation));
			const waited = (await api.memo<boolean>(WAITED, context)) === true;
			if (!waited && !pauses.has(conversation)) {
				if (!isOn || pauseFor(name, provider) === undefined || !(await isDispatch(api, context))) {
					goOn();
					return;
				}
			}
			await api.memo(WAITED, true, context);
			const known = pauses.get(conversation)?.resetAt;
			let resumesAt = known == null ? 0 : known + DEFER_MS;
			for (;;) {
				context.abortSignal?.throwIfAborted();
				const seen = changes.value;
				const pause = pauseFor(name, provider);
				if (pause !== undefined) {
					put(conversation, pause);
					resumesAt = pause.resetAt + DEFER_MS;
				}
				const left = resumesAt - Date.now();
				if (left > 0) {
					await change(changes.value, Math.min(left, LOOK_AGAIN_MS), context);
					continue;
				}
				// The provider can reach its limit again while the others are counted.
				const mayGoOn = () => pauseFor(name, provider) === undefined && goOn();
				if (await takePlace(mayGoOn, api, context)) break;
				context.abortSignal?.throwIfAborted();
				if (pauseFor(name, provider) !== undefined) continue;
				put(conversation, {
					name,
					provider: provider as ProviderId,
					providerName: pauses.get(conversation)?.providerName ?? provider!,
					resetAt: null,
				});
				await change(seen, LOOK_AGAIN_MS, context);
			}
			wentOn.set(conversation, api.taskId);
		},
		/** The run of `conversation` ended, also by a stop. */
		ended: (conversation: ConversationKey) => {
			drop(ownerOf(conversation));
			wentOn.delete(conversation);
			asking.delete(conversation);
			changes.set(changes.value + 1);
		},
	};
}

const saysOf = ({ name, providerName, resetAt }: Paused) =>
	resetAt === null
		? `${name} waits for one of the subagents at work to end: the limit of ${providerName} has reset.`
		: `${name} waits for the usage limit of ${providerName}, which resets at ${new Date(resetAt).toISOString()}.`;

const NO_WAIT = "Call again without `wait` or `once`: then it is paused and goes on by itself after the reset.";

/** What the main agent is told while subagents are paused. */
export const pausesSection = (paused: readonly Paused[]): string | undefined =>
	paused.length === 0
		? undefined
		: `# Paused subagents

${paused.map((each) => `- ${saysOf(each)}`).join("\n")}

Each has its task and its model, and goes on by itself, once, when it can. Don't send the task again, start another in its place, choose another model or set a checkpoint for it. Tell the person of the wait and its end. \`pi__subagents__tools__stop\` cancels it. A paused one takes no place among those at work, so go on with other work on other providers. When there is none, end your turn: its answer wakes you.`;
