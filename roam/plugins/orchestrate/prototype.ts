// Prototypes: working directions of one design in one widget, for a person to flip through and choose from. The designer
// that makes them is told how, whoever starts it, and its files stay out of the project.
import { basename, dirname } from "node:path/posix";
import {
	agentTool,
	arr,
	bool,
	type Context,
	described,
	invalid,
	obj,
	oneOf,
	opt,
	pathBelow,
	resolvedPath,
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
import { DIRECTIONS, OrchestrationKind, PROTOTYPER } from "./contract.ts";
import { type Direction, prototypePage } from "./prototype-page.ts";

/** Three names of this length stand beside each other on a phone. */
const NAME_MAX = 12;
const SAYS_MAX = 100;

export const isPrototyper = (name: unknown) =>
	typeof name === "string" && (name === PROTOTYPER || name.startsWith(`${PROTOTYPER}-`));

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
const folderName = (session: SessionId) => `${PREFIX}${session}`;

/** The full path of `folderName`, by where the machine's temporary folder really is. It need not be there yet. */
export async function prototypeFolder(
	env: ExecutionEnv,
	session: SessionId,
	context: Context,
): Promise<string | undefined> {
	const made = await env.createTempDir(PREFIX, context);
	if (!made.ok) return undefined;
	await env.remove(made.value, { recursive: true }, context);
	const placed = await env.canonicalPath(dirname(made.value), context);
	return placed.ok ? `${placed.value}/${folderName(session)}` : undefined;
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
	const full = typeof path === "string" ? resolvedPath(env.cwd, path) : undefined;
	const rest: string[] = [];
	for (let at = full; at !== undefined && at !== dirname(at); at = dirname(at)) {
		// What is not there yet lies below the first folder that is. A link to nothing is there.
		const there = await env.fileInfo(at, context);
		if (!there.ok) {
			if (there.error.code !== "not_found") return false;
			rest.unshift(basename(at));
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
				const path = await placed(resolvedPath(env.cwd, file) ?? file);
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

const TOOL = agentTool(OrchestrationKind.name, "make-prototype");
const TRY = agentTool(OrchestrationKind.name, "try-prototype");

/** What a designer that prototypes is told besides its brief: the `prototype` skill's way of working, with Pi's own picker. */
export const prototyping = (session: SessionId) => `

---
# How to prototype

Make exactly as many working directions of this one design as your brief asks for (2 to 5), or three where it names no number, for the person to flip through and choose from. What they learn is in the difference, so three tints of one idea are worth nothing.

1. **Scope.** One thing: where it lives, who uses it and what it must do. If the brief spans several, take the one that decides the most and name the others in your answer.
2. **Look first.** Read the project's own components, tokens (colors, type, spacing, corners, easing) and the screen around it, and see it rendered if you can. Each direction must look as if it could ship in this product tomorrow.
3. **Choose directions.** Before any code, give each a name and an axis: layout, density, interaction or motion. No two share one, and none is a straw man: you could defend shipping each. Colors or words alone make no direction.
4. **Build in this session's own folder**, \`/tmp/${folderName(session)}/\` (or the same name in your machine's temporary folder, where that is another), one HTML file for each. Write them with \`write\` and \`edit\`: for a Chief ticket that waits for its design, every other place and the shell are refused. Never write in the project: no file, no route, no dependency, no commit. Copy the values of its tokens in.
   - Everything works: each control does what it says, with its empty, busy and failed states where the person meets them. No dead button, no lorem ipsum. Use content as real, as long and as untidy as the product has.
   - Show it at full size with what surrounds it in the product, and make it work at 390 px with a finger (targets of 44 px) as well as on a desktop with a keyboard.
   - Motion answers the person: under 300 ms, easing out, only \`transform\` and \`opacity\`, still where reduced motion is asked for.
5. **Put them together** with \`${TOOL}\` in code mode. Read it whole first with \`api("${TOOL}")\`. It makes the picker, the names and the trade-offs, so draw none yourself, and leave the keys 1 to 5, Left, Right and R to it, except inside a control that uses them.
6. **Try them.** Open the \`path\` it answers with \`${TRY}\`, at 1440 and at 390 px. Use every control in its \`script\`, read the console, look at a screenshot of each at both sizes with \`read\`, and fix what is wrong. A correction is a new version of the same \`widget\`.

Answer with the \`widget\`, then for each direction its name, its axis, when it is the right choice and what it costs, and the full paths of its screenshots. Be honest about the costs and recommend none: the choice is not yours. If two turned out alike, make another in the place of one. Leave it out, and say so, only where your brief names no number.`;
