import { join } from "node:path";
import { type Context, defineFacet, forbidden, invalid, until, withTicks } from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, type ModelProviderInfo } from "@earendil-works/pi-roam/v1/providers";
import {
	admitBySessionAccess,
	chord,
	defineDoc,
	type EntryId,
	GenerationTask,
	hook,
	type ToolExecutionApi,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	type HarnessTool,
	type InterfaceHeld,
	managedPart,
	SessionHarness,
	SessionSettings,
	switchesTools,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AudioCache } from "./audio-cache.ts";
import { CodexTransport } from "./codex-transport.ts";
import {
	ASTRA,
	type AudioClipRef,
	type Change,
	CodexKind,
	CodexToolsKind,
	type Config,
	ConversationCodex,
	codex,
	connection,
	EMPTY_CONFIG,
	MEDIA_TOOLS,
	matches,
	type Settings,
	type Status,
	supported,
} from "./contract.ts";
import { resolveAnalyzer } from "./media/analysis.ts";
import { ImageParams, image } from "./media/image.ts";
import { SoundParams, sound } from "./media/sound.ts";
import { HostedVideoDecoder, LocalFfmpegDecoder, VideoParams, video } from "./media/video.ts";
import { type Clips, rewrite } from "./request-pipeline.ts";
import { Engine, type Media, MediaFiles, tools } from "./tools.ts";

function supportsAudio(modelId: string, info: ModelProviderInfo | undefined) {
	return modelId === ASTRA && connection(info) === "codexOAuth";
}

type Choices = Record<string, Config & { persistentDecided?: boolean }>;
function publicConfig({ persistentDecided: _, ...config }: Choices[string] = EMPTY_CONFIG): Config {
	return config;
}
const Saved = defineDoc<{ choices: Choices }>({
	kind: codex.id("choices"),
	version: 1,
	scope: "session",
	initial: () => ({ choices: {} }),
	checkpointWhen: () => true,
});
type Control = (conversation: ConversationKey, change: Change | undefined, ctx: Context) => Promise<Status>;
const Controls = codex.registry<Control, Control | undefined>("control", { version: 1 });
const Current = codex.registry<Choices, Choices>("current", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, CodexKind, tools);
	switchesTools(facet, CodexToolsKind, {
		description: "Manage Codex image, sound and video tool switches.",
		names: MEDIA_TOOLS,
		seed: "Codex tools",
	});
	host.serve(Controls, { compose: (table) => table[0]?.value });
	host.serve(Current, { compose: (table) => table[0]?.value ?? {} });
	host.serve(
		ConversationCodex,
		({ conversation }, _principal, _admitted, self) => {
			const control = self.registry(Controls);
			const use = async (change: Change | undefined, ctx: Context) =>
				(await until(control, (now) => now !== undefined, ctx))!(conversation, change, ctx);
			return {
				config: () => self.derive([self.registry(Current)], ([all]) => publicConfig(all[conversation])),
				status: (_, ctx) => use(undefined, ctx),
				change: use,
			};
		},
		{ admit: admitBySessionAccess(ConversationCodex) },
	);

	host.serve(Engine, (_, self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const current = self.writable<Choices>({});
		const latest = new Map<ConversationKey, NonNullable<Status["lastRequest"]>>();
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		const providerInfo = (id: string) => providers.find((p) => p.thing === id)?.ref.info.value;
		const canPersist = (model: ModelChoice | null) =>
			model?.model === ASTRA && supported(providerInfo(model.provider));
		const canListen = (model: ModelChoice | null) =>
			model !== null && supportsAudio(model.model, providerInfo(model.provider));
		const open = async (ctx: Context) => (await until(harness, (now) => now !== undefined && !now.closing, ctx))!;
		const put = async (key: ConversationKey, patch: Partial<Config>, ctx: Context) => {
			const { durable } = await open(ctx);
			const config = await durable.commit(async (tx) => {
				const saved = await tx.doc(Saved);
				const next = { ...(saved.choices[key] ?? EMPTY_CONFIG), ...patch };
				if (patch.persistent !== undefined) next.persistentDecided = true;
				saved.choices[key] = next;
				return next;
			}, ctx);
			current.set({ ...current.value, [key]: config });
		};
		const selected = (key: ConversationKey) => {
			const now = settings.value;
			if (!now?.known || now.ended) return null;
			return now.conversations.get(key)?.model ?? (key === now.main ? now.model : null);
		};
		self.contribute(Current, current);
		self.contribute(Controls, async (key, change, ctx) => {
			const { durable } = await open(ctx);
			if (!(await durable.conversation(conversationId(key), ctx))) throw invalid("args", "Unknown conversation.");
			const model = selected(key);
			const available = canPersist(model);
			if (change?.persistent && !available)
				throw invalid("args", "Choose GPT-6.3 Astra with ChatGPT sign-in first.");
			if (change) {
				const { persistent, ...fields } = change;
				await put(
					key,
					persistent === undefined ? fields : { ...fields, persistent: persistent ? model : null },
					ctx,
				);
			} else current.set((await durable.snapshot(Saved, ctx))?.choices ?? {});
			return {
				model,
				available,
				persistent: available && matches(current.value[key]?.persistent, model),
				config: publicConfig(current.value[key]),
				lastRequest: latest.get(key) ?? null,
			};
		});
		thingHarness(self, ModelProvider, (things) => {
			providers = things;
			return {};
		});

		const { dir, images, host: worker, session } = self.registry(WorkerRuntime).value;
		const code = self.registry(ModelProviderCode);
		const cache = new AudioCache(join(dir, "codex-audio"));
		const clipsByTask = new Map<number, Clips>();
		const decoders = { hosted: new HostedVideoDecoder(), local: new LocalFfmpegDecoder() };
		let defaults: () => Settings | undefined = () => undefined;
		const provider = (access: Settings["imageAccess"]) =>
			providers.findLast(
				({ ref, granted }) =>
					granted.has("use") &&
					connection(ref.info.value) === (access === "subscription" ? "codexOAuth" : "openaiApiKey"),
			);
		const media = (api: ToolExecutionApi, ctx: Context): Media => {
			if (!api.env) throw new Error("Codex media requires a file environment.");
			const config = defaults();
			if (!config) throw forbidden("Codex settings are not available here.");
			const subscription = provider("subscription");
			const transport = new CodexTransport(
				async (access) => {
					const authorize = (access === "subscription" ? subscription : provider(access))?.ref.authorize;
					if (!authorize)
						throw forbidden(
							access === "api"
								? "Connect an OpenAI API key provider in Settings first."
								: "Connect an OpenAI Codex subscription provider in Settings first.",
						);
					return (await authorize({}, ctx)).auth;
				},
				fetch,
				ctx.abortSignal,
			);
			return {
				settings: config,
				providerId: subscription?.thing,
				files: new MediaFiles(api.env, ctx, config.mediaDir),
				transport,
				cache,
				images,
				astra: canListen(selected(conversationKey(api.conversationId))),
				signal: ctx.abortSignal,
			};
		};
		const direct: HarnessTool[] = [
			defineTool({
				name: "codex_image",
				direct: true,
				description:
					"Generate or edit one image with up to five references. Uses the configured billing route only. Subscription: PNG, auto size. OpenAI API: custom size, quality, complexity and format.",
				parameters: ImageParams,
				execute: async (args, api, ctx) =>
					image(args, media(api, ctx), api.callId, async (id) => {
						const [entry, message, part] = id.split(".").map(Number);
						const conversation = await (await open(ctx)).durable.conversation(api.conversationId, ctx);
						if (!conversation) return;
						const page = await conversation.entries(
							{ order: "descending", minEntryId: entry as EntryId, maxEntryId: entry as EntryId },
							1,
							undefined,
							ctx,
						);
						const content = page.items[0]?.model?.[message!]?.content;
						const found = typeof content === "string" ? undefined : content?.[part!];
						return found?.type === "image" ? found : undefined;
					}),
			}),
			defineTool({
				name: "codex_sound",
				direct: true,
				description:
					"Generate or extend audio with ChatGPT, recover or list tasks, browse and preview voices, or permanently save a voice with confirmation. Never repeat a generation after a disconnect: list tasks and recover the result. To check saved audio, call codex_video on the WAV with a question. It can ask Astra without switching models.",
				parameters: SoundParams,
				execute: async (args, api, ctx) => sound(args, media(api, ctx)),
			}),
			defineTool({
				name: "codex_video",
				direct: true,
				description:
					"Analyze video or audio (including saved WAVs). Auto uploads MP4/WebM to connected ChatGPT, else decodes locally. Omit local for WAV and other formats to use ffmpeg even under Hosted. With OpenAI Codex sign-in, Astra receives the selected samples directly or analyzes them in one separate request for other models, even after automatic local decoding. local:true or Local policy prevents upload and separate analysis. Pass nextCursor as cursor to continue.",
				parameters: VideoParams,
				execute: async (args, api, ctx) => {
					const { model } = await api.agent(ctx);
					const current = model && api.models.getModel(model.provider, model.modelId);
					return video(args, media(api, ctx), decoders, {
						showFrames: current?.input.includes("image") ?? false,
						analyzer: () =>
							resolveAnalyzer(worker, session, providers, (kind) => code.value.get(kind)?.value, ctx),
					});
				},
			}),
		];
		let nearest: string | undefined;
		thingHarness(self, CodexToolsKind, (things) => {
			const held = things.at(-1);
			nearest = held?.thing;
			const use = held && withTicks(held.ref, "use");
			if (!held || !use) return {};
			const disabled = use.disabled.value;
			return {
				tools: direct
					.filter((tool) => !disabled.some((name) => name === tool.name))
					.map(
						(tool): HarnessTool =>
							({
								...tool,
								execute: async (args, api, ctx) => {
									const live =
										held.thing === nearest &&
										held.ref.state.value.kind === "live" &&
										withTicks(held.ref, "use");
									if (!live || live.disabled.value.some((name) => name === tool.name))
										throw forbidden(`${tool.name} is not enabled here.`);
									return tool.execute(args, api, ctx);
								},
							}) as HarnessTool,
					),
				...managedPart(disabled),
				again: againWhen([use.disabled], (off) => off.toSorted().join()),
			};
		});
		thingHarness(self, CodexKind, (things, { here }) => {
			const held = things.at(-1);
			const use = held && withTicks(held.ref, "use");
			defaults = () => use?.settings.value;
			if (!use) return {};
			return {
				effect: async (durable, ctx) => current.set((await durable.snapshot(Saved, ctx))?.choices ?? {}),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, ctx) => {
							const key = conversationKey(api.conversationId);
							const model = selected(key);
							const clips: Clips = new Map();
							if (canListen(model))
								for (const message of messages) {
									if (
										message.role !== "toolResult" ||
										!["codex_sound", "codex_video"].includes(message.toolName)
									)
										continue;
									const refs = (message.details as { audio?: AudioClipRef[] } | undefined)?.audio;
									if (refs?.length) clips.set(message.toolCallId.split("|")[0]!, refs);
								}
							if (clips.size) clipsByTask.set(api.taskId, clips);
							else clipsByTask.delete(api.taskId);
							const now = settings.value;
							if (
								!now?.known ||
								key !== now.main ||
								!model ||
								!canPersist(model) ||
								current.value[key]?.persistentDecided ||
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
							await put(key, { persistent: take ? model : null }, ctx);
						},
						beforeProviderRequest: async ({ model, payload }, api, ctx) => {
							const key = conversationKey(api.conversationId);

							const config = current.value[key] ?? EMPTY_CONFIG;
							const info = providerInfo(model.provider);
							const route =
								(info?.providerType === "openai" &&
									model.api === "openai-responses" &&
									model.baseUrl === "https://api.openai.com/v1") ||
								(info?.providerType === "openai-codex" &&
									model.api === "openai-codex-responses" &&
									model.baseUrl === "https://chatgpt.com/backend-api");
							const persistent =
								model.id === ASTRA &&
								config.persistent?.provider === model.provider &&
								matches(config.persistent, selected(key));
							if (persistent && (!route || !supported(info)))
								throw new Error("Persistent requires ChatGPT sign-in.");
							if (!route) {
								latest.delete(key);
								return;
							}
							const request = await rewrite(
								payload,
								{
									modelId: model.id,
									speed: config.speed ?? use.settings.value.defaultSpeed,
									verbosity: config.verbosity ?? use.settings.value.defaultVerbosity,
									persistent,
									cache,
									clips: supportsAudio(model.id, info) ? clipsByTask.get(api.taskId) : undefined,
								},
								api,
								ctx,
							);
							latest.set(key, { number: (latest.get(key)?.number ?? 0) + 1, ...request.summary });
							return { payload: request.payload };
						},
						afterResponse: (_, api) => {
							clipsByTask.delete(api.taskId);
						},
					}),
				],
			};
		});
		return {
			connections: async () => {
				const connected = { openaiOAuth: false, codexOAuth: false, openaiApiKey: false };
				for (const { ref } of providers) {
					const method = connection(ref.info.value);
					if (method) connected[method] = true;
				}
				return connected;
			},
		};
	});
});
