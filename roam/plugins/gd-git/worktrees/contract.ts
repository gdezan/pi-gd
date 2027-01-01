// Git worktrees: where a new session works, the worktrees Pi made, and when they are removed. The thing seeded in Pi
// holds the defaults; the one in a project overrides them and holds that project's worktrees. Data only: every facet
// imports it.
import {
	arr,
	bool,
	EpochMs,
	editor,
	FolderPath,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	pathBelow,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "../messages.ts";
import { gitPlugin } from "../plugin.ts";

/** Where a new session works: the folder it is given, or a worktree of its own. */
export const WorkspaceMode = oneOf("local", "worktree");
export type WorkspaceMode = Static<typeof WorkspaceMode>;

/** What the inactivity rule starts at when a person turns it on. */
export const DEFAULT_INACTIVE_DAYS = 7;
export const INACTIVE_DAYS_MAX = 3650;

const INACTIVE_DAYS = union([int({ min: 1, max: INACTIVE_DAYS_MAX }), nul()]);

/** When a managed worktree is removed by itself. Every rule that is on may remove it. */
export const CleanupRules = obj({
	onPrMerged: bool(),
	/** Days without activity; `null`: this rule is off. */
	inactiveDays: INACTIVE_DAYS,
	onNoActiveSessions: bool(),
});
export type CleanupRules = Static<typeof CleanupRules>;
export const DEFAULT_CLEANUP_RULES: CleanupRules = {
	onPrMerged: false,
	inactiveDays: null,
	onNoActiveSessions: false,
};

/** `inherit`: Global's rules (in Global, `cleanup` as it is). `off`: none. `custom`: `cleanup`. */
export const ProjectCleanupMode = oneOf("inherit", "off", "custom");
export type ProjectCleanupMode = Static<typeof ProjectCleanupMode>;

/** What a worktrees thing stores, in Global and in a project alike. */
export const ProjectWorktreeOverrides = obj({
	/** `null`: Global's (in Global, `local`). */
	defaultMode: union([WorkspaceMode, nul()]),
	cleanupMode: ProjectCleanupMode,
	cleanup: CleanupRules,
});
export type ProjectWorktreeOverrides = Static<typeof ProjectWorktreeOverrides>;
export const DEFAULT_PROJECT_WORKTREE_OVERRIDES: ProjectWorktreeOverrides = {
	defaultMode: null,
	cleanupMode: "inherit",
	cleanup: DEFAULT_CLEANUP_RULES,
};

/** What applies at a place. */
export const WorktreeSettings = obj({ defaultMode: WorkspaceMode, cleanup: CleanupRules });
export type WorktreeSettings = Static<typeof WorktreeSettings>;
export const DEFAULT_WORKTREE_SETTINGS: WorktreeSettings = { defaultMode: "local", cleanup: DEFAULT_CLEANUP_RULES };

/** What applies in a project with `project` under Global's `global`; in no project, leave `project` out. */
export function worktreeSettings(
	global: ProjectWorktreeOverrides,
	project: ProjectWorktreeOverrides = DEFAULT_PROJECT_WORKTREE_OVERRIDES,
): WorktreeSettings {
	const rules = project.cleanupMode === "inherit" ? global : project;
	return {
		defaultMode: project.defaultMode ?? global.defaultMode ?? DEFAULT_WORKTREE_SETTINGS.defaultMode,
		cleanup: rules.cleanupMode === "off" ? DEFAULT_CLEANUP_RULES : rules.cleanup,
	};
}

const CHANGE = {
	defaultMode: opt(union([WorkspaceMode, nul()])),
	cleanupMode: opt(ProjectCleanupMode),
	cleanup: opt(obj({ onPrMerged: opt(bool()), inactiveDays: opt(INACTIVE_DAYS), onNoActiveSessions: opt(bool()) })),
};

/** The fields given change, the others stay. */
export const WorktreeSettingsChange = obj(CHANGE);
export type WorktreeSettingsChange = Static<typeof WorktreeSettingsChange>;
/** A change as an agent asks for it: with `global`, of Pi's defaults. */
export const WorktreeSettingsAsked = obj({ ...CHANGE, global: opt(bool()) });

const RECORD = {
	id: str(),
	machine: MachineId,
	/** The main checkout it was made from. */
	repoRoot: FolderPath,
	path: FolderPath,
	branch: str(),
	baseBranch: str(),
	/** It started from the base branch on the remote. */
	startFromOrigin: bool(),
	createdAt: EpochMs,
	lastActiveAt: EpochMs,
	sessions: arr(SessionId),
	/** Its first branch name was replaced. */
	renamed: bool(),
};
export const WorktreeRecordV1 = obj(RECORD);

/** The subagent a worktree was made for. Its session alone may integrate it. */
export const Writer = obj({
	session: SessionId,
	name: str(),
	/** The commit it started from. */
	base: str(),
});
export type Writer = Static<typeof Writer>;

/** A worktree Pi made and may remove. */
export const WorktreeRecord = obj({ ...RECORD, writer: opt(Writer) });
export type WorktreeRecord = Static<typeof WorktreeRecord>;

export const worksIn = (location: Location, { machine, path }: WorktreeRecord): boolean =>
	location.machine === machine && pathBelow(path, location.folder) !== undefined;

/** The sessions that need a worktree: those that work in it, and the one whose subagent it was made for. */
export const holdersOf = ({ sessions, writer }: WorktreeRecord): readonly SessionId[] =>
	writer === undefined ? sessions : [...new Set([...sessions, writer.session])];

export const WorktreePull = obj({ number: int(), url: str(), merged: bool() });
export type WorktreePull = Static<typeof WorktreePull>;

const INFO = {
	/**
	 * Why its folder couldn't be checked; `null` when it was. While set, `exists`, `dirty`, `dirtyCount` and `pull` say
	 * nothing.
	 */
	unavailable: union([str(), nul()]),
	/** Its folder is there. */
	exists: bool(),
	dirty: bool(),
	/** The number of changed and untracked files. */
	dirtyCount: int(),
	activeSessions: arr(SessionId),
	archivedSessions: arr(SessionId),
	/** A session in it is working now. */
	running: bool(),
	pull: union([WorktreePull, nul()]),
};
/** A managed worktree as it is now. */
export const WorktreeInfo = obj({ record: WorktreeRecord, ...INFO });
export type WorktreeInfo = Static<typeof WorktreeInfo>;

export const BranchChoice = obj({
	name: str(),
	isDefault: bool(),
	/** `false`: the branch is only on origin. */
	hasLocal: bool(),
	hasRemote: bool(),
	/** Commits the remote branch has and this one doesn't, as of the last fetch. */
	remoteAhead: int(),
	/** Commits this branch has and the remote one doesn't. */
	remoteBehind: int(),
	current: bool(),
});
export type BranchChoice = Static<typeof BranchChoice>;

/** What a new worktree of a folder's repository can start from. */
export const RepoBranches = obj({
	/** `false`: the folder is in no git repository, and the fields below are empty. */
	isGitRepo: bool(),
	repoRoot: str(),
	/** `""` while no branch is checked out. */
	currentBranch: str(),
	defaultBranch: str(),
	dirty: bool(),
	branches: arr(BranchChoice),
});
export type RepoBranches = Static<typeof RepoBranches>;

const CREATE = {
	/** A folder of the repository to make it from. */
	location: Location,
	/** Left out: the repository's default branch, else the one checked out there. */
	baseBranch: opt(str({ max: 200 })),
	startFromOrigin: opt(bool()),
	/** The new branch, which keeps this name. Left out: a temporary one. */
	branch: opt(str({ min: 1, max: 200 })),
};
export const CreateWorktree = obj({
	...CREATE,
	/**
	 * Runs the setup the project's `t3.json` declares before answering, only where the worktree starts from a commit of
	 * origin's default branch. When it fails, no worktree is made.
	 */
	setUp: opt(bool()),
});
export type CreateWorktree = Static<typeof CreateWorktree>;

const CREATED = {
	/** Env files of the main checkout linked, and copied where a link could not be made. */
	envSymlinked: int(),
	envCopied: int(),
	fetchedRemote: bool(),
};
/** The setup the worktree declares. `ran` false: its commit isn't on origin's default branch, so nothing of it was run. */
const SETUP = { setup: opt(obj({ command: str(), ran: bool() })) };
export const CreatedWorktree = obj({ worktree: WorktreeRecord, ...CREATED, ...SETUP });
export type CreatedWorktree = Static<typeof CreatedWorktree>;

const CleanupEntry = obj({ id: str(), path: str(), branch: str(), reason: str() });

export const CleanupResult = obj({ removed: arr(CleanupEntry), skipped: arr(CleanupEntry) });
export type CleanupResult = Static<typeof CleanupResult>;

export const ShipHow = oneOf("merge", "pull");
export type ShipHow = Static<typeof ShipHow>;

/** Why work can't ship. `moved`: the branch is no longer at the commit. `base-in-use`: see `BlockedBase`. */
export const ShipRefusal = oneOf(
	"dirty",
	"moved",
	"protected",
	"no-remote",
	"no-github",
	"old-git",
	"base-in-use",
	"failed",
);
export type ShipRefusal = Static<typeof ShipRefusal>;

export const ShipWork = obj({
	worktreeId: str(),
	/** Its id, never a name such as `HEAD`. Refused unless the worktree is clean and at this commit. */
	commit: str(),
	how: ShipHow,
	/** The branch it goes into; left out: the repository's default branch. */
	base: opt(str()),
	/** Refused where the repository has a remote by now, to which the work would go. */
	local: opt(bool()),
	/** Written in the merge commit, by which a call made again finds its merge. */
	ticket: str(),
	title: str({ min: 1 }),
	body: str(),
});
export type ShipWork = Static<typeof ShipWork>;

/** `tip`: the commit of the base that it conflicts with. */
const Conflict = obj({ kind: lit("conflict"), files: arr(str()), tip: str() });
/** `said`: git's or GitHub's own words. `base`: for `base-in-use`, the local branch it was to go into. */
const Refused = obj({ kind: lit("refused"), reason: ShipRefusal, said: str(), base: opt(str()) });

export const ShipResult = union([
	obj({ kind: lit("merged"), commit: str(), base: str() }),
	obj({ kind: lit("pull"), number: int(), url: str() }),
	Conflict,
	Refused,
]);
export type ShipResult = Static<typeof ShipResult>;

/** Whether a commit would merge. `refused`: that could not be found out, so it says nothing about conflicts. */
export const MergeCheck = union([
	/** `tip`: the commit `base` was at. */
	obj({ kind: lit("clean"), base: str(), tip: str() }),
	Conflict,
	Refused,
]);
export type MergeCheck = Static<typeof MergeCheck>;

/**
 * What in the base's own checkout keeps a merge without a remote out: `base-in-use`. That is changes to files which the
 * merge changes too, and git can't say whose they are. `count` is 0 where only a git command, such as a merge, is not
 * finished there.
 */
export const BlockedBase = obj({
	/** The checkout, which is never the worktree that ships. */
	path: str(),
	base: str(),
	count: int(),
	/** The same as `count`, except in what an earlier version saved: that one counted files in `others` too. */
	overlapping: int(),
	/** The first of them, by name. */
	overlaps: arr(str()),
	/** Empty now: changes to other files are in nobody's way. */
	others: arr(str()),
});
export type BlockedBase = Static<typeof BlockedBase>;

export const IntegrateResult = union([
	/** `commit`: where the checkout is now. `kept`: why the worktree stays; left out, it and its branch are gone. */
	obj({ kind: lit("integrated"), commit: str(), kept: opt(str()) }),
	Conflict,
	Refused,
]);
export type IntegrateResult = Static<typeof IntegrateResult>;

export const RevertResult = union([obj({ kind: lit("reverted"), commit: str() }), Conflict, Refused]);
export type RevertResult = Static<typeof RevertResult>;

/** `refused`: the worktree stays, and `said` is why. */
export const RemoveShippedResult = union([obj({ kind: lit("removed") }), Refused]);
export type RemoveShippedResult = Static<typeof RemoveShippedResult>;

/** Why a way to ship can't work there; `null`: it can. */
export const ShipWays = obj({ merge: union([ShipRefusal, nul()]), pull: union([ShipRefusal, nul()]) });
export type ShipWays = Static<typeof ShipWays>;

/** What was told of a base before: the commit it was at, and the files told of up to there; left out: all of them. */
export const BaseTold = obj({ commit: str(), files: opt(arr(str())) });
export type BaseTold = Static<typeof BaseTold>;

/** What landed on a base in files that a worktree changes too. */
export const BaseNews = obj({
	worktreeId: str(),
	base: str(),
	/** Where the base is now. */
	commit: str(),
	/** All files told of up to `commit`, with these: the next `told`. */
	files: arr(str()),
	/** Those of them that both changed and that were not told of before. */
	fresh: arr(str()),
	/** The newest commits that changed those, each with its short id and title. */
	commits: arr(str()),
});
export type BaseNews = Static<typeof BaseNews>;

const WorktreesKindV3 = gitPlugin.thing("worktrees", {
	version: 3,
	// The one seeded in Pi and one the server makes in each project: the nearest applies.
	override: true,
	state: {
		settings: ProjectWorktreeOverrides,
		worktrees: arr(WorktreeRecordV1),
		lastSweepAt: union([EpochMs, nul()]),
		/** Goes up when `list` may answer differently, also where `worktrees` stays the same. */
		revision: int(),
	},
	methods: {
		/** The repository a folder is in, and the branches a worktree can start from. */
		branches: method(obj({ location: Location }), RepoBranches),
		/** The managed worktrees as they are now; with `machine`, those there. */
		list: method(obj({ machine: opt(MachineId) }), arr(obj({ record: WorktreeRecordV1, ...INFO }))),
		create: method(obj(CREATE), obj({ worktree: WorktreeRecordV1, ...CREATED })),
		/** Records that a session works in a worktree, and that it was used now. */
		attachSession: method(obj({ worktreeId: str(), session: SessionId }), nul()),
		/** Records that a session works at `location`, and no longer in any other worktree. */
		syncSession: method(obj({ session: SessionId, location: union([Location, nul()]) }), nul()),
		/**
		 * Refuses one with more changed files than `confirmedDirtyCount` or more attached sessions than
		 * `confirmedAttachedCount` (left out: none), unless `force`. With `soleSession`, refuses one that isn't attached to
		 * that session and no other. The branch stays, and so does the record while a session is attached.
		 */
		remove: method(
			obj({
				worktreeId: str(),
				force: opt(bool()),
				confirmedDirtyCount: opt(int({ min: 0 })),
				confirmedAttachedCount: opt(int({ min: 0 })),
				soleSession: opt(SessionId),
			}),
			obj({ removed: bool(), branch: str() }),
		),
		/** Makes a missing worktree again at its path. */
		restore: method(obj({ worktreeId: str() }), obj({ restored: bool(), error: opt(str()) })),
		/** Runs the cleanup rules now; `dryRun` only says what they would do; with `worktreeIds`, on those alone. */
		cleanup: method(obj({ dryRun: opt(bool()), worktreeIds: opt(arr(str())) }), CleanupResult),
		/** Merges a worktree's work into its base, or opens a pull request. No checkout is touched where there is a remote. */
		ship: method(ShipWork, ShipResult),
		/** Takes a merge back with a commit on `base`, in the repository of `location`. Safe to call again. */
		revert: method(obj({ location: Location, base: str(), commit: str(), title: str({ min: 1 }) }), RevertResult),
		canShip: method(obj({ location: Location }), ShipWays),
		/** Whether a worktree holds commits its base has not, or changes nobody committed. */
		hasWork: method(obj({ worktreeId: str() }), bool()),
		/**
		 * Which of these worktrees change files that something landed in on their base since they parted, or since `told`.
		 * It asks the remote, and moves no branch. `base` left out: the repository's default branch. Only those with news.
		 */
		baseNews: method(
			obj({ asked: arr(obj({ worktreeId: str(), base: opt(str()), told: opt(BaseTold) })) }),
			arr(BaseNews),
		),
		setSettings: method(WorktreeSettingsChange),
		/** Records the name a worktree's first branch was given (or kept). */
		markRenamed: method(obj({ worktreeId: str(), branch: str() })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"settings",
				"worktrees",
				"lastSweepAt",
				"revision",
				"branches",
				"list",
				"canShip",
				"hasWork",
				"baseNews",
			],
			atLeast: viewer,
		},
		use: {
			label: messages.message("tickUse"),
			gives: ["read", "create", "attachSession", "syncSession", "restore", "markRenamed"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["use", "remove", "cleanup", "ship", "revert", "setSettings"],
			// A session's agents are Participants of their project.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Worktrees", input: {} },
});

const WorktreesKindV4 = WorktreesKindV3.evolve((e) =>
	e
		/**
		 * Tries the merge that `ship` would make with the base as it is now. It fetches the base, and makes no commit,
		 * changes no branch or checkout, and pushes nothing. `commit` is an id, as for `ship`. `base` left out: the repository's default branch.
		 */
		.addMethod("checkMerge", obj({ worktreeId: str(), commit: str(), base: opt(str()) }), MergeCheck)
		.changeTick("use", {
			gives: ["read", "create", "checkMerge", "attachSession", "syncSession", "restore", "markRenamed"],
		}),
);

/** `create` runs the project's own setup, where asked. */
const WorktreesKindV5 = WorktreesKindV4.evolve((e) =>
	e.method("create", CreateWorktree, obj({ worktree: WorktreeRecordV1, ...CREATED, ...SETUP })),
);

/** A worktree can be a subagent's own, which its session integrates. */
const WorktreesKindV6 = WorktreesKindV5.evolve((e) =>
	e
		.state("worktrees", arr(WorktreeRecord))
		.result("list", arr(WorktreeInfo))
		.result("create", CreatedWorktree)
		/**
		 * Makes a worktree for subagent `name` of `session`: from the commit checked out at `location`, on a branch named
		 * after the subagent, with the project's setup as `create` runs it. `null`: there is no commit to start from.
		 */
		.addMethod(
			"createForWriter",
			obj({ location: Location, session: SessionId, name: str({ min: 1, max: 200 }) }),
			union([CreatedWorktree, nul()]),
		)
		/**
		 * Merges a subagent's worktree into the checkout at `into`, then removes the worktree and its branch. Refused
		 * unless it belongs to `session`, is clean and is at `commit`, an id as for `ship`. A conflict changes nothing.
		 * Safe to call again.
		 */
		.addMethod(
			"integrateWriter",
			obj({ worktreeId: str(), session: SessionId, commit: str(), into: Location }),
			IntegrateResult,
		)
		.changeTick("use", {
			gives: [
				"read",
				"create",
				"createForWriter",
				"checkMerge",
				"attachSession",
				"syncSession",
				"restore",
				"markRenamed",
			],
		})
		.changeTick("edit", {
			gives: ["use", "remove", "cleanup", "ship", "revert", "integrateWriter", "setSettings"],
		}),
);

/** A worktree can be asked for again by whoever does not know whether it was made. */
const WorktreesKindV7 = WorktreesKindV6.evolve((e) =>
	e
		/**
		 * `create` for whoever chose the worktree's `id` and saved it first: however often it is asked for, one is made.
		 * Answers the one that is there. Refused, with nothing changed, where an earlier call left one unfinished.
		 */
		.addMethod("createOnce", obj({ ...CREATE, setUp: opt(bool()), id: str({ min: 1, max: 200 }) }), CreatedWorktree)
		/** Whether anything of such a worktree is there, finished or not. */
		.addMethod("isBegun", obj({ location: Location, id: str({ min: 1, max: 200 }) }), bool())
		.changeTick("use", {
			gives: [
				"read",
				"create",
				"createOnce",
				"isBegun",
				"createForWriter",
				"checkMerge",
				"attachSession",
				"syncSession",
				"restore",
				"markRenamed",
			],
		}),
);

const WorktreesKindV8 = WorktreesKindV7.evolve((e) =>
	e
		/**
		 * What `ship` would refuse with `base-in-use` for now where the work is to go into the local `base`. It only reads.
		 * `null`: the base's checkout is not in the way, which says nothing of a conflict or another refusal. It fails once
		 * the repository has a remote.
		 */
		.addMethod("blockedBase", obj({ worktreeId: str(), commit: str(), base: str() }), union([BlockedBase, nul()]))
		.changeTick("read", {
			gives: [
				"settings",
				"worktrees",
				"lastSweepAt",
				"revision",
				"branches",
				"list",
				"canShip",
				"hasWork",
				"baseNews",
				"blockedBase",
			],
		}),
);

const WorktreesKindV9 = WorktreesKindV8.evolve((e) =>
	e
		/**
		 * Removes the worktree of `commit`, whatever the cleanup rules, and never by force. Its branch and its record stay, so
		 * its `session` still gets it back. Refused unless `ship` merged that commit of `ticket` into `base`, that session
		 * alone has the worktree and is archived, and nothing else is in it but what a setup makes again. Safe to call again.
		 */
		.addMethod(
			"removeShipped",
			obj({ worktreeId: str(), ticket: str(), commit: str(), base: str(), session: SessionId }),
			RemoveShippedResult,
		)
		.changeTick("edit", {
			gives: ["use", "remove", "removeShipped", "cleanup", "ship", "revert", "integrateWriter", "setSettings"],
		}),
);

const One = obj({ worktreeId: str() });
export const WorktreesKind = WorktreesKindV9.evolve((e) =>
	e
		.args("list", obj({ machine: opt(MachineId), worktreeId: opt(str()) }))
		.addMethod("present", One, bool())
		.addMethod(
			"status",
			One,
			obj({ exists: bool(), dirtyCount: int(), attachedCount: int(), unavailable: union([str(), nul()]) }),
		)
		.changeTick("read", {
			gives: [
				"settings",
				"worktrees",
				"lastSweepAt",
				"revision",
				"branches",
				"list",
				"canShip",
				"hasWork",
				"baseNews",
				"blockedBase",
				"present",
				"status",
			],
		}),
);

/** Every project and worktrees thing, which the server follows to give each project one of its own. */
export const ProjectWorktreeThings = gitPlugin.selection("project-worktrees", {
	kinds: [Project, WorktreesKind],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
