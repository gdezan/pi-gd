// Prototypes: working directions of one design in one widget, for a person to flip through and choose from.
// Any agent can call `make_prototype` and `try_prototype` directly; prototype files stay outside the project.
import {
	appendedPath,
	arr,
	bool,
	type Context,
	described,
	invalid,
	lastName,
	obj,
	oneOf,
	opt,
	parentPath,
	pathBelow,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { WIDGET_BYTES_MAX, WidgetId, WidgetKind, WidgetVersion } from "@earendil-works/pi-roam/v1/html-widgets";
import { chord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	makeAsAgents,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DIRECTIONS } from "./contract.ts";
import { type Direction, prototypePage } from "./prototype-page.ts";

/** Three names of this length stand beside each other on a phone. */
const NAME_MAX = 12;
const SAYS_MAX = 100;

const Said = str({ min: 1, max: SAYS_MAX });
const Directions = arr(
	obj({
		name: described(str({ min: 1, max: NAME_MAX }), "One or two words for the idea, never a letter or a number"),
		axis: described(Said, "What it does differently, in a phrase"),
		wins: described(Said, "When it is the right choice; the page puts `Best for` before it"),
		costs: described(Said, "What it costs; the page puts `Cost` before it"),
		file: described(str({ min: 1 }), "Its HTML file: a full path outside your folder"),
	}),
	DIRECTIONS,
);

const PREFIX = "prototype-";
/** The one folder of a session's prototypes, in the machine's temporary folder. */
export const prototypeFolderName = (session: SessionId) => `${PREFIX}${session}`;

/** The full path of `prototypeFolderName`, by where the machine's temporary folder really is. It need not be there yet. */
export async function prototypeFolder(
	env: ExecutionEnv,
	session: SessionId,
	context: Context,
): Promise<string | undefined> {
	const made = await env.createTempDir(PREFIX, context);
	if (!made.ok) return undefined;
	await env.remove(made.value, { recursive: true }, context);
	const placed = await env.canonicalPath(parentPath(made.value)!, context);
	return placed.ok ? appendedPath(placed.value, prototypeFolderName(session)) : undefined;
}

/**
 * Whether `path` lies in `folder`, a session's own of `prototypeFolder`, and in no project: the one place to write in
 * while a design is open. Judged by where it really is, so that no link leads out of it, and before anything is written.
 */
export async function inPrototypeFolder(
	env: ExecutionEnv,
	folder: string,
	path: unknown,
	context: Context,
): Promise<boolean> {
	const project = await env.canonicalPath(env.cwd, context);
	if (!project.ok || pathBelow(project.value, folder) || pathBelow(folder, project.value)) return false;
	if (typeof path !== "string") return false;
	// As `write` and `edit` place it: only the machine knows what `~`, or a leading `/` on Windows, stands for.
	const full = await env.absolutePath(path, context);
	if (!full.ok) return false;
	const rest: string[] = [];
	for (let at = full.value; at !== parentPath(at); at = parentPath(at)!) {
		// What is not there yet lies below the first folder that is. A link to nothing is there.
		const there = await env.fileInfo(at, context);
		if (!there.ok) {
			if (there.error.code !== "not_found") return false;
			rest.unshift(lastName(at));
			continue;
		}
		const found = await env.canonicalPath(at, context);
		const names = found.ok ? pathBelow(folder, [found.value, ...rest].join("/")) : undefined;
		return names !== undefined && names.length > 0 && !(await inCheckout(env, folder, names, context));
	}
	return false;
}

/** Whether a repository or a worktree begins at `folder`, or on the way to its file `names`. */
async function inCheckout(env: ExecutionEnv, folder: string, names: readonly string[], context: Context) {
	for (let depth = 0; depth < names.length; depth++) {
		const git = await env.fileInfo([folder, ...names.slice(0, depth), ".git"].join("/"), context);
		if (git.ok || git.error.code !== "not_found") return true;
	}
	return false;
}

export function makePrototype(here: SessionObjects["here"]) {
	return defineTool({
		name: "make-prototype",
		description:
			"Puts the working directions of one design into one widget: one direction at a time over the whole frame, with " +
			"its name, strength and cost, and a picker for the pointer, a finger and the keys 1 to 5, Left and Right, and R with `replay`. " +
			"Give exactly as many `directions` as your brief or the person asks for, 2 to 5. Where they name no number give three, or two where a third would repeat one. " +
			`\`widget\`, from an earlier answer, gets a new version instead. Answers \`widget\`, \`version\` and \`path\`, ` +
			"a copy of the page to look at with try-prototype.\n" +
			"Each `file` is a fragment of HTML with its `<style>` and `<script>` inline and nothing loaded from elsewhere " +
			"but https images and fonts. Its styles may name `:root` and `body`: only one direction is in the page at a " +
			"time. Its script runs each time the direction is shown, as the body of an async function with `root` (the " +
			"element that holds it) and `signal` (aborted when it goes): add listeners in the script, not in `on…` " +
			"attributes, and end a loop of animation frames on `signal`. `root` fills the space it has and scrolls, so size " +
			"with 100%, never `vh`. It holds the fragment's own styles too, so draw into an element inside it instead of " +
			"emptying it. The picker covers the last 60 px at the bottom center: let what scrolls end above it.",
		parameters: obj({
			title: described(str({ min: 1, max: 100 }), "What is being designed"),
			directions: Directions,
			picker: opt(
				described(
					oneOf("bottom", "top"),
					"`top` when a direction has something at the bottom center. Left out: bottom",
				),
			),
			replay: opt(described(bool(), "Adds a replay button: a direction has an entrance worth seeing again")),
			widget: opt(WidgetId),
		}),
		structuredOutputSchema: obj({ widget: WidgetId, version: WidgetVersion, path: str() }),
		execute: async ({ title, directions, picker = "bottom", replay = false, widget }, { env }, context) => {
			if (env === undefined) throw invalid("args", "orchestrate: your conversation works on no machine");
			if (new Set(directions.map(({ name }) => name.toLowerCase())).size < directions.length)
				throw invalid("args", "orchestrate: each direction needs a name of its own");
			const placed = async (path: string) => {
				const found = await env.canonicalPath(path, context);
				if (!found.ok) throw invalid("args", `orchestrate: ${path} can't be read`);
				return found.value;
			};
			const project = await placed(env.cwd);
			const read: Direction[] = [];
			for (const { file, ...direction } of directions) {
				const path = await placed(file);
				if (pathBelow(project, path) !== undefined)
					throw invalid(
						"args",
						`orchestrate: ${file} is in the project; keep a prototype's files in a temporary folder outside ${project}`,
					);
				const html = await env.readTextFile(path, context);
				if (!html.ok) throw html.error;
				if (/<script\b[^>]*\b(?:src\s*=|type\s*=\s*["']?module)/i.test(html.value))
					throw invalid(
						"args",
						`orchestrate: ${file} has a script that is not inline, or a module; bundle it into one`,
					);
				read.push({ ...direction, html: html.value });
			}
			const html = prototypePage({ title, directions: read, picker, replay });
			if (Buffer.byteLength(html) > WIDGET_BYTES_MAX)
				throw invalid(
					"args",
					"orchestrate: the directions are larger than 2 MB together; make their images smaller",
				);
			const made = await env.createTempFile({ prefix: PREFIX, suffix: ".html" }, context);
			if (!made.ok) throw made.error;
			const written = await env.writeFile(made.value, html, context);
			if (!written.ok) throw written.error;
			const kept = await chord(
				async (ctx) =>
					widget === undefined
						? {
								widget: await makeAsAgents(here, undefined, WidgetKind, { name: title, input: { html } }, ctx),
								version: 1,
							}
						: {
								widget,
								version: await (await getThingWith(WidgetKind, widget, "write", ctx)).writeVersion(
									{ html },
									ctx,
								),
							},
				context,
			);
			return answered({ ...kept, path: made.value });
		},
	});
}
