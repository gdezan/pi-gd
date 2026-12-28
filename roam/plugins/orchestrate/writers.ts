// A team's subagents that write: each works in a checkout no other writer and not its lead works in. One that is started or
// woken without gets a git worktree from the commit its lead has checked out, and its lead takes the finished work over
// with one call. The worktrees are Git's (`gdezan.git`). Where there is no commit to make one from, or Git is off, one
// writer at a time works in the lead's folder.
import {
	type Context,
	type Ctx,
	invalid,
	type JsonValue,
	obj,
	type PiRoamPrincipal,
	pathBelow,
	type RegistryValue,
	reportError,
	type SessionId,
	sessionOf,
	str,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	type Location,
} from "@earendil-works/pi-roam/v1/harness";
import { chord, type HookApi, LiveDoc, type ToolHookCall } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type OpenHarness,
	type SessionObjects,
	type SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Machine } from "../gd-git/git.ts";
import {
	type CreatedWorktree,
	IntegrateResult,
	type WorktreeRecord,
	WorktreesKind,
	worksIn,
} from "../gd-git/worktrees/contract.ts";
import { line, repositoryOf } from "../gd-git/worktrees/git-ops.ts";
import { ROLES } from "./contract.ts";
import { CONFIGURE, READS, roleOf, UPDATE } from "./helpers.ts";
import { isPrototyper } from "./prototype.ts";

const TAKE_BACK_MS = 30_000;

type Here = SessionObjects["here"];
type Sources = {
	readonly session: SessionId;
	readonly harness: RegistryValue<OpenHarness | undefined>;
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly main: () => ConversationKey | undefined;
};
type Place = { readonly location: Location; readonly note: string };
type Checkout = {
	/** With its real path: a link inside or outside says nothing about whose folder it is. */
	readonly location: Location;
	/** Of the checkout the folder lies in, also as an untracked or empty one; without a checkout the folder itself. */
	readonly root: string;
	readonly isGit: boolean;
	/** Git counts the folder to a repository with a commit, so that a worktree can be made from it. */
	readonly canBranch: boolean;
};

/** Whether a subagent of this name changes files of the project: a prototype is made outside it. */
export const isWriter = (name: unknown): boolean => {
	const role = roleOf(name);
	return role !== undefined && !ROLES[role].readOnly && !isPrototyper(name);
};

/** The conversations, each with its session, whose worktree is being taken over: they may change nothing meanwhile. */
const integrating = new Set<string>();
/** The place each writer was last found safe in, so that not every tool call asks git. */
const foundSafe = new Map<string, string>();
const idOf = (session: SessionId, conversation: ConversationKey) => `${session}:${conversation}`;

const worktreesAt = async (here: Here, ctx: Ctx<PiRoamPrincipal>) =>
	withTicks(await inEffectAt(here, undefined, WorktreesKind, ctx), "edit");

const isOwn = ({ writer }: WorktreeRecord, session: SessionId, name: string | undefined) =>
	writer?.session === session && writer.name === name;

const shares = (a: Checkout, b: Checkout) =>
	a.location.machine === b.location.machine &&
	(a.isGit && b.isGit
		? a.root === b.root
		: pathBelow(a.root, b.root) !== undefined || pathBelow(b.root, a.root) !== undefined);

export function writerPlaces({ session, harness, settings, main }: Sources) {
	const starting = new Map<HookApi["taskId"], { readonly name: string; made?: WorktreeRecord }>();
	/** Where calls under way put a writer, in the order they came: the settings don't say so yet. */
	const claims = new Map<HookApi["taskId"], { readonly name: string; readonly location: Location }>();
	const conversations = () => {
		const now = settings.value;
		return now?.known === true ? [...now.conversations] : [];
	};
	const named = (name: string) => conversations().filter(([, each]) => each.name === name);
	const locationOf = (conversation: ConversationKey, context: Context) =>
		harness.value!.location(conversation, context);
	/** Takes back a worktree nobody worked in: refused once anything in it changed. */
	const takeBack = async ({ id, writer }: WorktreeRecord, into: Location, ctx: Ctx<PiRoamPrincipal>) => {
		const worktrees = await worktreesAt(harness.value!.objects!.here, ctx);
		return worktrees?.integrateWriter({ worktreeId: id, session, commit: writer!.base, into }, ctx);
	};
	const isTakenBack = async (record: WorktreeRecord, into: Location, ctx: Ctx<PiRoamPrincipal>) => {
		const result = await takeBack(record, into, ctx);
		return result?.kind === "integrated" && result.kept === undefined;
	};

	const checkoutAt = async (location: Location, context: Context): Promise<Checkout | string> => {
		const env = await harness.value!.env(location, context);
		if (env === undefined) return `${location.folder} can't be looked at. Give its machine by id.`;
		const there = await env.canonicalPath(location.folder, context);
		if (!there.ok) return `There is no folder ${location.folder}.`;
		const at = new Machine(env, there.value);
		const top = await line(at, ["rev-parse", "--show-toplevel"], context);
		const commit = top && (await line(at, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], context));
		return {
			location: { ...location, folder: there.value as Location["folder"] },
			root: top || there.value,
			isGit: Boolean(top),
			canBranch: Boolean(commit) && (await repositoryOf(env, there.value, context)) !== undefined,
		};
	};

	/** Why `name` (`undefined`: the lead) may not write at `location`, while `busy` are at work. */
	const problemAt = async (
		name: string | undefined,
		location: Location,
		busy: ReadonlySet<string>,
		context: Context,
		taskId?: HookApi["taskId"],
	): Promise<string | undefined> => {
		const place = await checkoutAt(location, context);
		if (typeof place === "string") return place;
		const records = await chord(async (ctx) => {
			const worktrees = await worktreesAt(harness.value!.objects!.here, ctx);
			return worktrees && (await until(worktrees.worktrees, () => true, ctx));
		}, context);
		const record = records?.find((each) => worksIn(place.location, each));
		if (record !== undefined && !isOwn(record, session, name)) {
			if (record.writer !== undefined) return `${record.path} is the worktree of ${record.writer.name}.`;
			if (name !== undefined && record.sessions.some((each) => each !== session))
				return `Another session works in ${record.path}.`;
		}
		const lead = await locationOf(main()!, context);
		const leads = lead && (await checkoutAt(lead, context));
		const known = typeof leads === "string" ? undefined : leads;
		const canIsolate = records !== undefined && (place.canBranch || known?.canBranch === true);
		if (name !== undefined && canIsolate && known !== undefined && shares(place, known))
			return `${place.root} is the main agent's own checkout.`;
		for (const [task, claim] of [...claims]) {
			if (task === taskId) break;
			const theirs = claim.name === name ? undefined : await checkoutAt(claim.location, context);
			if (theirs !== undefined && typeof theirs !== "string" && shares(place, theirs))
				return `${claim.name} starts in ${place.root}.`;
		}
		const isLeads =
			known !== undefined && known.location.machine === place.location.machine && known.root === place.root;
		for (const [key, other] of conversations()) {
			if (other.name === undefined || other.name === name || other.archived === true || !isWriter(other.name))
				continue;
			const its = await locationOf(key, context);
			const theirs = its && (await checkoutAt(its, context));
			if (theirs === undefined || typeof theirs === "string" || !shares(place, theirs)) continue;
			// Writers take turns only where none can have a worktree: in the lead's own folder, or outside any checkout.
			const takesTurns = !canIsolate && (isLeads || !(place.isGit || theirs.isGit));
			if (!takesTurns) return `${other.name} has its place in ${theirs.root}.`;
			if (busy.has(other.name))
				return `${other.name} is at work in ${place.root}, and no worktree can be made there: that needs the Git plugin and a commit. Wait for its answer, or give a folder of its own.`;
		}
		return undefined;
	};

	/** As `problemAt`, for a call that puts `name` there: until it settles, the place is taken. */
	const claim = async (
		taskId: HookApi["taskId"],
		name: string,
		location: Location,
		busy: ReadonlySet<string>,
		context: Context,
	) => {
		claims.set(taskId, { name, location });
		let problem: string | undefined = "";
		try {
			problem = await problemAt(name, location, busy, context, taskId);
		} finally {
			if (problem !== undefined) claims.delete(taskId);
		}
		return problem;
	};

	/** A worktree for `name`; `undefined`: none can be made here. `resumes`: it goes on in the one it has. */
	const isolate = async (
		name: string,
		taskId: HookApi["taskId"],
		resumes: boolean,
		context: Context,
	): Promise<Place | undefined> => {
		if ([...starting.values()].some((each) => each.name === name))
			throw invalid("args", `orchestrate: ${name} is starting already`);
		const own: { readonly name: string; made?: WorktreeRecord } = { name };
		starting.set(taskId, own);
		try {
			const lead = await locationOf(main()!, context);
			if (lead === undefined) return undefined;
			return await chord(async (ctx) => {
				const worktrees = await worktreesAt(harness.value!.objects!.here, ctx);
				if (worktrees === undefined) return undefined;
				const records = await until(worktrees.worktrees, () => true, ctx);
				const before = records.find((each) => isOwn(each, session, name));
				if (before !== undefined && resumes) {
					const { error } = await worktrees.restore({ worktreeId: before.id }, ctx);
					if (error !== undefined) throw invalid("args", `orchestrate: ${before.path} is missing: ${error}`);
					return placeIn(before, KEPT);
				}
				if (before !== undefined) {
					// One that a start cut off left behind has no subagent.
					const isLeft = !named(name).some(([, { location }]) => location && worksIn(location, before));
					if (!isLeft || !(await isTakenBack(before, lead, ctx)))
						throw invalid(
							"args",
							`orchestrate: an earlier ${name} left work in ${before.path}: integrate it, or choose another name`,
						);
				}
				const made = await worktrees.createForWriter({ location: lead, session, name }, ctx);
				if (made === null) return undefined;
				own.made = made.worktree;
				return placeIn(made.worktree, preparedBy(made));
			}, context);
		} catch (error) {
			starting.delete(taskId);
			throw error;
		}
	};

	const asked = async (place: unknown, from: ConversationKey, context: Context): Promise<Location> => {
		const { folder, machine } = place as { readonly folder: string; readonly machine?: string };
		const now = await locationOf(from, context);
		return { folder, machine: machine ?? now?.machine } as Location;
	};

	return {
		/** Where new subagent `name` works; `undefined`: where its start says. Throws where that is not safe. */
		place: async (
			{ name, location }: { readonly name: string; readonly location: JsonValue | undefined },
			{ taskId, conversationId: caller }: HookApi,
			busy: ReadonlySet<string>,
			context: Context,
		): Promise<Place | undefined> => {
			// Pi refuses a name that is taken.
			if (named(name).some(([, { archived }]) => archived !== true)) return undefined;
			const given = location !== undefined && location !== null;
			const place = given ? undefined : await isolate(name, taskId, false, context);
			if (place !== undefined) return place;
			const at = given
				? await asked(location, conversationKey(caller), context)
				: await locationOf(main()!, context);
			const problem = at && (await claim(taskId, name, at, busy, context));
			if (problem === undefined) return undefined;
			starting.delete(taskId);
			throw invalid("args", given ? `${problem} Leave \`location\` out for a worktree of its own.` : problem);
		},
		/** Gives a writer that a message wakes a safe place first; answers what to tell it, if that changed. */
		wake: async (
			name: string,
			api: HookApi,
			busy: ReadonlySet<string>,
			context: Context,
		): Promise<string | undefined> => {
			const all = named(name);
			const [conversation] = all.findLast(([, { archived }]) => archived !== true) ?? all[0] ?? [];
			if (conversation === undefined || !isWriter(name)) return undefined;
			if (integrating.has(idOf(session, conversation)))
				throw invalid("args", `orchestrate: the work of ${name} is being integrated`);
			const now = await locationOf(conversation, context);
			const problem = now && (await claim(api.taskId, name, now, busy, context));
			if (problem === undefined) return undefined;
			if ((await api.snapshot(LiveDoc, conversationId(conversation), context))?.run !== undefined)
				throw invalid("args", `${problem} Stop ${name} before you send it on: then it gets a worktree of its own.`);
			const place = await isolate(name, api.taskId, true, context);
			if (place === undefined) {
				starting.delete(api.taskId);
				throw invalid("args", problem);
			}
			const { location, note } = place;
			const open = harness.value!;
			await chord(
				(ctx) => withTicks(open.objects!.agent, "configure")!.moveLocation({ conversation, location }, ctx),
				context,
			);
			await until(
				settings,
				(each) =>
					each?.known === true && each.conversations.get(conversation)?.location?.folder === location.folder,
				context,
			);
			await open.ready(context);
			return note;
		},
		/** Why a call would put a writer, or its lead, where another one writes. */
		refusal: async (
			{ name: tool, arguments: args }: ToolHookCall,
			api: HookApi,
			atWork: () => Promise<ReadonlySet<string>>,
			context: Context,
		) => {
			const caller = conversationKey(api.conversationId);
			const now = settings.value;
			const own = now?.known === true ? now.conversations.get(caller)?.name : undefined;
			const isLead = caller === main();
			// The tool takes the session's own id for the same as none.
			const isHere = (given: unknown) =>
				given === undefined || given === harness.value?.objects?.here.info.value.workspace;
			if (args.location !== undefined && (tool === UPDATE || (tool === CONFIGURE && isHere(args.session)))) {
				const moved = tool === UPDATE ? String(args.name) : own;
				if (tool === UPDATE ? isWriter(moved) : isLead || isWriter(moved)) {
					if (args.location === null) return isLead && tool === CONFIGURE ? undefined : STAYS_APART;
					const from = tool === UPDATE ? (named(moved!)[0]?.[0] ?? caller) : caller;
					const name = isLead && tool === CONFIGURE ? undefined : moved;
					return problemAt(name, await asked(args.location, from, context), await atWork(), context);
				}
			}
			if (isLead || own === undefined || !isWriter(own) || READS.has(tool)) return undefined;
			const id = idOf(session, caller);
			if (integrating.has(id)) return "Your work is being integrated. End your turn.";
			const location = await locationOf(caller, context);
			if (location === undefined) return undefined;
			const lead = await locationOf(main()!, context);
			const at = JSON.stringify([location, lead]);
			if (foundSafe.get(id) === at) return undefined;
			const problem = await problemAt(own, location, new Set(), context);
			if (problem === undefined) foundSafe.set(id, at);
			return problem && `${problem} ${NO_PLACE}`;
		},
		/** After a start or a message: one that started nobody leaves no worktree. */
		settle: async (taskId: HookApi["taskId"], failed: boolean, context: Context) => {
			claims.delete(taskId);
			const { name = "", made } = starting.get(taskId) ?? {};
			try {
				if (!failed || made === undefined) return;
				if (named(name).some(([, { location }]) => location && worksIn(location, made))) return;
				// Also after a stop, which ended the call's own signal.
				const own = withAbortSignal(AbortSignal.timeout(TAKE_BACK_MS), context);
				const into = await locationOf(main()!, own);
				await chord((ctx) => takeBack(made, into!, ctx), own);
			} catch (error) {
				reportError(`orchestrate: the worktree ${made?.path} stays`, error, context);
			} finally {
				starting.delete(taskId);
			}
		},
	};
}

const STAYS_APART =
	"A team's `worker` or `designer` can't work in the main agent's folder. Leave its location as it is: a message gives it a worktree of its own where it has none.";
const NO_PLACE =
	"So you have no place of your own to write in now. Change nothing, end your turn and say so: the next message from `main` gives you a worktree.";
const KEPT = "It is the one you had, with your work in it. Dependencies can be missing if it had to be made again.";

function preparedBy({ setup }: CreatedWorktree): string {
	if (setup === undefined)
		return "The project declares no setup, so installed dependencies and other untracked files are missing here.";
	if (setup.ran) return `The project's setup ran here: \`${setup.command}\`.`;
	return `The project's setup, \`${setup.command}\`, was not run: this commit is not on origin's default branch, so nobody accepted what that runs here. This is no permission to run it. If you need dependencies, first work out which of the project's steps are safe here, for example an install from a lock file that did not change since the default branch. Run only those, and ask \`main\` where you can't tell.`;
}

const placeIn = ({ machine, path, branch, writer }: WorktreeRecord, prepared: string): Place => ({
	location: { machine, folder: path },
	note: `

---
You have a git worktree of your own: ${path}, on branch ${branch}, started from commit ${writer!.base}. Work only in it, also where this message names the repository by another folder. ${prepared} When you are done, commit everything to this branch and report the full commit id. Don't merge it and don't remove the worktree: main does both.`,
});

export function integrateWriter({ here, agent }: SessionObjects) {
	return defineTool({
		name: "integrate-writer",
		scope: "main",
		description:
			"Merges the finished work of one of your subagents from its own worktree into the branch checked out in your " +
			"folder, then removes that worktree and its branch. A later message then gives the subagent a new one from your commit. " +
			"`commit`: the full id you inspected; the worktree must be clean and at it. A `conflict` or a refusal changes " +
			"nothing: have the subagent merge `tip` into its branch, or commit what is left, and call again with the new " +
			"commit. `kept`: it is merged, but the worktree stays, and why; a later message goes on in it.",
		parameters: obj({ name: str({ min: 1, max: 200 }), commit: str({ min: 7, max: 64 }) }),
		structuredOutputSchema: IntegrateResult,
		execute: async ({ name, commit }, api, context) =>
			answered(
				await chord(async (ctx) => {
					const session = sessionOf(here.info.value.workspace);
					const worktrees = await worktreesAt(here, ctx);
					const own = withTicks(agent, "configure");
					if (worktrees === undefined || own === undefined)
						throw invalid("args", "orchestrate: you may not change worktrees here");
					const records = await until(worktrees.worktrees, () => true, ctx);
					const record = records.find((each) => isOwn(each, session, name));
					if (record === undefined) throw invalid("args", `orchestrate: ${name} has no worktree of its own`);
					const settings = (await until(own.settings, () => true, ctx)).rows;
					const mine = settings.find(({ conversation }) => conversation === conversationKey(api.conversationId));
					const into = mine?.location ?? (await until(own.location, () => true, ctx));
					if (into === null) throw invalid("args", "orchestrate: you work in no folder");
					const inIt = settings.flatMap(({ conversation, location }) =>
						location != null && worksIn(location, record) ? [conversation] : [],
					);
					const held = inIt.map((conversation) => idOf(session, conversation));
					if (held.some((each) => integrating.has(each)))
						throw invalid("args", `orchestrate: the work of ${name} is being integrated`);
					// First: a run that starts after the look below finds its tools held.
					for (const each of held) integrating.add(each);
					try {
						for (const conversation of inIt)
							if ((await api.snapshot(LiveDoc, conversationId(conversation), context))?.run !== undefined)
								throw invalid("args", `orchestrate: ${name} is still at work: wait for its answer or stop it`);
						return await worktrees.integrateWriter({ worktreeId: record.id, session, commit, into }, ctx);
					} finally {
						for (const each of held) {
							foundSafe.delete(each);
							integrating.delete(each);
						}
					}
				}, context),
			),
	});
}
