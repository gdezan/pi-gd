// The agents' tools: the same switches people turn in Settings, and the snoozes they set in the sidebar.
import {
	arr,
	bool,
	type Ctx,
	contribute,
	defineFacet,
	described,
	type EpochMs,
	type FacetSelf,
	forbidden,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	SessionId,
	str,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord, type ImageProcessor, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { citationsWorker } from "./citations/worker.ts";
import { GdUiKind, LookChange, LookConfig } from "./contract.ts";
import { favoriteModelsWorker } from "./favorite-models/worker.ts";
import { foldersWorker } from "./folders/worker.ts";
import { iconPng } from "./icon-png.ts";
import {
	ICONS,
	IdentityKind,
	IMAGE_SIZE,
	ImageList,
	PNG_MAX_BASE64,
	ProjectIcon,
	ToolIconChoice,
	ToolPreview,
} from "./identity.ts";
import { PIECES_FOR_AGENTS, SIZES_FOR_AGENTS } from "./piece-words.ts";
import type { Look } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";
import { sessionWordsWorker } from "./session-words.worker.ts";
import type { Sizes } from "./sizes.ts";

type Here = SessionObjects["here"];

const configOf = (thing: { readonly look: { readonly value: Look }; readonly sizes: { readonly value: Sizes } }) => ({
	...thing.look.value,
	sizes: thing.sizes.value,
});

export default defineFacet((host, self) => {
	thingTools(self, GdUiKind, {
		description:
			"gd-ui, the look of Pi Roam's Coding app: read and turn on or off each of its pieces, set its text sizes, and snooze sessions in its sidebar.",
		tools: ({ here }) => [config(here), configure(here), snoozed(here), snooze(here), wake(here)],
	});
	contribute(host, gdUiPlugin.id("identity-tools"), (part) =>
		identityTools(part, part.registry(WorkerRuntime).value.images),
	);
	favoriteModelsWorker(self);
	foldersWorker(self);
	citationsWorker(self);
	contribute(host, gdUiPlugin.id("session-words"), sessionWordsWorker);
});

function identityTools(self: FacetSelf, images: ImageProcessor) {
	const decode = async (bytes: Buffer, mime: string) => {
		const result = await images.prepare(bytes, mime, {
			maxWidth: IMAGE_SIZE,
			maxHeight: IMAGE_SIZE,
			maxBytes: PNG_MAX_BASE64,
		});
		if (!result) throw invalid("args", "Cannot decode this project image.");
	};
	thingTools(self, IdentityKind, {
		description:
			"Project sidebar icons. Omit workspace for this session’s project, or give a project workspace from pi__things__workspace__workspaces. Access is checked at that project.",
		tools: ({ here }) => [
			defineTool({
				name: "read",
				description: "Read the project icon (null for the default folder) and the built-in icon names.",
				parameters: obj({ workspace: opt(WorkspaceId) }),
				structuredOutputSchema: obj({ icon: ProjectIcon, choices: arr(str()) }),
				replay: "safe",
				execute: async ({ workspace }, _api, context) =>
					answered(
						await chord(
							async (ctx) => ({
								icon: (await identity(here, workspace, "read", ctx)).icon.value,
								choices: [...ICONS],
							}),
							context,
						),
					),
			}),
			defineTool({
				name: "images",
				description:
					"Search the selected project's folder for icon images by name or relative path. Up to 200 matches. Omit query to browse.",
				parameters: obj({ query: opt(str({ max: 4096 })), workspace: opt(WorkspaceId) }),
				structuredOutputSchema: ImageList,
				replay: "safe",
				execute: async ({ workspace, ...args }, _api, context) =>
					answered(
						await chord(async (ctx) => (await identity(here, workspace, "edit", ctx)).images(args, ctx), context),
					),
			}),
			defineTool({
				name: "preview",
				description:
					"Read an icon candidate from images: its project-relative path, MIME type, base64 image data (up to 256 KiB before encoding) and revision for set.",
				parameters: obj({ path: str({ min: 1, max: 4096 }), workspace: opt(WorkspaceId) }),
				structuredOutputSchema: ToolPreview,
				replay: "safe",
				execute: async ({ workspace, ...args }, _api, context) =>
					answered(
						await chord(async (ctx) => {
							const edit = await identity(here, workspace, "edit", ctx);
							const { picture, revision } = await edit.preview(args, ctx);
							return { ...picture, revision };
						}, context),
					),
			}),
			defineTool({
				name: "set",
				description: `Change the selected project's sidebar icon. Give {path: "assets/logo.png"} from images to share a copy of a project file (include revision from preview alongside path to refuse changes), a built-in name or {png: base64} for a ${IMAGE_SIZE} × ${IMAGE_SIZE} PNG (no URL prefix, up to 24 KiB).`,
				parameters: obj({ icon: ToolIconChoice, workspace: opt(WorkspaceId) }),
				structuredOutputSchema: obj({}),
				execute: async (args, _api, context) => {
					const { workspace, icon } = args;
					if (typeof icon !== "string" && "path" in icon) {
						await chord(async (ctx) => {
							const edit = await identity(here, workspace, "edit", ctx);
							const file = { path: icon.path };
							const { picture, revision } = await edit.preview(file, ctx);
							if (picture.mime !== "image/svg+xml" && picture.mime !== "image/x-icon")
								await decode(Buffer.from(picture.data, "base64"), picture.mime);
							await edit.set({ icon: file, revision: icon.revision ?? revision }, ctx);
						}, context);
						return answered({});
					}
					if (typeof icon !== "string") await decode(iconPng(icon.png), "image/png");
					await chord(async (ctx) => (await identity(here, workspace, "edit", ctx)).set({ icon }, ctx), context);
					return answered({});
				},
			}),
			defineTool({
				name: "reset",
				description: "Restore the project’s default folder icon.",
				parameters: obj({ workspace: opt(WorkspaceId) }),
				structuredOutputSchema: obj({}),
				execute: async ({ workspace }, _api, context) => {
					await chord(async (ctx) => (await identity(here, workspace, "edit", ctx)).reset({}, ctx), context);
					return answered({});
				},
			}),
		],
	});
}

function config(here: Here) {
	return defineTool({
		name: "config",
		description: `Reads which pieces of gd-ui are on and its text sizes, one set for the whole Pi. ${PIECES_FOR_AGENTS} ${SIZES_FOR_AGENTS}`,
		parameters: obj({}),
		structuredOutputSchema: LookConfig,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => configOf(await look(here, "read", ctx)), context)),
	});
}

function configure(here: Here) {
	return defineTool({
		name: "configure",
		description:
			"Turns pieces of gd-ui on or off and sets its text sizes, for the whole Pi: what you give changes, the rest " +
			`stays. Every open page follows at once. ${PIECES_FOR_AGENTS} ${SIZES_FOR_AGENTS} Answers them all as they are now.`,
		parameters: LookChange,
		structuredOutputSchema: LookConfig,
		execute: async (change, _api, context) => {
			if (Object.keys(change).length === 0)
				throw invalid("args", "gd-ui: give at least one piece or size to change");
			return answered(
				await chord(async (ctx) => {
					const edit = await look(here, "edit", ctx);
					await edit.change(change, ctx);
					return configOf(edit);
				}, context),
			);
		},
	});
}

const Session = described(
	SessionId,
	"The session: the `workspace` of a row of pi__things__workspace__workspaces of kind `pi__sessions__session`.",
);
const Snoozed = obj({
	sessions: arr(
		obj({
			session: SessionId,
			until: described(str(), "When it comes back, as an ISO 8601 time."),
			ended: described(bool(), "That time has come, and nobody has opened the session since."),
		}),
	),
});

function snoozed(here: Here) {
	return defineTool({
		name: "snoozed",
		description:
			"Lists the snoozed sessions, the next to come back first. A snoozed session is folded away in the sidebar until " +
			"its time, or until it asks something or fails. Its agents keep working.",
		parameters: obj({}),
		structuredOutputSchema: Snoozed,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const { snoozes } = await look(here, "read", ctx);
					const now = Date.now();
					const sessions = Object.entries(snoozes.value)
						.sort(([, a], [, b]) => a.until - b.until)
						.map(([session, { until }]) => ({
							session: session as SessionId,
							until: new Date(until).toISOString(),
							ended: until <= now,
						}));
					return { sessions };
				}, context),
			),
	});
}

function snooze(here: Here) {
	return defineTool({
		name: "snooze",
		description:
			"Folds a session away in the sidebar until a time, for everyone in this Pi. It comes back then, or sooner if it " +
			"asks something or fails. Give `minutes` or `until`. Only when you were asked to.",
		parameters: obj({
			session: Session,
			minutes: opt(described(int({ min: 1, max: 525_600 }), "How long from now.")),
			until: opt(described(str({ max: 40 }), "An ISO 8601 time with its offset: 2027-01-04T09:00:00+01:00.")),
		}),
		structuredOutputSchema: obj({ until: str() }),
		execute: async ({ session, minutes, until }, _api, context) => {
			if ((minutes === undefined) === (until === undefined))
				throw invalid("args", "gd-ui: give either `minutes` or `until`");
			const end = minutes === undefined ? Date.parse(until!) : Date.now() + minutes * 60_000;
			if (Number.isNaN(end)) throw invalid("args", "gd-ui: `until` is no ISO 8601 time");
			await chord(
				async (ctx) => (await look(here, "edit", ctx)).snooze({ session, until: end as EpochMs }, ctx),
				context,
			);
			return answered({ until: new Date(end).toISOString() });
		},
	});
}

function wake(here: Here) {
	return defineTool({
		name: "wake",
		description: "Ends a session's snooze: it is back in the sidebar now.",
		parameters: obj({ session: Session }),
		structuredOutputSchema: obj({}),
		execute: async ({ session }, _api, context) => {
			await chord(async (ctx) => (await look(here, "edit", ctx)).wake({ session }, ctx), context);
			return answered({});
		},
	});
}

async function look<T extends "read" | "edit">(here: Here, tick: T, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await inEffectAt(here, undefined, GdUiKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`gd-ui: you may not ${tick} its look (${ROLE_FIX})`);
	return given;
}

async function identity<T extends "read" | "edit">(
	here: Here,
	workspace: WorkspaceId | undefined,
	tick: T,
	ctx: Ctx<PiRoamPrincipal>,
) {
	const thing = await inEffectAt(here, workspace, IdentityKind, ctx);
	if (thing === undefined) throw invalid("args", "No project icon is available at this workspace.");
	const given = withTicks(thing, tick);
	if (given === undefined) throw forbidden(`gd-ui: you may not ${tick} this project's icon (${ROLE_FIX})`);
	return given;
}
