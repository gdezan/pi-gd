// The agent's two tools: what images the conversation holds, and the sequence shown beside the answer.
import { arr, type Context, contribute, defineFacet, described, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { IMAGES_MAX, IMAGES_MIN, type Item, LIST_TOOL, type Sequence, SHOW_TOOL } from "./contract.ts";
import { sequencePlugin } from "./plugin.ts";
import { EntryReader, FileSearch, type Found, fullPath, imageId } from "./sources.ts";

/** Entries read at a time, and at most: some hold megabytes of images. */
const PAGE = 50;
const SCAN_MAX = 5_000;
const LISTED_MAX = 40;

const SHOW_DESCRIPTION =
	"Shows the person related images from different tool calls as one labeled sequence, where they can compare two at " +
	"full size and open the call or file each came from. Call it right before the answer the images support, for a " +
	"before and after, a design and its result, or steps of one flow. Put only images of one subject in a sequence, in " +
	"the order to look at them; make one sequence per subject. Name each image by the `path` of its file, or by its " +
	`\`image\` id from ${LIST_TOOL} when it has no file, or when its file was overwritten since. The result says which ` +
	"images could not be found.";

const LIST_DESCRIPTION =
	"Lists the images of this conversation, newest first: the ones that results and the person's messages hold, each " +
	`with the \`image\` id ${SHOW_TOOL} takes, and the image files that calls named.`;

export default defineFacet((host) => {
	contribute(host, sequencePlugin.id("agent"), (self) => {
		const harness = self.registry(SessionHarness);
		const open = () => harness.value;
		self.contribute(HarnessPlugins, [
			defineExtension({ name: sequencePlugin.id("agent"), tools: [showTool(open), listTool(open)] }),
		]);
	});
});

type Open = () => OpenHarness | undefined;
type Api = Pick<ToolExecutionApi, "conversationId" | "env">;

function showTool(open: Open) {
	return defineTool({
		name: SHOW_TOOL,
		direct: true,
		// A script's call keeps no details, and the card is drawn from them.
		callers: ["model"],
		description: SHOW_DESCRIPTION,
		parameters: obj({
			title: described(str({ min: 1, max: 120 }), "What the images show together, in a few words."),
			images: arr(
				obj({
					label: described(str({ min: 1, max: 80 }), 'What this image is in the sequence: "Before", "Design".'),
					path: opt(described(str({ min: 1, max: 4096 }), "The image's file.")),
					image: opt(
						described(
							str({ pattern: "^[0-9]+\\.[0-9]+\\.[0-9]+$" }),
							`An id from ${LIST_TOOL}, instead of a path.`,
						),
					),
				}),
				{ min: IMAGES_MIN, max: IMAGES_MAX },
			),
		}),
		replay: "safe",
		execute: async ({ title, images }, api, context) => {
			const wrong = images.findIndex(({ path, image }) => (path === undefined) === (image === undefined));
			if (wrong !== -1) return { ...said(`Image ${wrong + 1} needs either \`path\` or \`image\`.`), isError: true };
			const cwd = api.env?.cwd ?? "/";
			const searches = new Map<string, FileSearch>();
			for (const { path } of images)
				if (path !== undefined && !searches.has(path))
					searches.set(path, new FileSearch(path, cwd, await modifiedAt(api, fullPath(cwd, path), context)));
			const ids = new Set(images.flatMap(({ image }) => image ?? []));
			const byId = new Map<string, Found>();
			const pending = () => ids.size > byId.size || [...searches.values()].some(({ done }) => !done);
			await scan(open(), api, context, (found) => {
				for (const search of searches.values()) search.take(found);
				for (const part of found.images) if (ids.has(imageId(part))) byId.set(imageId(part), found);
				return pending();
			});
			const items = images.map(({ label, path, image }): Item => {
				if (path !== undefined) {
					const search = searches.get(path)!;
					return { label, path: search.path, ...search.answer() };
				}
				const found = byId.get(image!);
				return {
					label,
					path: found?.file === undefined ? null : fullPath(cwd, found.file),
					picture: found?.images.find((part) => imageId(part) === image) ?? { kind: "missing" },
					source: found?.source ?? null,
				};
			});
			const details: Sequence = {
				title,
				call: api.callId,
				conversation: String(api.conversationId),
				items,
			};
			return { ...said(report(items)), details, isError: items.every(({ picture }) => picture.kind === "missing") };
		},
	});
}

function listTool(open: Open) {
	return defineTool({
		name: LIST_TOOL,
		direct: true,
		description: LIST_DESCRIPTION,
		parameters: obj({}),
		replay: "safe",
		execute: async (_args, api, context) => {
			const lines: string[] = [];
			const cwd = api.env?.cwd ?? "/";
			await scan(open(), api, context, ({ source, images, files, file, at }) => {
				const from = `${source.kind === "call" ? source.tool : "the person's message"}, ${new Date(at).toISOString()}`;
				for (const part of images)
					lines.push(
						`image ${imageId(part)}: ${file === undefined ? "" : `${fullPath(cwd, file)}, `}from ${from}`,
					);
				for (const path of new Set(files))
					if (path !== file || images.length === 0) lines.push(`file ${fullPath(cwd, path)}: from ${from}`);
				return lines.length < LISTED_MAX;
			});
			return said(lines.length === 0 ? "This conversation has no images." : lines.slice(0, LISTED_MAX).join("\n"));
		},
	});
}

const said = (text: string) => ({ output: [{ type: "text" as const, text }] });

/** Hands `take` the conversation's calls and messages, newest first, until it answers `false`. */
async function scan(
	open: OpenHarness | undefined,
	{ conversationId }: Api,
	context: Context,
	take: (found: Found) => boolean,
): Promise<void> {
	const conversation = await open?.durable.conversation(conversationId, context);
	if (conversation === undefined) return;
	const reader = new EntryReader();
	let page = await conversation.entries({ order: "descending" }, PAGE, undefined, context);
	for (let read = 0; ; ) {
		for (const entry of page.items) for (const found of reader.take(entry)) if (!take(found)) return;
		read += page.items.length;
		if (page.next === undefined || read >= SCAN_MAX) return;
		page = await conversation.entries({ order: "descending" }, PAGE, page.next, context);
	}
}

/** When file `path` changed last, in whole milliseconds; none when the agent can't see a file there. */
async function modifiedAt({ env }: Api, path: string, context: Context): Promise<number | undefined> {
	const info = await env?.fileInfo(path, context);
	return info?.ok && info.value.kind === "file" ? Math.floor(info.value.mtimeMs) : undefined;
}

function report(items: readonly Item[]): string {
	const lines = items.map(({ label, picture, source }, index) => {
		const from =
			source === null ? "no call names it" : source.kind === "call" ? `from ${source.tool}` : "from a message";
		return `${index + 1}. ${label}: ${picture.kind === "missing" ? "not found, shown as unavailable" : "shown"}, ${from}`;
	});
	return `The person sees the sequence here, so don't repeat it in your answer.\n${lines.join("\n")}`;
}
