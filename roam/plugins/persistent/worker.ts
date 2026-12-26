import { type Context, contribute, defineFacet, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { admitBySessionAccess, chord, defineDoc, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import {
	type InterfaceHeld,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ASTRA, ConversationMode, Mode, matches, persistent, type Status, supported } from "./contract.ts";
import { persistentRequest } from "./request.ts";
import { tools } from "./tools.ts";

type Choices = Record<string, ModelChoice | null>;
const Saved = defineDoc<{ choices: Choices }>({
	kind: persistent.id("choices"),
	version: 1,
	scope: "session",
	initial: () => ({ choices: {} }),
	checkpointWhen: () => true,
});
type Control = (conversation: ConversationKey, on: boolean | undefined, ctx: Context) => Promise<Status>;
const Controls = persistent.registry<Control, Control | undefined>("control", { version: 1 });
const Current = persistent.registry<Choices, Choices>("current", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, Mode, tools);
	host.serve(Controls, { compose: (table) => table[0]?.value });
	host.serve(Current, { compose: (table) => table[0]?.value ?? {} });
	host.serve(
		ConversationMode,
		({ conversation }, _principal, _admitted, self) => {
			const control = self.registry(Controls);
			const use = async (on: boolean | undefined, ctx: Context) =>
				(await until(control, (now) => now !== undefined, ctx))!(conversation, on, ctx);
			return {
				chosen: () => self.derive([self.registry(Current)], ([all]) => all[conversation] ?? null),
				status: (_, ctx) => use(undefined, ctx),
				change: ({ on }, ctx) => use(on, ctx),
			};
		},
		{ admit: admitBySessionAccess(ConversationMode) },
	);

	contribute(host, persistent.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const current = self.writable<Choices>({});
		const latest = new Map<ConversationKey, NonNullable<Status["lastRequest"]>>();
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		const eligible = (model: ModelChoice | null) =>
			model?.model === ASTRA && supported(providers.find((each) => each.thing === model.provider)?.ref.info.value);
		const open = async (ctx: Context) => (await until(harness, (now) => now !== undefined && !now.closing, ctx))!;
		const read = async (ctx: Context) => {
			const saved = await (await open(ctx)).durable.snapshot(Saved, ctx);
			current.set(saved?.choices ?? {});
		};
		const put = async (key: ConversationKey, choice: ModelChoice | null, ctx: Context) => {
			const { durable } = await open(ctx);
			await durable.commit(async (tx) => {
				const saved = await tx.doc(Saved);
				saved.choices[key] = choice;
			}, ctx);
			current.set({ ...current.value, [key]: choice });
		};
		const selected = (key: ConversationKey) => {
			const now = settings.value;
			if (!now?.known || now.ended) return null;
			return now.conversations.get(key)?.model ?? (key === now.main ? now.model : null);
		};
		self.contribute(Current, current);
		self.contribute(Controls, async (key, on, ctx) => {
			const { durable } = await open(ctx);
			if (!(await durable.conversation(conversationId(key), ctx))) throw invalid("args", "Unknown conversation.");
			const model = selected(key);
			const available = eligible(model);
			if (on && !available) throw invalid("args", "Choose GPT-6.3 Astra with ChatGPT sign-in first.");
			if (on !== undefined) await put(key, on ? model : null, ctx);
			else await read(ctx);
			return {
				model,
				available,
				on: available && matches(current.value[key], model),
				lastRequest: latest.get(key) ?? null,
			};
		});
		thingHarness(self, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(self, Mode, (things, { here }) => {
			const held = things.at(-1);
			const use = held && withTicks(held.ref, "use");
			if (!use) return {};
			return {
				effect: async (durable, ctx) => current.set((await durable.snapshot(Saved, ctx))?.choices ?? {}),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, ctx) => {
							const key = conversationKey(api.conversationId);
							const model = selected(key);
							const now = settings.value;
							if (
								!now?.known ||
								key !== now.main ||
								!model ||
								!eligible(model) ||
								current.value[key] !== undefined ||
								messages.some((m) => m.role === "assistant")
							)
								return;
							const { items } = await api.entries({ order: "ascending" }, 10, undefined, ctx);
							const author = items.map((entry) => inputAuthor(entry)).find((a) => a !== undefined);
							const workspace = here.info.value.parent;
							if (author?.kind !== "person" || !workspace) return;
							const take = await chord(
								(c) => use.take({ workspace, person: author.person, choice: model }, c),
								ctx,
							);
							await put(key, take ? model : null, ctx);
						},
						beforeProviderRequest: async ({ model, payload }, api, ctx) => {
							const key = conversationKey(api.conversationId);
							const choice = current.value[key];
							if (model.id !== ASTRA) {
								latest.delete(key);
								return;
							}
							const number = (latest.get(key)?.number ?? 0) + 1;
							if (!choice || model.provider !== choice.provider || !matches(choice, selected(key))) {
								const effort = (payload as { reasoning?: { effort?: unknown } })?.reasoning?.effort;
								latest.set(key, { number, effort: typeof effort === "string" ? effort : null, deadline: null });
								return;
							}
							if (
								!eligible(choice) ||
								model.api !== "openai-responses" ||
								model.baseUrl !== "https://api.openai.com/v1"
							)
								throw new Error("Persistent reasoning requires the OpenAI ChatGPT sign-in.");
							const request = await persistentRequest(payload, api, ctx);
							latest.set(key, { number, effort: request.payload.reasoning.effort, deadline: request.deadline });
							return { payload: request.payload };
						},
					}),
				],
			};
		});
	});
});
