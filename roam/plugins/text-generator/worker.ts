// The text generator on a session's worker: it names a new session after its first message, and asks for the next
// prompt after each answer of the main conversation, the session's model where it may (`conversation-only.ts`), else the
// writer. Neither ever holds up a run: each works beside it.
//
// Pi Roam names a session with its first message's words at once. This waits for that name and replaces it only while
// it still stands, so a name someone chose stays.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	invalid,
	reportError,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	type AssistantMessage,
	admitBySessionAccess,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	type Message,
	type Models,
	ProviderDoc,
	recordUsage,
	type Tx,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type InterfaceHeld,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { DEFAULT_SETTINGS, SessionText, type Suggestion, TextGeneratorKind } from "./contract.ts";
import { noWriter, TextWriter } from "./contract.worker.ts";
import { conversationOnly } from "./conversation-only.ts";
import { messages } from "./messages.ts";
import { textOf, write } from "./model-writer.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import { type Answered, logOutcome, predict, StoredSuggestion, spent } from "./predict.ts";
import { type Ask, nameAsk, nameIn, saidOf, suggestionAsk, suggestionIn, type Turn, turnOf } from "./prompts.ts";
import { AnyWriter, Calls, SuggestionNow } from "./registries.ts";
import { textGeneratorTools } from "./tools.ts";

const WRITE_MS = 45_000;
/** A suggestion may read the whole conversation with the session's own model and thinking level. */
const SUGGEST_MS = 120_000;
/** How many entries one read takes, and how many reads look for messages: a long run is hundreds of tool rounds. */
const PAGE = 200;
const PAGES = 20;

export default defineFacet((host, facet) => {
	thingTools(facet, TextGeneratorKind, textGeneratorTools);
	host.serve(SuggestionNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(Calls, { compose: (table) => table[0]?.value });
	host.serve(AnyWriter, { compose: (table) => table[0]?.value });
	host.serve(TextWriter, (_params, self) => {
		const writer = self.registry(AnyWriter);
		return { write: async (ask, ctx) => (await until(writer, (now) => now !== undefined, ctx))!(ask, ctx) };
	});
	host.serve(
		SessionText,
		(_params, _principal, _admitted, self) => {
			const suggestion = self.registry(SuggestionNow);
			const calls = self.registry(Calls);
			const writer = async (ctx: Context) => (await until(calls, (now) => now !== undefined, ctx))!;
			return {
				suggestion: () => self.derive([suggestion], ([now]) => now),
				current: async (_args, ctx) => (await writer(ctx)).currentSuggestion(ctx),
				regenerateName: async (_args, ctx) => {
					await (await writer(ctx)).regenerateName(ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(SessionText) },
	);

	contribute(host, textGeneratorPlugin.id("writer"), (self) => {
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const code = self.registry(ModelProviderCode);
		const suggestion = self.writable<Suggestion | null>(null);
		const busy = self.writable(0);
		const restored = self.writable(false);
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		let models: Models | undefined;
		let generator = () => DEFAULT_SETTINGS;
		let suggesting: AbortController | undefined;
		let nameChecked = false;
		/** The main conversation's request under way, then with its answer. */
		let asked: readonly Message[] | undefined;
		let answered: Answered | undefined;

		const known = (): KnownSettings | undefined => {
			const now = settings.value;
			return now?.known === true && !now.ended ? now : undefined;
		};
		const ownModel = () => {
			const now = known();
			return now === undefined ? null : (now.conversations.get(now.main)?.model ?? now.model);
		};
		const ask = async (what: Ask, context: Context) => {
			busy.set(busy.value + 1);
			try {
				return await write(
					{ host: worker, session, providers: () => providers, code: () => code.value, models: () => models },
					what,
					generator().model,
					ownModel(),
					context,
				);
			} finally {
				busy.set(busy.value - 1);
			}
		};
		/** The main conversation's entries from one end, until they hold `turns` messages. */
		const entries = async (order: "ascending" | "descending", turns: number, context: Context) => {
			const main = known()?.main;
			const open = harness.value;
			if (main === undefined || open === undefined || open.closing) return [];
			const conversation = await open.durable.conversation(conversationId(main), context);
			const read: EntryRecord[] = [];
			let cursor: Parameters<NonNullable<typeof conversation>["entries"]>[2];
			for (let page = 0; conversation !== undefined && page < PAGES; page++) {
				const found = await conversation.entries({ order }, PAGE, cursor, context);
				read.push(...found.items);
				cursor = found.next;
				if (cursor === undefined || turnsOf(read).length >= turns) break;
			}
			return read;
		};
		const rename = async (name: string, context: Context) => {
			const here = harness.value?.objects?.here;
			const may = here === undefined ? undefined : withTicks(here, "rename");
			if (may === undefined) throw notReady();
			await may.setName({ name }, context);
		};

		const nameNew = async (context: Context) => {
			const first = await entries("ascending", 1, context);
			const input = first.find((entry) => inputAuthor(entry) !== undefined);
			if (input === undefined || first.some((entry) => turnOf(entry)?.by === "assistant")) return;
			const said = saidOf(input);
			const standing = firstMessageName(said);
			const info = harness.value?.objects?.here.info;
			if (standing === "" || info === undefined) return;
			const named = withAbortSignal(AbortSignal.timeout(10_000), context);
			try {
				await until(info, ({ name }) => name === standing, named);
			} catch {
				return;
			}
			const name = nameIn(await ask(nameAsk([{ by: "user", text: said }], generator().nameInstructions), context));
			if (name !== "" && info.value.name === standing) await rename(name, context);
		};

		const commit = async (change: (tx: Tx) => unknown) => {
			const open = harness.value;
			if (open !== undefined && !open.closing) await open.durable.commit(change, BACKGROUND_CONTEXT);
		};

		const suggest = async (entry: EntryId, run: Answered, context: Context) => {
			const main = known()?.main;
			if (main === undefined) return;
			const newest = await entries("descending", 2, context);
			const from = inputAuthor(newest.find((each) => inputAuthor(each) !== undefined))?.kind;
			// A webhook's news, a subagent's report or another session's message: nobody is typing here.
			if (from !== "person") return none(entry, `the last message's sender is "${from}", not a person`);
			const own = run.models.getModel(run.model.provider, run.model.modelId);
			const made =
				own !== undefined && conversationOnly(own)
					? await writerSuggests(context)
					: await ownSuggests(main, run, context);
			if (made === undefined) return none(entry, "no model may write one");
			const { found, cost } = made;
			context.abortSignal?.throwIfAborted();
			if ("none" in found) return none(entry, `${found.none} (${cost})`);
			await commit(async (tx) => {
				(await tx.doc(StoredSuggestion, conversationId(main))).last = { answer: entry, text: found.text };
			});
			context.abortSignal?.throwIfAborted();
			suggestion.set({ conversation: main, answer: entry, text: found.text });
			logOutcome(session, entry, `suggestion shown (${cost})`);
		};
		const ownSuggests = async (main: ConversationKey, run: Answered, context: Context) => {
			const began = performance.now();
			let reply: AssistantMessage;
			busy.set(busy.value + 1);
			try {
				reply = await predict(run, context.abortSignal);
			} finally {
				busy.set(busy.value - 1);
			}
			const { provider, model, usage } = reply;
			await commit((tx) => recordUsage(tx, conversationId(main), "models", `${provider}/${model}`, usage));
			const found =
				reply.stopReason === "toolUse" ? { none: "the model asked for a tool" } : suggestionIn(textOf(reply));
			return { found, cost: spent(reply, performance.now() - began) };
		};
		/** For a session whose model only holds conversations: the writer, over the latest messages. */
		const writerSuggests = async (context: Context) => {
			const turns = turnsOf(await entries("descending", 8, context)).slice(-8);
			const began = performance.now();
			try {
				const found = suggestionIn(await ask(suggestionAsk(turns), context));
				return { found, cost: `the writer, ${((performance.now() - began) / 1000).toFixed(1)} s` };
			} catch (error) {
				if (!noWriter(error)) throw error;
				return undefined;
			}
		};
		/** Shows the stored suggestion again while its answer is still the conversation's latest turn. */
		const restore = async () => {
			const open = await until(harness, (now) => now !== undefined && !now.closing, BACKGROUND_CONTEXT);
			await until(settings, (now) => now?.known === true && !now.ended, BACKGROUND_CONTEXT);
			const main = known()!.main;
			const at = conversationId(main);
			const stored = (await open!.durable.snapshot(StoredSuggestion, at, BACKGROUND_CONTEXT))?.last;
			if (stored === null || stored === undefined) return;
			const latest = (await entries("descending", 1, BACKGROUND_CONTEXT)).find(
				(entry) => inputAuthor(entry) !== undefined || entry.model?.[0]?.role === "assistant",
			);
			// A request of this worker's makes the stored one old, even before its entry is written.
			if (asked === undefined && answered === undefined && latest?.id === stored.answer)
				suggestion.set({ conversation: main, ...stored });
		};
		const none = (entry: EntryId | undefined, why: string) => logOutcome(session, entry, `no suggestion: ${why}`);
		const clearSuggestion = () => {
			suggesting?.abort();
			suggesting = undefined;
			if (suggestion.value !== null) suggestion.set(null);
		};

		thingHarness(self, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(self, TextGeneratorKind, (things) => {
			const held = things.at(-1);
			const reads = held === undefined ? undefined : withTicks(held.ref, "read");
			generator = () => reads?.settings.value ?? DEFAULT_SETTINGS;
			return {};
		});
		self.contribute(SuggestionNow, suggestion);
		self.contribute(WorkerBusy, busy);
		self.contribute(AnyWriter, async (what, context) => {
			// Asked of a session just opened, its model's sign-in may not be held yet.
			const open = await until(harness, (now) => now !== undefined && !now.closing, context);
			await open!.ready(context);
			return ask(what, context);
		});
		beside("reading the stored suggestion", () => restore().finally(() => restored.set(true)));
		self.contribute(Calls, {
			currentSuggestion: async (context) => {
				await until(restored, (done) => done, context);
				return suggestion.value;
			},
			regenerateName: async (context) => {
				const bounded = withTimeout(context, WRITE_MS);
				// Asked from the rail, the session may be closed: its worker has only just started.
				const open = await until(harness, (now) => now !== undefined && !now.closing, bounded);
				await open!.ready(bounded);
				const info = open!.objects?.here.info;
				if (info === undefined) throw notReady();
				const [first, newest] = await Promise.all([
					entries("ascending", 2, bounded),
					entries("descending", 8, bounded),
				]);
				const turns = turnsOf([...new Map([...first, ...newest].map((entry) => [entry.id, entry])).values()]);
				const read = [...turns.slice(0, 2), ...turns.slice(2).slice(-8)];
				if (read.length === 0)
					throw invalid("args", "text-generator: no message yet", { message: messages.message("nothingToName") });
				let name: string;
				try {
					name = nameIn(await ask(nameAsk(read, generator().nameInstructions, info.value.name), bounded));
				} catch (error) {
					if (noWriter(error)) throw error;
					reportError("text-generator: regenerating a session's name", error, BACKGROUND_CONTEXT);
					name = "";
				}
				if (name === "") throw invalid("args", "text-generator: no name", { message: messages.message("noText") });
				await rename(name, bounded);
			},
		});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: textGeneratorPlugin.id("writer"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (request, api) => {
							if (conversationKey(api.conversationId) !== known()?.main) return undefined;
							models = api.models;
							asked = request.messages;
							answered = undefined;
							clearSuggestion();
							if (!nameChecked) {
								nameChecked = true;
								if (generator().names)
									beside("naming a session", () => nameNew(withTimeout(BACKGROUND_CONTEXT, WRITE_MS)));
							}
							return undefined;
						},
						afterResponse: async (answer, api, context) => {
							if (conversationKey(api.conversationId) !== known()?.main || asked === undefined) return;
							const { model, thinkingLevel } = await api.agent(context);
							const provider = await api.snapshot(ProviderDoc, api.conversationId, context);
							if (model === undefined) return;
							const cacheKey = provider?.sessionId;
							answered = { models: api.models, model, thinkingLevel, messages: asked, answer, cacheKey };
						},
						onRunEnd: (end, api) => {
							if (conversationKey(api.conversationId) !== known()?.main) return;
							const run = answered;
							answered = undefined;
							clearSuggestion();
							if (end.kind !== "answered")
								return none(end.last, `the run ended without an answer (${end.reason})`);
							if (end.reason !== "answer") return none(end.answer, "the run ended on a tool call");
							if (end.cut !== undefined) return none(end.answer, `the run was cut off (${end.cut})`);
							if (!generator().suggestions) return none(end.answer, "suggestions are off");
							if (run === undefined) return none(end.answer, "the run's last request was not seen");
							const stop = new AbortController();
							suggesting = stop;
							beside(`suggesting the next prompt (session ${session}, answer ${end.answer})`, async () => {
								try {
									const stopped = withAbortSignal(stop.signal, BACKGROUND_CONTEXT);
									await suggest(end.answer, run, withTimeout(stopped, SUGGEST_MS));
								} catch (error) {
									if (!stop.signal.aborted) throw error;
									none(end.answer, "a new message started a run first");
								}
							});
						},
					}),
				],
			}),
		]);
	});
});

/** Runs `work` beside the run that asked: a failure is reported, never the run's. */
function beside(what: string, work: () => Promise<void>): void {
	work().catch((error: unknown) => reportError(`text-generator: ${what}`, error, BACKGROUND_CONTEXT));
}

function withTimeout(context: Context, ms: number): Context {
	const timeout = AbortSignal.timeout(ms);
	const signal = context.abortSignal === undefined ? timeout : AbortSignal.any([context.abortSignal, timeout]);
	return withAbortSignal(signal, context);
}

/** The messages in `entries`, oldest first; of what the assistant wrote during one run, only the last: its answer. */
function turnsOf(entries: readonly EntryRecord[]): Turn[] {
	const turns: Turn[] = [];
	for (const entry of [...entries].sort((a, b) => a.id - b.id)) {
		const turn = turnOf(entry);
		if (turn === undefined) continue;
		if (turn.by === "assistant" && turns.at(-1)?.by === "assistant") turns.pop();
		turns.push(turn);
	}
	return turns;
}

function notReady() {
	return invalid("args", "text-generator: the session is not open yet", { message: messages.message("notReady") });
}

/** The name Pi Roam gives a session from its first message (the sessions plugin's `nameFrom`, which it doesn't export). */
export function firstMessageName(said: string): string {
	const words = said.replace(/[\s\p{Cc}]+/gu, " ").trim();
	if (words.length <= 100) return words;
	return words.slice(0, /[\uD800-\uDBFF]/.test(words[99]!) ? 99 : 100).trimEnd();
}
