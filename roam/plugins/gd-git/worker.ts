// Git on a session's worker, where its agents work: what the repository is like, the draft for its changes, and the
// run that commits them. A run belongs to the worker, not to the page or the tool that started it, so it ends however
// they leave.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	invalid,
	type Reference,
	reportError,
	until,
	uuidv7,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	defineExtension,
	GenerationTask,
	hook,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { noWriter, TextWriter } from "../text-generator/contract.worker.ts";
import {
	type Asked,
	type ChangedFile,
	type Changes,
	CommitsKind,
	DEFAULT_SETTINGS,
	type Draft,
	type Repository,
	type Run,
	type RunInput,
	SessionCommits,
	type ShownRepository,
	type Split,
	WorktreesKind,
} from "./contract.ts";
import { ANSWER_TOKENS, askFor, draftIn, type Request, splitIn } from "./draft.ts";
import { CommandFailed, Machine } from "./git.ts";
import { messages } from "./messages.ts";
import { gitPlugin } from "./plugin.ts";
import { localState, repositoryAt, rootOf } from "./repository.ts";
import { rulesFor, switchesIn, writtenIn } from "./rules.ts";
import { prepare } from "./run.ts";
import { entriesOf, snapshotOf, takeSnapshot } from "./snapshot.ts";
import { commitsTools } from "./tools.ts";
import { worktreesExtension } from "./worktrees/rename.ts";
import { worktreesTools } from "./worktrees/tools.ts";

const ASK_MS = 180_000;
const READ_MS = 120_000;

type Engine = {
	readonly refresh: (context: Context) => Promise<void>;
	readonly changes: (conversation: ConversationKey | undefined, context: Context) => Promise<Changes | undefined>;
	readonly draft: (asked: Asked, context: Context) => Promise<Draft>;
	readonly split: (asked: Asked, context: Context) => Promise<Split>;
	readonly start: (input: RunInput, by: Run["by"], context: Context) => Promise<string>;
};

const EngineNow = gitPlugin.registry<Engine, Engine | undefined>("engine-now", { version: 1 });
const RepositoryNow = gitPlugin.registry<ShownRepository | null, ShownRepository | null>("repository-now", {
	version: 1,
});
const RunNow = gitPlugin.registry<Run | null, Run | null>("run-now", { version: 1 });

export default defineFacet((host, facet) => {
	thingTools(facet, CommitsKind, commitsTools);
	thingTools(facet, WorktreesKind, worktreesTools);
	host.serve(EngineNow, { compose: (table) => table[0]?.value });
	host.serve(RepositoryNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(RunNow, { compose: (table) => table[0]?.value ?? null });
	host.serve(
		SessionCommits,
		(_params, principal, _admitted, self) => {
			const engines = self.registry(EngineNow);
			const repository = self.registry(RepositoryNow);
			const run = self.registry(RunNow);
			const engine = async (ctx: Context) => (await until(engines, (now) => now !== undefined, ctx))!;
			const by = principal.kind === "person" ? "person" : "agent";
			return {
				repository: () => self.derive([repository], ([now]) => now),
				run: () => self.derive([run], ([now]) => now),
				refresh: async (_args, ctx) => {
					await (await engine(ctx)).refresh(ctx);
					return null;
				},
				changes: async ({ conversation }, ctx) => {
					const changes = await said(async () => (await engine(ctx)).changes(conversation, ctx));
					return changes === undefined ? { kind: "none" } : { kind: "changes", changes };
				},
				draft: async (asked, ctx) => said(async () => (await engine(ctx)).draft(asked, ctx)),
				split: async (asked, ctx) => said(async () => (await engine(ctx)).split(asked, ctx)),
				start: async (input, ctx) => ({
					run: await said(async () => (await engine(ctx)).start(input, by, ctx)),
				}),
			};
		},
		{ admit: admitBySessionAccess(SessionCommits) },
	);

	contribute(host, gitPlugin.id("engine"), (self) => {
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		const shown = self.writable<ShownRepository | null>(null);
		const run = self.writable<Run | null>(null);
		const busy = self.writable(0);
		let chosen = () => DEFAULT_SETTINGS;
		let worktrees: readonly Reference<typeof WorktreesKind.contract>[] = [];
		const held = self.registry(HeldThings);
		let reading: Promise<void> | undefined;
		let followed = false;

		const main = () => {
			const now = settings.value;
			return now?.known === true && !now.ended ? now.main : undefined;
		};
		/** Where a conversation works (left out, the main one); without `git` where no repository can be read. */
		const placeOf = async (conversation: ConversationKey | undefined, context: Context) => {
			const open = (await until(harness, (now) => now !== undefined && !now.closing, context))!;
			await open.ready(context);
			const which = conversation ?? main();
			const location = which === undefined ? undefined : await open.location(which, context);
			const env = location === undefined ? undefined : await open.env(location, context);
			const nowhere = { location, git: undefined };
			if (location === undefined || env === undefined) return nowhere;
			const at = new Machine(env, location.folder);
			const root = await rootOf(at, context);
			return root === undefined ? nowhere : { location, git: at.in(root), root, folder: location.folder };
		};
		const must = async (conversation: ConversationKey | undefined, context: Context) => {
			const place = await placeOf(conversation, context);
			if (place.git === undefined)
				throw invalid("args", "commits: the conversation works in no git repository", {
					message: messages.message("noRepository"),
				});
			return place;
		};
		/** `keyOf` where the session works; `undefined` before the watcher first told. */
		let worksAt: string | undefined;
		/** A read that ends after a move is of the place left: it is not shown over the new one's. */
		const show = (repository: Repository | undefined, at: Location | undefined) => {
			if (worksAt !== undefined && keyOf(at) !== worksAt) return;
			shown.set(repository === undefined || at === undefined ? null : { ...repository, at });
		};
		/** Whether what is shown is the repository at `root` on `machine`. */
		const isShown = (machine: Location["machine"], root: string) =>
			shown.value?.at.machine === machine && shown.value.root === root;
		const refresh = (context: Context) => {
			followed = true;
			reading ??= (async () => {
				const place = await placeOf(undefined, context);
				show(place.git && (await repositoryAt(place.git, place.root, context)), place.location);
			})().finally(() => {
				reading = undefined;
			});
			return reading;
		};
		const refreshBeside = () => {
			refresh(bounded(READ_MS)).catch((error: unknown) => report("reading the repository", error));
		};
		const recordPlace = (location: Location | null) => {
			for (const thing of worktrees)
				withTicks(thing, "use")
					?.syncSession({ session, location }, bounded(READ_MS))
					.catch((error: unknown) => report("recording where the session works", error));
		};
		/** A move drops what was read of the place left, also an agent's, and reads the new one. */
		const moved = async (open: OpenHarness, context: Context) => {
			const which = main();
			const location = which === undefined ? undefined : await open.location(which, context);
			const key = keyOf(location);
			if (key === worksAt) return;
			const before = worksAt;
			worksAt = key;
			// Not for a main conversation that isn't known: that says nothing about where the session works.
			if (which !== undefined && (location !== undefined || before)) recordPlace(location ?? null);
			if (!followed) return;
			if (keyOf(shown.value?.at) !== key) shown.set(null);
			// A read under way may be of the place left: the next one starts after it.
			void Promise.resolve(reading)
				.catch(() => {})
				.then(refreshBeside);
		};
		self.onLive(async (context) => {
			let open: OpenHarness | undefined;
			let watch: { stop(): Promise<unknown> } | undefined;
			try {
				// Each harness the worker opens: a reload makes a new one.
				for (;;) {
					const next = (await until(
						harness,
						(now) => now !== undefined && !now.closing && now !== open,
						context,
					))!;
					open = next;
					await watch?.stop();
					const locations = await next.locations.watch(context);
					watch = locations;
					await moved(next, context);
					locations.start(async (call) => {
						if (call.kind === "value") await moved(next, context);
					});
				}
			} catch (error) {
				if (!context.abortSignal?.aborted) report("following where the session works", error);
			} finally {
				await watch?.stop();
			}
		});
		const recentTitles = async (git: Machine, range: string, count: number, context: Context) =>
			((await git.ask(["log", "--no-merges", "--format=%s", `--max-count=${count}`, range, "--"], context)) ?? "")
				.split("\n")
				.filter((title) => title !== "");

		/** The model's answer to `request`, as `readAnswer` makes it. */
		const ask = async <T>(
			request: Request,
			{ conversation, snapshot, instead = [] }: Asked,
			readAnswer: (answer: string, files: readonly ChangedFile[]) => T | undefined,
			asked: Context,
		): Promise<T> => {
			const context = bounded(ASK_MS, asked);
			const { git, root, folder } = await must(conversation, context);
			const { base, remote, branch, onBase } = await localState(git, root, context);
			const [entries, recent, earlier, rules] = await Promise.all([
				entriesOf(git, snapshotOf(snapshot), context),
				recentTitles(git, "HEAD", 12, context),
				base === "" ? [] : recentTitles(git, `${remote === "" ? "" : `${remote}/`}${base}..HEAD`, 50, context),
				rulesFor(git, { root, folder }, writtenIn(held.value), switchesIn(held.value), context),
			]);
			const { instructions } = chosen();
			const about = { branch: onBase ? "" : branch, recent, earlier, rules, instructions, instead };
			busy.set(busy.value + 1);
			try {
				const what = { ...askFor(request, entries, about), tokens: ANSWER_TOKENS };
				const answer = await worker.root(async (ctx) => (await ctx.get(TextWriter, {})).write(what, ctx), context);
				const found = readAnswer(
					answer,
					entries.map(({ file }) => file),
				);
				if (found === undefined) throw new Error(`commits: no ${request} in ${answer.length} characters`);
				return found;
			} catch (error) {
				asked.abortSignal?.throwIfAborted();
				if (noWriter(error)) throw error;
				report(`asking for a ${request}`, error);
				throw invalid("args", `commits: the text generator gave no ${request}`, {
					message: messages.message("noText"),
				});
			} finally {
				busy.set(busy.value - 1);
			}
		};

		self.contribute(RepositoryNow, shown);
		self.contribute(RunNow, run);
		self.contribute(WorkerBusy, busy);
		thingHarness(self, CommitsKind, (things) => {
			const held = things.at(-1);
			const reads = held === undefined ? undefined : withTicks(held.ref, "read");
			chosen = () => reads?.settings.value ?? DEFAULT_SETTINGS;
			return {};
		});
		thingHarness(self, WorktreesKind, (things) => {
			worktrees = things.map(({ ref }) => ref);
			return {};
		});
		self.contribute(EngineNow, {
			refresh: () => refresh(bounded(READ_MS)),
			changes: async (conversation, context) => {
				const place = await placeOf(conversation, context);
				if (place.git === undefined) return undefined;
				const [repository, snapshot] = await Promise.all([
					repositoryAt(place.git, place.root, context),
					takeSnapshot(place.git, context),
				]);
				if (conversation === undefined || conversation === main()) show(repository, place.location);
				const entries = await entriesOf(place.git, snapshot, context);
				return { repository, snapshot: snapshot.id, files: entries.map(({ file }) => file) };
			},
			draft: (asked, context) => ask("draft", asked, draftIn, context),
			split: (asked, context) => ask("split", asked, splitIn, context),
			start: async (input, by, context) => {
				if (run.value?.state === "running") throw underWay();
				const { git, root, location } = await must(input.conversation, context);
				const known = input.upTo === "pull" || !isShown(location.machine, root) ? undefined : shown.value!;
				const repository = await repositoryAt(git, root, context, known);
				const { branch, steps, go } = await prepare(git, repository, input, context);
				// Another start may have come first while this one was read.
				if ((run.value as Run | null)?.state === "running") throw underWay();
				const id = uuidv7();
				const { machine } = location;
				const { pull } = repository;
				run.set({ id, machine, root, by, branch, steps: [...steps], state: "running", problem: "", pull });
				const tell = (change: Partial<Run>) => run.set({ ...run.value!, ...change });
				busy.set(busy.value + 1);
				go(tell, BACKGROUND_CONTEXT)
					.then(
						() => "done" as const,
						(error: unknown) => {
							if (!(error instanceof CommandFailed)) report("a run", error);
							if (run.value?.problem === "")
								tell({ problem: error instanceof CommandFailed ? error.said : String(error) });
							return "failed" as const;
						},
					)
					.then(async (state) => {
						// The new state first, so nobody sees the run over beside the changes it committed.
						if (isShown(machine, root))
							await refresh(bounded(READ_MS)).catch((error: unknown) => report("reading the repository", error));
						tell({ state });
					})
					.finally(() => busy.set(busy.value - 1));
				return id;
			},
		});
		self.contribute(HarnessPlugins, [
			worktreesExtension({
				session,
				harness: () => harness.value,
				main,
				held: () => worktrees,
				write: (ask, context) =>
					worker.root(async (ctx) => (await ctx.get(TextWriter, {})).write(ask, ctx), context),
			}),
			defineExtension({
				name: gitPlugin.id("follow"),
				hooks: [
					hook(GenerationTask, {
						onRunEnd: (_end, api) => {
							if (followed && conversationKey(api.conversationId) === main()) refreshBeside();
						},
					}),
				],
			}),
		]);
	});
});

const keyOf = (location: Location | undefined) => (location ? `${location.machine}\n${location.folder}` : "");

const underWay = () => invalid("args", "commits: another run is under way", { message: messages.message("busy") });

function report(what: string, error: unknown): void {
	reportError(`commits: ${what}`, error, BACKGROUND_CONTEXT);
}

function bounded(ms: number, context: Context = BACKGROUND_CONTEXT): Context {
	const timeout = AbortSignal.timeout(ms);
	return withAbortSignal(
		context.abortSignal === undefined ? timeout : AbortSignal.any([context.abortSignal, timeout]),
		context,
	);
}

/** Git's own words, for whoever asked. */
async function said<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		if (!(error instanceof CommandFailed)) throw error;
		throw invalid("args", error.message, { message: messages.message("failed", error.said) });
	}
}
