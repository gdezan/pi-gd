// The agents' tools on their project's folders: what the page's folder list and "Add to another machine" do.
import {
	agentTool,
	arr,
	bool,
	type Ctx,
	type FacetSelf,
	forbidden,
	int,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MachineId, Machines } from "@earendil-works/pi-roam/v1/environments";
import { SessionDefaultsKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	ROLE_FIX,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	At,
	Checked,
	Clone,
	FILE_MAX,
	Folder,
	FoldersKind,
	Found,
	IGNORED_MAX,
	Ignored,
	Plan,
	Protocol,
	Typed,
} from "./contract.ts";
import { chosenAtFirst } from "./remote.ts";

type Here = SessionObjects["here"];

const LIST = agentTool(FoldersKind.name, "list");
const FROM = `\`from\` is a folder of the project: \`machine\` and \`folder\` of a row of ${LIST}.`;
const MACHINE = `\`machine\` from ${LIST}'s \`machines\``;
const PATH = "A full path on that machine, or one from `~`.";

export function foldersWorker(self: FacetSelf) {
	thingTools(self, FoldersKind, {
		description:
			"Project folders: the checkouts of your project's repository on each machine; list, find and add them, and " +
			"clone the repository to another machine with its Git-ignored files.",
		tools: ({ here }) => [
			list(here),
			add(here),
			remove(here),
			find(here),
			plan(here),
			ignored(here),
			clone(here),
			cancel(here),
			retry(here),
			dismiss(here),
		],
	});
}

const Listed = obj({
	machines: arr(obj({ machine: MachineId, name: str(), usable: bool(), offline: bool() })),
	folders: arr(
		obj({
			machine: MachineId,
			folder: str(),
			/** The project's own folder, from its session defaults. */
			own: bool(),
			repository: str(),
			/** Its machine answered: `exists`, `branch` and `changed` say nothing otherwise. */
			reached: bool(),
			exists: bool(),
			branch: str(),
			changed: int(),
		}),
	),
	removed: arr(At),
	clones: arr(Clone),
});

function list(here: Here) {
	return defineTool({
		name: "list",
		description:
			"Lists your project's saved folders (its own and those added), each with its branch and number of changed " +
			`files now. A session's own folder is not among them unless added: read it with ${agentTool(SessionWorkspace.name, "config")}. ` +
			"Also the machines, the folders taken off the list and the clones. A clone started with clone goes on by " +
			"itself: read it here until its `state` is done, failed or cancelled. `stage` and `percent` are git's, " +
			"`heard` the time (ms) git last printed, `failed` the files not copied, `problem` why it failed.",
		parameters: obj({}),
		structuredOutputSchema: Listed,
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx): Promise<Static<typeof Listed>> => {
					const thing = await opened(here, ctx);
					const folders = withTicks(thing, "read");
					if (folders === undefined) throw refused("read");
					const defaults = await inEffectAt(here, undefined, SessionDefaultsKind, ctx);
					const location = defaults && withTicks(defaults, "read")?.defaults.value.location;
					const own = location?.kind === "folder" ? location.location : undefined;
					const isOwn = (each: { machine: string; folder: string }) =>
						each.machine === own?.machine && each.folder === own?.folder;
					const saved = folders.folders.value.filter((each) => !isOwn(each));
					const places = [...(own === undefined ? [] : [own]), ...saved].map(({ machine, folder }) => ({
						machine,
						folder,
					}));
					const looked = (await withTicks(thing, "edit")?.look({ places }, ctx)) ?? [];
					const machines = await ctx.get(Machines, { workspace: here.info.value.workspace });
					const watched = await machines.machines.watch(ctx);
					const seen = watched.value.rows;
					await watched.stop();
					return {
						machines: seen.map(({ machine, name, access, status }) => ({
							machine,
							name,
							usable: access === "use",
							offline: status !== "ready",
						})),
						folders: places.map(({ machine, folder }, at) => {
							const is = looked[at];
							const listed = folders.folders.value.find(
								(each) => each.machine === machine && each.folder === folder,
							);
							return {
								machine,
								folder,
								own: isOwn({ machine, folder }),
								repository: is?.reached ? is.repository : (listed?.repository ?? ""),
								reached: is?.reached ?? false,
								exists: is?.exists ?? false,
								branch: is?.reached ? is.branch : (listed?.branch ?? ""),
								changed: is?.changed ?? 0,
							};
						}),
						removed: folders.removed.value,
						clones: folders.clones.value,
					};
				}, context),
			),
	});
}

const Place = obj({ machine: MachineId, folder: Typed });

function add(here: Here) {
	return defineTool({
		name: "add",
		description: `Adds a folder that is there to the project's list (${MACHINE}). ${PATH} Answers it as listed.`,
		parameters: Place,
		structuredOutputSchema: Folder,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await editable(here, ctx)).add(args, ctx), context)),
	});
}

function remove(here: Here) {
	return defineTool({
		name: "remove",
		description:
			`Takes a folder off the project's list (\`machine\` and \`folder\` of a row of ${LIST}); it deletes no files, ` +
			"and find no longer offers it until it is added again. The project's own folder can't be taken off.",
		parameters: Place,
		structuredOutputSchema: obj({}),
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await editable(here, ctx)).remove(args, ctx), context);
			return answered({});
		},
	});
}

function find(here: Here) {
	return defineTool({
		name: "find",
		description:
			`Searches a machine (${MACHINE}) for checkouts of the project's repository that the list doesn't have, at ` +
			"most 3. It adds none: add the ones you want. A search is kept a few minutes; `again` searches anew.",
		parameters: obj({ machine: MachineId, again: opt(bool()) }),
		structuredOutputSchema: Found,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await editable(here, ctx)).find(args, ctx), context)),
	});
}

const Planned = obj({ plan: Plan, check: Checked });

function plan(here: Here) {
	return defineTool({
		name: "plan",
		description:
			`What a clone to another machine would use, before clone. ${FROM} \`plan\` has the repository, its SSH and HTTPS ` +
			"URLs, the source's protocol and the default destination; `check` what is at `path` (the default when " +
			"left out) now. `new` and `empty` can be cloned into; `repository` has it already (add it instead).",
		parameters: obj({ from: At, machine: MachineId, path: opt(Typed) }),
		structuredOutputSchema: Planned,
		replay: "safe",
		execute: async ({ from, machine, path }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const folders = await editable(here, ctx);
					const planned = await folders.plan({ from, machine }, ctx);
					const check = await folders.check({ from, machine, path: path ?? planned.path }, ctx);
					return { plan: planned, check };
				}, context),
			),
	});
}

function ignored(here: Here) {
	return defineTool({
		name: "ignored",
		description:
			`Lists the Git-ignored files of a folder that clone can copy. ${FROM} At most ${IGNORED_MAX}; \`search\` ` +
			`(part of a path) reaches the rest. Files over ${FILE_MAX} bytes are not copied, and folders git ignores ` +
			"whole (node_modules) are left out.",
		parameters: obj({ from: At, search: opt(str({ max: 256 })) }),
		structuredOutputSchema: Ignored,
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await editable(here, ctx)).ignored(args, ctx), context)),
	});
}

function clone(here: Here) {
	return defineTool({
		name: "clone",
		description:
			`Adds the project to another machine: clones the repository of \`from\` to \`path\` there, copies ignored ` +
			`files, then adds the folder to the list. ${FROM} ${MACHINE}; \`path\` from plan. ${PATH} \`files\` are ` +
			"paths from ignored; left out, the .env, .env.*, .envrc and .dev.vars files are copied (`[]`: none). " +
			`\`protocol\`: the source's when left out. Answers \`{ id }\` at once; the clone goes on: read it with ${LIST}.`,
		parameters: obj({
			from: At,
			machine: MachineId,
			path: Typed,
			protocol: opt(Protocol),
			files: opt(arr(str({ min: 1, max: 4096 }), { max: IGNORED_MAX })),
		}),
		structuredOutputSchema: obj({ id: str() }),
		execute: async ({ from, machine, path, protocol, files }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const folders = await editable(here, ctx);
					const chosen =
						files ??
						(await folders.ignored({ from }, ctx)).files
							.filter((file) => chosenAtFirst(file.path) && file.size <= FILE_MAX)
							.map((file) => file.path);
					// The server records an agent's own session as the one that asked.
					const args = { from, machine, path, files: chosen, asked: null };
					return folders.clone(protocol === undefined ? args : { ...args, protocol }, ctx);
				}, context),
			),
	});
}

const Id = obj({ id: str() });
const ID = `\`id\` of a row of ${LIST}'s \`clones\``;

function cancel(here: Here) {
	return defineTool({
		name: "cancel",
		description: `Stops a running clone (${ID}) and removes what it made.`,
		parameters: Id,
		structuredOutputSchema: obj({}),
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await editable(here, ctx)).cancel(args, ctx), context);
			return answered({});
		},
	});
}

function retry(here: Here) {
	return defineTool({
		name: "retry",
		description:
			`Runs an ended clone again (${ID}): a failed or cancelled one from the start, a done one only for the files ` +
			"in its `failed`. Answers the new clone's `{ id }`.",
		parameters: Id,
		structuredOutputSchema: Id,
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await editable(here, ctx)).rerun(args, ctx), context)),
	});
}

function dismiss(here: Here) {
	return defineTool({
		name: "dismiss",
		description: `Removes an ended clone (${ID}) from the clones, and what a failed one left behind.`,
		parameters: Id,
		structuredOutputSchema: obj({}),
		execute: async (args, _api, context) => {
			await chord(async (ctx) => (await editable(here, ctx)).dismiss(args, ctx), context);
			return answered({});
		},
	});
}

async function opened(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const folders = await inEffectAt(here, undefined, FoldersKind, ctx);
	if (folders === undefined) throw invalid("args", "gd-ui: your session is in no project, so there are no folders");
	return folders;
}

async function editable(here: Here, ctx: Ctx<PiRoamPrincipal>) {
	const folders = withTicks(await opened(here, ctx), "edit");
	if (folders === undefined) throw refused("change");
	return folders;
}

const refused = (what: string) => forbidden(`gd-ui: you may not ${what} the project's folders (${ROLE_FIX})`);
