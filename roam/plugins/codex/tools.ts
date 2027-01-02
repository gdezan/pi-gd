import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import { bool, forbidden, invalid, method, obj, opt, sessionOf, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { ExecutionEnv, ImageProcessor } from "@earendil-works/pi-roam/v1/worker";
import { chord, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, inEffectAt, type KindToolsDeclaration } from "@earendil-works/pi-roam/v1/worker/harness";
import type { AudioCache } from "./audio-cache.ts";
import type { CodexTransport } from "./codex-transport.ts";
import { Change, Choice, CodexKind, ConversationCodex, codex, Settings, SettingsChange, Status } from "./contract.ts";

const Connections = obj({ openaiOAuth: bool(), codexOAuth: bool(), openaiApiKey: bool() });
export const Engine = codex.local("engine", {
	version: 1,
	params: {},
	members: { connections: method(obj({}), Connections) },
});
export const tools: KindToolsDeclaration = {
	description: "Codex settings, speed, verbosity and Persistent reasoning.",
	tools: ({ here }) => [
		defineTool({
			name: "settings",
			description:
				"Read Pi-wide Codex defaults, media directory, video backend and image billing route under settings, plus the OpenAI OAuth, Codex OAuth and API key sign-ins visible here under connections.",
			parameters: obj({}),
			structuredOutputSchema: obj({ settings: Settings, connections: Connections }),
			replay: "safe",
			execute: async (_, __, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await inEffectAt(here, undefined, CodexKind, ctx);
						const read = ref && withTicks(ref, "read");
						if (!read) throw forbidden("Cannot read Codex settings.");
						const engine = await ctx.get(Engine, {});
						return { settings: read.settings.value, connections: await engine.connections({}, ctx) };
					}, context),
				),
		}),
		defineTool({
			name: "configure-settings",
			description:
				"Change Pi-wide defaults only when asked (Admin). imageAccess api bills the OpenAI API key instead of the subscription.",
			parameters: SettingsChange,
			structuredOutputSchema: Settings,
			execute: async (change, _, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await inEffectAt(here, undefined, CodexKind, ctx);
						const edit = ref && withTicks(ref, "configure");
						if (!edit) throw forbidden("Admin required to change Codex settings.");
						return edit.setFields(change, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "status",
			description:
				"Reads whether Persistent reasoning is available and selected in this conversation, and the underlying model and regular thinking level. lastRequest is the latest OpenAI request prepared on this worker, before dispatch. A deadline and effort disabled indicate Persistent.",
			parameters: obj({}),
			structuredOutputSchema: Status,
			replay: "safe",
			execute: async (_, api, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await ctx.get(ConversationCodex, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const read = withTicks(ref, "read");
						if (!read) throw forbidden("You cannot read this conversation.");
						return read.status({}, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "configure",
			description:
				"Set speed (priority is Fast), verbosity or persistent for this conversation when asked. null inherits Pi defaults. Persistent requires Astra with ChatGPT login. Fast and Persistent can cost more.",
			parameters: Change,
			structuredOutputSchema: Status,
			execute: async (change, api, context) =>
				answered(
					await chord(async (ctx) => {
						const ref = await ctx.get(ConversationCodex, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const edit = withTicks(ref, "configure");
						if (!edit) throw forbidden("You cannot configure this conversation.");
						return edit.change(change, ctx);
					}, context),
				),
		}),
		defineTool({
			name: "next",
			description:
				"Read the start screen choice of the person who started this turn, in this session's parent workspace. Only when asked: on:true selects Persistent for their next session matching this conversation's Astra provider and thinking level; on:false clears it. Does not change this conversation.",
			parameters: obj({ on: opt(bool()) }),
			structuredOutputSchema: obj({ choice: Choice }),
			execute: async ({ on }, api, context) => {
				const workspace = here.info.value.parent;
				const first = (await api.snapshot(LiveDoc, api.conversationId, context))?.run?.first;
				const author =
					first === undefined ? undefined : inputAuthor(await api.commit((tx) => tx.entry(first), context));
				if (author?.kind !== "person" || !workspace)
					throw forbidden("Only a turn started by a person can access the start screen.");
				return answered(
					await chord(async (ctx) => {
						const mode = await inEffectAt(here, undefined, CodexKind, ctx);
						const use = mode && withTicks(mode, "use");
						if (!use) throw forbidden("You cannot access the start screen choice.");
						const target = { workspace, person: author.person };
						if (!on)
							return { choice: await use.pending(on === false ? { ...target, choice: null } : target, ctx) };
						const ref = await ctx.get(ConversationCodex, {
							session: sessionOf(here.info.value.workspace),
							conversation: conversationKey(api.conversationId),
						});
						const status = await withTicks(ref, "read")?.status({}, ctx);
						if (!status?.available || !status.model)
							throw invalid("args", "Choose GPT-6.3 Astra with ChatGPT sign-in first.");
						return { choice: await use.pending({ ...target, choice: status.model }, ctx) };
					}, context),
				);
			},
		}),
	],
};

export type Media = {
	providerId?: string;
	files: MediaFiles;
	settings: Settings;
	transport: CodexTransport;
	cache: AudioCache;
	images: ImageProcessor;
	astra: boolean;
	signal?: AbortSignal;
};
export function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: Error }) {
	if (!result.ok) throw result.error;
	return result.value;
}
export class MediaFiles {
	readonly env: ExecutionEnv;
	readonly ctx: Context;
	private readonly root: string;
	constructor(env: ExecutionEnv, ctx: Context, root: string) {
		this.env = env;
		this.ctx = ctx;
		this.root = root;
	}
	path(folder: string, extension: string) {
		return join(this.root, folder, `${randomUUID()}.${extension}`);
	}
	async read(path: string, max = 512 * 1024 * 1024) {
		const info = unwrap(await this.env.fileInfo(path, this.ctx));
		if (info.size > max) throw new Error(`${path} exceeds ${max} bytes.`);
		const bytes = unwrap(await this.env.readBinaryFile(path, this.ctx));
		if (bytes.length > max) throw new Error("File grew during read.");
		return bytes;
	}
	async absolute(path: string) {
		return unwrap(await (this.env.canonicalPath?.(path, this.ctx) ?? this.env.absolutePath(path, this.ctx)));
	}
	async save(path: string, bytes: Uint8Array) {
		const dir = dirname(path);
		unwrap(await this.env.createDir(dir, { recursive: true }, this.ctx));
		const tmp = join(dir, `.codex-${randomUUID()}`);
		try {
			unwrap(await this.env.writeFile(tmp, bytes, this.ctx));
			unwrap(await this.env.renameFile(tmp, path, this.ctx));
		} finally {
			await this.env.remove(tmp, { force: true }, this.ctx);
		}
		return this.absolute(path);
	}
}
