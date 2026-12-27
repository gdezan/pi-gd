// A project's folders beyond its own: copies of its repository on any machine, and the clones that add one. One thing
// of this kind lives in each project, made by the server. The project's own folder (its session defaults) is not in it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	FolderPath,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { IdentityKind } from "../identity.ts";
import { messages } from "../messages.ts";
import { gdUiPlugin } from "../plugin.ts";

/** The most ignored files `ignored` lists, and `clone` copies. */
export const IGNORED_MAX = 200;
/** A larger file is listed but not copied. */
export const FILE_MAX = 1024 * 1024;

/** A folder on a machine, as the machine spells it. */
export const At = obj({ machine: MachineId, folder: FolderPath });
export type At = Static<typeof At>;

/** A path as typed: a full one, or one from `~`, the machine's home. */
export const Typed = str({ min: 1, max: 4096 });

/** `repository`: "host/owner/repo" in lower case, or "" without a remote. `branch`: as last seen, "" when unknown. */
export const Folder = obj({ machine: MachineId, folder: FolderPath, repository: str(), branch: str() });
export type Folder = Static<typeof Folder>;

export const Protocol = oneOf("ssh", "https");
export const CloneState = oneOf("running", "cancelling", "failed", "cancelled", "done");
export type CloneState = Static<typeof CloneState>;
/** git's stages, then the copy of the ignored files. */
export const CloneStage = oneOf("connecting", "counting", "receiving", "resolving", "checkout", "files");
export type CloneStage = Static<typeof CloneStage>;

export const FileProblem = obj({ path: str(), problem: str() });

export const Clone = obj({
	id: str(),
	from: At,
	machine: MachineId,
	/** Where git clones to. */
	folder: FolderPath,
	/**
	 * The folder that joins the list (`folder`, or the same subfolder of it as `from` is of its repository): null until
	 * done. A run that only copies failed files again has it from the start, and it stays usable however that ends.
	 */
	saved: union([FolderPath, nul()]),
	state: CloneState,
	stage: CloneStage,
	percent: union([int(), nul()]),
	detail: str(),
	/** When git last printed something: the page says "Stalled" 20 s after it. */
	heard: EpochMs,
	/** The protocol in use. */
	protocol: Protocol,
	/** The other protocol failed or stayed silent, and this one took over. */
	fellBack: bool(),
	copied: int(),
	total: int(),
	/** Why it failed: git's last lines, without logins. "" otherwise. */
	problem: str(),
	/** The files that were not copied; `rerun` of a done clone copies only these. */
	failed: arr(FileProblem),
	/** The session it was started from: a done one then stays until dismissed. */
	asked: union([SessionId, nul()]),
});
export type Clone = Static<typeof Clone>;

export const Found = obj({
	/** Copies of the project's repository that the list does not have, at most 3. */
	found: arr(Folder),
	/** Some of the machine could not be searched. */
	partial: bool(),
	/** The project has a repository that can be cloned: its own folder's remote, or a listed folder's. */
	remote: bool(),
});

export const Looked = obj({
	machine: MachineId,
	folder: FolderPath,
	/** The machine answered; the fields below say nothing otherwise. */
	reached: bool(),
	exists: bool(),
	/** "host/owner/repo", or "". */
	repository: str(),
	/** "" when detached, or no repository. */
	branch: str(),
	/** The number of changed and untracked files. */
	changed: int(),
});

export const Checked = obj({
	/**
	 * The path as it would be used: full, as the machine spells it. For `repository`, the folder that stands for the
	 * project in that checkout: its subfolder, for a project in one.
	 */
	folder: FolderPath,
	/**
	 * `new`: nothing there. `empty`: an empty folder. `repository`: a copy of this repository. `taken`: a folder with
	 * something else in it. `file`: a file. `cloning`: a clone into it is running.
	 */
	is: oneOf("new", "empty", "repository", "taken", "file", "cloning"),
	/** For `repository`. */
	branch: str(),
	/** For `repository`: the project has it already. */
	saved: bool(),
	/** For `taken` and `file`: a path beside it with nothing there. "" otherwise. */
	free: str(),
});

export const Plan = obj({
	/** "owner/repo". */
	repository: str(),
	/** The URL over each protocol, `null` where it can't be written. */
	ssh: union([str(), nul()]),
	https: union([str(), nul()]),
	/** The source's own. */
	protocol: Protocol,
	/** Where to clone by default. */
	path: FolderPath,
});

export const Ignored = obj({
	/** Git-ignored files of the source folder, their paths relative to it with `/`: those chosen at first, then by path. */
	files: arr(obj({ path: str(), size: int() })),
	/** There are more than these: search to reach them. */
	truncated: bool(),
});

export const FoldersKind = gdUiPlugin.thing("folders", {
	version: 1,
	// One in each project, and the nearest applies. No `make`: only the server makes it.
	override: true,
	state: {
		folders: arr(Folder),
		/** Folders a person took off the list: never offered again until added. */
		removed: arr(At),
		clones: arr(Clone),
	},
	methods: {
		/**
		 * Puts a folder on the list, and answers it. With `ifSame` (a folder a person picked to work in), only one of the
		 * project's repository, or any where the project has none; another changes nothing. The project's own folder, named
		 * as listed, needs no machine: its `repository` and `branch` stay "" until `look` sees it.
		 */
		add: method(obj({ machine: MachineId, folder: Typed, ifSame: opt(bool()) }), Folder),
		/** Takes a folder off the list; deletes no files. Refuses the project's own folder. */
		remove: method(obj({ machine: MachineId, folder: Typed })),
		/** Searches a machine for copies of the project's repository; `again` skips what an earlier search found. */
		find: method(obj({ machine: MachineId, again: opt(bool()) }), Found),
		/** Each place's state now. */
		look: method(obj({ places: arr(At, { max: 100 }) }), arr(Looked)),
		/** What a typed path is, for a clone of `from`'s repository. */
		check: method(obj({ from: At, machine: MachineId, path: Typed }), Checked),
		/** What a clone of `from` to `machine` would use. */
		plan: method(obj({ from: At, machine: MachineId }), Plan),
		ignored: method(obj({ from: At, search: opt(str({ max: 256 })) }), Ignored),
		/** Starts a clone that goes on after this call, and adds the folder once it and the files are there. */
		clone: method(
			obj({
				from: At,
				machine: MachineId,
				path: Typed,
				/** The source's own when left out. */
				protocol: opt(Protocol),
				/** Ignored files to copy, as `ignored` names them. */
				files: arr(str({ min: 1, max: 4096 }), { max: IGNORED_MAX }),
				asked: union([SessionId, nul()]),
			}),
			obj({ id: str() }),
		),
		cancel: method(obj({ id: str() })),
		/** Retry: a failed or cancelled clone again; for a done one, only the files that failed. */
		rerun: method(obj({ id: str() }), obj({ id: str() })),
		/** Forgets an ended clone, and removes what a failed one left behind. */
		dismiss: method(obj({ id: str() })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["folders", "removed", "clones"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: [
				"read",
				"add",
				"remove",
				"find",
				"look",
				"check",
				"plan",
				"ignored",
				"clone",
				"cancel",
				"rerun",
				"dismiss",
			],
			// A session's agents are Participants of their project.
			atLeast: { people: editor, agents: participant },
		},
	},
});

/**
 * Every project and its folders and identity things a caller sees, from Pi: a FoldersKind row's `row` is the thing, its `parent`
 * the project.
 */
export const ProjectFolderThings = gdUiPlugin.selection("project-folders", {
	kinds: [Project, FoldersKind, IdentityKind],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
