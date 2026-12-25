// Git: the commit settings (one thing in Pi), what a session's worker reads and does in the repository the session works
// in, and the worktrees (`worktrees/contract.ts`). Data only: every facet imports it.
import {
	arr,
	bool,
	described,
	editor,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { gitPlugin } from "./plugin.ts";

export * from "./worktrees/contract.ts";

export const INSTRUCTIONS_MAX = 2_000;
export const TITLE_MAX = 300;
export const BODY_MAX = 20_000;
/** More files than this are refused: neither a person nor the model can review them here. */
export const FILES_MAX = 2_000;

/** How far a run goes: commit, then push, then open a pull request. */
export const UpTo = oneOf("commit", "push", "pull");
export type UpTo = Static<typeof UpTo>;

const FIELDS = { upTo: UpTo, instructions: str({ max: INSTRUCTIONS_MAX }) };
export const Settings = obj(FIELDS);
export type Settings = Static<typeof Settings>;
export const DEFAULT_SETTINGS: Settings = { upTo: "pull", instructions: "" };
export const SettingsChange = obj({ upTo: opt(FIELDS.upTo), instructions: opt(FIELDS.instructions) });
export type SettingsChange = Static<typeof SettingsChange>;

export const CommitsKind = gitPlugin.thing("commits", {
	version: 1,
	state: { settings: Settings },
	methods: { setFields: method(SettingsChange) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setFields"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Commits", input: {} },
});

const PullRequest = obj({ number: int(), url: str() });

const REPOSITORY = {
	root: str(),
	/** `""` while no branch is checked out. */
	branch: str(),
	/** The branch pull requests go into; `""` when none is known. */
	base: str(),
	onBase: bool(),
	/** The remote pushes go to; `""` without one. */
	remote: str(),
	/** The branch there that takes this one's commits. */
	target: str(),
	dirty: bool(),
	/** Commits the remote doesn't have. */
	ahead: int(),
	/** Commits the branch's own remote branch has and this one doesn't, as of the last fetch. */
	behind: int(),
	/** Commits a pull request from here would hold. */
	beyondBase: int(),
	/** What git is in the middle of, which has to end first. */
	blocked: union([oneOf("merge", "rebase", "cherry-pick", "revert", "conflicts"), nul()]),
	pulls: oneOf("ready", "not-github", "no-gh", "signed-out"),
	/** The branch's open pull request. */
	pull: union([PullRequest, nul()]),
};
/** The repository a conversation works in, as far as committing, pushing and pull requests need it. */
export const Repository = obj(REPOSITORY);
export type Repository = Static<typeof Repository>;

/** As pages get it: with where it was read, which the session may have left since. */
export const ShownRepository = obj({ ...REPOSITORY, at: Location });
export type ShownRepository = Static<typeof ShownRepository>;

export const Hunk = obj({
	from: described(int(), "Its first line in the changed file"),
	to: described(int(), "Its last line in the changed file"),
	added: int(),
	removed: int(),
});

export const ChangedFile = obj({
	path: str(),
	previous: described(union([str(), nul()]), "Its path before a rename"),
	status: oneOf("added", "modified", "deleted", "renamed"),
	added: int(),
	removed: int(),
	binary: bool(),
	hunks: described(
		arr(Hunk),
		"Its separate changes when different commits may take them: `<path>#1` names the first. Empty: the file goes whole",
	),
});
export type ChangedFile = Static<typeof ChangedFile>;

const CHANGES = {
	repository: Repository,
	snapshot: described(str(), "These exact contents: what to pass to draft, split and commit"),
	files: arr(ChangedFile),
};
export const Changes = obj(CHANGES);
export type Changes = Static<typeof Changes>;

export const PlannedCommit = obj({
	title: str({ max: TITLE_MAX }),
	body: str({ max: BODY_MAX }),
	changes: described(arr(str()), "Each a file's `path`, whole, or one of its `hunks` as `<path>#<number from 1>`"),
});
export type PlannedCommit = Static<typeof PlannedCommit>;

export const PullText = obj({ title: str({ max: TITLE_MAX }), body: str({ max: BODY_MAX }) });
export type PullText = Static<typeof PullText>;

export const Draft = obj({
	one: described(PlannedCommit, "Everything as one commit"),
	pull: PullText,
	branch: described(str(), "A name for a new branch"),
});
export type Draft = Static<typeof Draft>;

export const Split = obj({
	split: described(arr(PlannedCommit), "The commits it makes sense to split into; empty when one fits"),
	pieces: described(
		arr(obj({ name: str(), line: str() })),
		"For each commit of `split`, what a pull request without some of the others says about it: a `name` for its title, a `line` for its body",
	),
	why: described(str(), "Why one commit fits; empty when `split` isn't"),
});
export type Split = Static<typeof Split>;

export const RunInput = obj({
	snapshot: str({ max: 200 }),
	commits: arr(PlannedCommit),
	upTo: UpTo,
	pull: opt(PullText),
	branch: opt(str({ max: 200 })),
	conversation: opt(ConversationKey),
});
export type RunInput = Static<typeof RunInput>;

export const Step = obj({
	kind: oneOf("commit", "push", "pull"),
	title: str(),
	state: oneOf("waiting", "running", "done", "failed"),
	/** The commit it made; `""` for the other steps and until then. */
	sha: str(),
});
export type Step = Static<typeof Step>;

export const Run = obj({
	id: str(),
	/** With `root`, the repository it ran in: two machines can hold one under the same path. */
	machine: MachineId,
	root: str(),
	by: oneOf("person", "agent"),
	branch: str(),
	steps: arr(Step),
	state: oneOf("running", "done", "failed"),
	/** What git or gh said about the step that failed. */
	problem: str(),
	pull: union([PullRequest, nul()]),
});
export type Run = Static<typeof Run>;

/** What an agent reads at once: the changes, and how the last run went. */
export const ChangesAndRun = obj({ ...CHANGES, run: union([Run, nul()]) });

const At = { conversation: opt(ConversationKey) };
/** What the model is asked about; `instead` are titles to word differently. */
const Asked = obj({ ...At, snapshot: str({ max: 200 }), instead: opt(arr(str({ max: TITLE_MAX }))) });
export type Asked = Static<typeof Asked>;

export const NoRepository = obj({ kind: lit("none") });
export const ChangesAnswer = union([NoRepository, obj({ kind: lit("changes"), changes: Changes })]);
export type ChangesAnswer = Static<typeof ChangesAnswer>;

/** The repository of one session, served by the session's worker. State is about its main conversation's. */
export const SessionCommits = gitPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { repository: union([ShownRepository, nul()]), run: union([Run, nul()]) },
	methods: {
		refresh: method(obj({}), nul()),
		changes: method(obj(At), ChangesAnswer),
		draft: method(Asked, Draft),
		split: method(Asked, Split),
		/** Starts a run and answers its id; `run` says how it goes, whoever still listens. */
		start: method(RunInput, obj({ run: str() })),
	},
	ticks: {
		read: { gives: ["repository", "run"] },
		send: { gives: ["refresh", "changes", "draft", "split", "start"] },
	},
});
