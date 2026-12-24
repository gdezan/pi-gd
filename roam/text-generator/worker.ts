// The text generator on a session's worker: it names a new session after its first message, and suggests the next
// prompt after each answer of the main conversation. Neither ever holds up a run: each works beside it.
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
import { conversationId, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	admitBySessionAccess,
	defineExtension,
	type EntryRecord,
	GenerationTask,
	hook,
	type Models,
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
import { TextWriter } from "./contract.worker.ts";
import { messages } from "./messages.ts";
import { write } from "./model-writer.ts";
import { textGeneratorPlugin } from "./plugin.ts";
import { type Ask, nameAsk, nameIn, saidOf, suggestionAsk, suggestionIn, type Turn, turnOf } from "./prompts.ts";
import { AnyWriter, SessionNames, SuggestionNow } from "./registries.ts";
import { textGeneratorTools } from "./tools.ts";

const WRITE_MS = 45_000;
/** How many entries one read takes, and how many reads look for messages: a long run is hundreds of tool rounds. */
const PAGE = 200;
const PAGES = 20;
/** How many of the newest messages a suggestion reads. */
const SUGGESTION_TURNS = 6;

export default defineFacet((host, facet) => {
	thingTools(facet, TextGeneratorKind, textGeneratorTools);
	host.serve(SuggestionNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(SessionNames, { compose: (table) => table[0]?.value });
	host.serve(AnyWriter, { compose: (table) => table[0]?.value });
	host.serve(TextWriter, (_params, self) => {
		const writer = self.registry(AnyWriter);
		return { write: async (ask, ctx) => (await until(writer, (now) => now !== undefined, ctx))!(ask, ctx) };
	});
	host.serve(
		SessionText,
		(_params, _principal, _admitted, self) => {
			const suggestion = self.registry(SuggestionNow);
			const names = self.registry(SessionNames);
			return {
				suggestion: () => self.derive([suggestion], ([now]) => now),
				regenerateName: async (_args, ctx) => {
					const writer = await until(names, (now) => now !== undefined, ctx);
					await writer!.regenerate(ctx);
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
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		let models: Models | undefined;
		let generator = () => DEFAULT_SETTINGS;
		let suggesting: AbortController | undefined;
		let nameChecked = false;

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

		const suggest = async (answer: number, context: Context) => {
			const main = known()?.main;
			const newest = await entries("descending", SUGGESTION_TURNS, context);
			const lastInput = newest.find((entry) => inputAuthor(entry) !== undefined);
			// A webhook's news, a subagent's report or another session's message: nobody is typing here.
			if (main === undefined || inputAuthor(lastInput)?.kind !== "person") return;
			const text = suggestionIn(await ask(suggestionAsk(turnsOf(newest).slice(-SUGGESTION_TURNS)), context));
			if (text === undefined || context.abortSignal?.aborted === true) return;
			suggestion.set({ conversation: main, answer, text });
		};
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
		self.contribute(SessionNames, {
			regenerate: async (context) => {
				const bounded = withTimeout(context);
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
						beforeRequest: (_request, api) => {
							if (conversationKey(api.conversationId) !== known()?.main) return undefined;
							models = api.models;
							clearSuggestion();
							if (!nameChecked) {
								nameChecked = true;
								if (generator().names)
									beside("naming a session", () => nameNew(withTimeout(BACKGROUND_CONTEXT)));
							}
							return undefined;
						},
						onRunEnd: (end, api) => {
							if (conversationKey(api.conversationId) !== known()?.main) return;
							clearSuggestion();
							if (end.kind !== "answered" || end.reason !== "answer" || end.cut !== undefined) return;
							if (!generator().suggestions) return;
							models = api.models;
							const stop = new AbortController();
							suggesting = stop;
							beside("suggesting the next prompt", async () => {
								try {
									await suggest(end.answer, withTimeout(withAbortSignal(stop.signal, BACKGROUND_CONTEXT)));
								} catch (error) {
									if (!stop.signal.aborted) throw error;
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

function withTimeout(context: Context): Context {
	const timeout = AbortSignal.timeout(WRITE_MS);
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
