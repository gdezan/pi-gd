// Managed worktrees on the server: the thing every project gets, its methods, the store that keeps what each one holds,
// and the cleanup that runs at the start, hourly and when a session is removed.
import {
	arr,
	bool,
	type Context,
	type Ctx,
	contribute,
	type EpochMs,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	reportError,
	SelectionList,
	SessionId,
	str,
	ThingId,
	union,
	untilAborted,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, ServerRuntime, serveSelections, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	type MachineKeep,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { CommandFailed } from "../git.ts";
import { messages } from "../messages.ts";
import { gitPlugin } from "../plugin.ts";
import {
	type CreateWorktree,
	DEFAULT_PROJECT_WORKTREE_OVERRIDES,
	holdersOf,
	ProjectWorktreeOverrides,
	ProjectWorktreeThings,
	WorktreeRecord,
	WorktreeRecordV1,
	WorktreeSettings,
	WorktreeSettingsChange,
	WorktreesKind,
	worksIn,
	worktreeSettings,
} from "./contract.ts";
import {
	begunFor,
	changesIn,
	createWorktree,
	createWriterWorktree,
	discardWorktree,
	inspectBranches,
	isCheckedOut,
	removeWorktree,
	restoreWorktree,
} from "./git-ops.ts";
import {
	blockedBase,
	checkMerge,
	hasWork,
	integrateWork,
	removeShipped,
	revertWork,
	shipWays,
	shipWork,
	turnIn,
} from "./ship.ts";
import { forgetIfGone, lookAt, removeAbandoned, sessionsOf, sweep, worktreeInfo } from "./sweep.ts";
import { type Asked, baseNews } from "./upstream.ts";

/** Long enough that a restart's own work comes first. */
const FIRST_SWEEP_MS = 60_000;
const SWEEP_MS = 3_600_000;
const ROWS_MAX = 500;

export const RecordsV1 = gitPlugin.table("worktrees", {
	version: 1,
	columns: { thing: str<ThingId>(), id: str(), record: json(WorktreeRecordV1, { version: 1 }) },
	key: ["thing", "id"],
});
const Records = evolveTable(RecordsV1, (table) =>
	table.json("record", json(WorktreeRecord, { version: 2, migrate: (old) => old as WorktreeRecord })),
);

const Place = obj({ settings: ProjectWorktreeOverrides, lastSweepAt: int() });

const Places = gitPlugin.table("worktree-places", {
	version: 1,
	columns: { thing: str<ThingId>(), settings: json(ProjectWorktreeOverrides, { version: 1 }), lastSweepAt: int() },
	key: ["thing"],
});

const Revisions = gitPlugin.table("worktree-revisions", {
	version: 1,
	columns: { thing: str<ThingId>(), revision: int() },
	key: ["thing"],
});

const OfThing = obj({ thing: ThingId });
const Home = obj({ thing: ThingId, workspace: WorkspaceId });

/** Server code of this plugin only: it checks no caller. */
export const Store = gitPlugin.local("worktrees-store", {
	version: 2,
	params: {},
	members: {
		records: queries(WorktreeRecord, { of: OfThing }),
		places: queries(Place, { of: OfThing }),
		revisions: queries(obj({ revision: int() }), { of: OfThing }),
		/** Says that `list` may answer differently; the methods that change a record say so themselves. */
		touch: method(OfThing),
		of: method(OfThing, arr(WorktreeRecord)),
		one: method(obj({ thing: ThingId, id: str() }), union([WorktreeRecord, nul()])),
		all: method(obj({}), arr(obj({ thing: ThingId, record: WorktreeRecord }))),
		put: method(obj({ thing: ThingId, record: WorktreeRecord })),
		/** These three answer whether the worktree is there. */
		attach: method(obj({ thing: ThingId, id: str(), session: SessionId }), bool()),
		detach: method(obj({ thing: ThingId, id: str(), session: SessionId }), bool()),
		renamed: method(obj({ thing: ThingId, id: str(), branch: str() }), bool()),
		drop: method(obj({ thing: ThingId, id: str(), onlyIfEmpty: opt(bool()) })),
		configure: method(obj({ thing: ThingId, change: WorktreeSettingsChange })),
		/** What applies to a thing's worktrees: its settings over Global's. */
		effective: method(OfThing, WorktreeSettings),
		swept: method(OfThing),
		clear: method(OfThing),
		/** The worktrees things there are, and where each one is, as the keeper sees them. */
		homes: method(obj({ rows: arr(Home) })),
		/** `undefined`: the keeper has not seen the thing yet. */
		home: method(OfThing, obj({ workspace: opt(WorkspaceId) })),
	},
});

export function worktreesServer(host: FacetHost<PiRoamPrincipal>) {
	serveStore(host);
	serveKind(host);
	keepWorktrees(host);
}

export function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const records = self.table(Records);
		const places = self.table(Places);
		const revisions = self.table(Revisions);
		const things = self.get(Things, {});
		let homes = new Map<ThingId, WorkspaceId>();

		const bump = async (tx: Parameters<Parameters<typeof self.tx>[0]>[0], thing: ThingId) => {
			const revision = (await tx.get(revisions, { thing }))?.revision ?? 0;
			tx.put(revisions, { thing, revision: revision + 1 });
		};
		const change = (
			{ thing, id }: { readonly thing: ThingId; readonly id: string },
			to: (record: WorktreeRecord) => WorktreeRecord,
			ctx: Context,
		) =>
			self.tx(async (tx) => {
				const row = await tx.get(records, { thing, id });
				if (row === undefined) return false;
				tx.put(records, { thing, id, record: to(row.record) });
				await bump(tx, thing);
				return true;
			}, ctx);
		const placeOf = async (thing: ThingId, ctx: Context) =>
			(await self.tx((tx) => tx.get(places, { thing }), ctx)) ?? {
				thing,
				settings: DEFAULT_PROJECT_WORKTREE_OVERRIDES,
				lastSweepAt: 0,
			};

		return {
			records: self.queries(
				records,
				{ map: ({ record }) => record },
				{ of: ({ thing }: { thing: ThingId }) => query(Records).where((row) => eq(row.thing, thing)) },
			),
			places: self.queries(
				places,
				{ map: ({ settings, lastSweepAt }) => ({ settings, lastSweepAt }) },
				{ of: ({ thing }: { thing: ThingId }) => query(Places).where((row) => eq(row.thing, thing)) },
			),
			revisions: self.queries(
				revisions,
				{ map: ({ revision }) => ({ revision }) },
				{ of: ({ thing }: { thing: ThingId }) => query(Revisions).where((row) => eq(row.thing, thing)) },
			),
			touch: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					await bump(tx, thing);
					return null;
				}, ctx),
			one: (key, ctx) => self.tx(async (tx) => (await tx.get(records, key))?.record ?? null, ctx),
			of: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					const found: WorktreeRecord[] = [];
					for await (const row of tx.rows(
						records,
						query(Records).where((r) => eq(r.thing, thing)),
					))
						found.push(row.record);
					return found;
				}, ctx),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: { thing: ThingId; record: WorktreeRecord }[] = [];
					for await (const { thing, record } of tx.rows(records, query(Records))) found.push({ thing, record });
					return found;
				}, ctx),
			put: ({ thing, record }, ctx) =>
				self.tx(async (tx) => {
					tx.put(records, { thing, id: record.id, record });
					await bump(tx, thing);
					return null;
				}, ctx),
			attach: ({ session, ...at }, ctx) =>
				change(
					at,
					(record) => ({
						...record,
						sessions: [...new Set([...record.sessions, session])],
						lastActiveAt: Date.now() as EpochMs,
					}),
					ctx,
				),
			detach: ({ session, ...at }, ctx) =>
				change(at, (record) => ({ ...record, sessions: record.sessions.filter((each) => each !== session) }), ctx),
			renamed: ({ branch, ...at }, ctx) => change(at, (record) => ({ ...record, branch, renamed: true }), ctx),
			drop: ({ thing, id, onlyIfEmpty }, ctx) =>
				self.tx(async (tx) => {
					if (onlyIfEmpty) {
						const row = await tx.get(records, { thing, id });
						if (row === undefined) return null;
						if (row.record.sessions.length > 0) {
							await bump(tx, thing);
							return null;
						}
					}
					tx.delete(records, { thing, id });
					await bump(tx, thing);
					return null;
				}, ctx),
			configure: async ({ thing, change: { cleanup, ...fields } }, ctx) => {
				const now = await placeOf(thing, ctx);
				const settings = { ...now.settings, ...fields, cleanup: { ...now.settings.cleanup, ...cleanup } };
				return self.tx(async (tx) => {
					tx.put(places, { ...now, settings });
					return null;
				}, ctx);
			},
			effective: async ({ thing }, ctx) => {
				const pi = await things.pi({}, ctx);
				const global = [...homes].find(([, workspace]) => workspace === pi)?.[0];
				const own = (await placeOf(thing, ctx)).settings;
				return global === undefined || global === thing
					? worktreeSettings(own)
					: worktreeSettings((await placeOf(global, ctx)).settings, own);
			},
			swept: async ({ thing }, ctx) => {
				const now = await placeOf(thing, ctx);
				return self.tx(async (tx) => {
					tx.put(places, { ...now, lastSweepAt: Date.now() });
					await bump(tx, thing);
					return null;
				}, ctx);
			},
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(records, (row) => eq(row.thing, thing));
					tx.deleteWhere(places, (row) => eq(row.thing, thing));
					tx.deleteWhere(revisions, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
			homes: async ({ rows }) => {
				homes = new Map(rows.map(({ thing, workspace }) => [thing, workspace]));
				return null;
			},
			home: async ({ thing }) => ({ workspace: homes.get(thing) }),
		};
	});
}

/** A machine's host as the server reaches it, whoever asked. */
async function connect(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
	context: Context,
) {
	const at = await reachMachine(things, keep, workspace, machine, context);
	if (at === undefined) throw invalid("args", "git: that machine is not available here");
	return at;
}

const refused = (why: string, message: "dirtyRefused" | "attachedRefused" | "sharedRefused") =>
	invalid("args", why, { message: messages.message(message) });

/** Git's own words, for whoever asked. */
async function said<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		if (!(error instanceof CommandFailed)) throw error;
		throw invalid("args", error.message, { message: messages.message("failed", error.said) });
	}
}

function serveKind(host: FacetHost<PiRoamPrincipal>) {
	thingServer(host, WorktreesKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(Store, {});
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			/** A machine the caller may use, connected now. */
			const on = async (machine: MachineId, context: Context) => {
				checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, context));
				return connect(things, keep.value, workspace, machine, context);
			};
			const recordOf = async (id: string, context: Ctx<PiRoamPrincipal>) => {
				const record = await store.one({ thing, id }, context);
				if (record === null) throw invalid("args", "git: there is no such worktree");
				return record;
			};
			const found = (there: boolean) => {
				if (!there) throw invalid("args", "git: there is no such worktree");
				return null;
			};
			/** Records a worktree just made, which is taken back when that fails. */
			const keepMade = async (
				at: Awaited<ReturnType<typeof on>>,
				made: Omit<WorktreeRecord, "id" | "createdAt" | "lastActiveAt" | "sessions">,
				context: Context,
				id: string = uuidv7(),
			) => {
				const now = Date.now() as EpochMs;
				const worktree = { id, ...made, createdAt: now, lastActiveAt: now, sessions: [] };
				try {
					await store.put({ thing, record: worktree }, context);
				} catch (error) {
					await discardWorktree(at, worktree);
					throw error;
				}
				return worktree;
			};
			const createIn = (
				{ location, baseBranch, startFromOrigin, branch, setUp }: CreateWorktree,
				ctx: Ctx<PiRoamPrincipal>,
				id?: string,
			) =>
				said(async () => {
					const { machine, folder } = location;
					const at = await on(machine, ctx);
					const { envSymlinked, envCopied, fetchedRemote, setup, ...made } = await createWorktree(
						at,
						{ repoPath: folder, baseBranch, startFromOrigin, branch, setUp, id },
						ctx,
					);
					const fields = { machine, ...made, startFromOrigin: fetchedRemote, renamed: branch !== undefined };
					const worktree = await keepMade(at, fields, ctx, id);
					return { worktree, envSymlinked, envCopied, fetchedRemote, ...(setup === undefined ? {} : { setup }) };
				});
			const place = () => self.liveQuery(store.places.of, { thing }, { first: 1 });

			return {
				settings: () =>
					self.derive([place()], ([{ rows }]) => rows[0]?.settings ?? DEFAULT_PROJECT_WORKTREE_OVERRIDES),
				worktrees: () =>
					self.derive([self.liveQuery(store.records.of, { thing }, { first: ROWS_MAX })], ([{ rows }]) => rows),
				lastSweepAt: () => self.derive([place()], ([{ rows }]) => (rows[0]?.lastSweepAt || null) as EpochMs | null),
				revision: () =>
					self.derive(
						[self.liveQuery(store.revisions.of, { thing }, { first: 1 })],
						([{ rows }]) => rows[0]?.revision ?? 0,
					),
				branches: ({ location }, ctx) =>
					said(async () => inspectBranches(await on(location.machine, ctx), location.folder, ctx)),
				present: async ({ worktreeId }, ctx) => {
					const record = await recordOf(worktreeId, ctx);
					const { env } = await on(record.machine, ctx);
					return isCheckedOut(env, record.path, ctx);
				},
				status: async ({ worktreeId }, ctx) => {
					const record = await recordOf(worktreeId, ctx);
					const { exists, dirtyCount, unavailable, activeSessions, archivedSessions } = await lookAt(
						things,
						(each) => on(each.machine, ctx),
						record,
						ctx,
						false,
					);
					return {
						exists,
						dirtyCount,
						unavailable,
						attachedCount: activeSessions.length + archivedSessions.length,
					};
				},
				list: async ({ machine, worktreeId }, ctx) => {
					const candidates =
						worktreeId === undefined ? await store.of({ thing }, ctx) : [await recordOf(worktreeId, ctx)];
					const records = candidates.filter((record) => machine === undefined || record.machine === machine);
					return Promise.all(
						records.map((record) => worktreeInfo(things, (each) => on(each.machine, ctx), record, ctx)),
					);
				},
				create: (args, ctx) => createIn(args, ctx),
				createOnce: ({ id, ...args }, ctx) =>
					// A call that was cut off may still be taking its worktree back.
					turnIn(`create ${thing} ${id}`, async () => {
						const there = await store.one({ thing, id }, ctx);
						if (there !== null)
							return { worktree: there, envSymlinked: 0, envCopied: 0, fetchedRemote: there.startFromOrigin };
						return createIn(args, ctx, id);
					}),
				isBegun: ({ location: { machine, folder }, id }, ctx) =>
					said(async () => {
						if (await store.one({ thing, id }, ctx)) return true;
						return (await begunFor(await on(machine, ctx), folder, id, ctx)) !== undefined;
					}),
				createForWriter: ({ location: { machine, folder }, session, name }, ctx) =>
					said(async () => {
						const at = await on(machine, ctx);
						const found = await createWriterWorktree(at, { folder, name }, ctx);
						if (found === undefined) return null;
						const { envSymlinked, envCopied, setup, start: base, ...made } = found;
						const writer = { session, name, base };
						const fields = { machine, ...made, startFromOrigin: false, renamed: true, writer };
						const worktree = await keepMade(at, fields, ctx);
						const env = { envSymlinked, envCopied, fetchedRemote: false };
						return { worktree, ...env, ...(setup === undefined ? {} : { setup }) };
					}),
				integrateWriter: async ({ worktreeId, session, commit, into }, ctx) => {
					const own = async () => {
						const record = (await store.of({ thing }, ctx)).find(({ id }) => id === worktreeId);
						return record?.writer?.session === session ? record : undefined;
					};
					const record = await own();
					if (record === undefined)
						throw invalid("args", "git: the worktree was made for no subagent of that session");
					if (into.machine !== record.machine)
						throw invalid("args", "git: the worktree is on another machine than the checkout it goes into");
					if (worksIn(into, record)) throw invalid("args", "git: a worktree can't be integrated into itself");
					const { base } = record.writer!;
					const heldBy = async () => {
						const now = await own();
						if (now?.path !== record.path || now.branch !== record.branch) return "Its record changed.";
						return now.sessions.length > 0 ? "A session works in the worktree." : undefined;
					};
					const forget = () => store.drop({ thing, id: worktreeId, onlyIfEmpty: true }, ctx);
					const at = await on(record.machine, ctx);
					return integrateWork(at, { ...record, base }, { commit, into: into.folder, heldBy, forget }, ctx);
				},
				attachSession: async ({ worktreeId, session }, ctx) =>
					found(await store.attach({ thing, id: worktreeId, session }, ctx)),
				markRenamed: async ({ worktreeId, branch }, ctx) =>
					found(await store.renamed({ thing, id: worktreeId, branch }, ctx)),
				syncSession: async ({ session, location }, ctx) => {
					for (const record of await store.of({ thing }, ctx)) {
						const at = { thing, id: record.id };
						if (location !== null && worksIn(location, record)) await store.attach({ ...at, session }, ctx);
						else if (record.sessions.includes(session)) {
							await store.detach({ ...at, session }, ctx);
							if (record.sessions.length === 1 && record.writer === undefined)
								await forgetIfGone(
									{
										reach: (each) => on(each.machine, ctx),
										drop: () => store.drop({ ...at, onlyIfEmpty: true }, ctx),
									},
									record,
									ctx,
								);
						}
					}
					return null;
				},
				remove: (
					{ worktreeId, force = false, confirmedDirtyCount = 0, confirmedAttachedCount = 0, soleSession },
					ctx,
				) =>
					said(async () => {
						const { machine, path } = await recordOf(worktreeId, ctx);
						const at = await on(machine, ctx);
						const dirtyCount =
							!force && (await isCheckedOut(at.env, path, ctx)) ? await changesIn(at.env, path, ctx) : 0;
						if (dirtyCount > confirmedDirtyCount)
							throw refused("git: the worktree has uncommitted changes; force removes them too", "dirtyRefused");
						// Read last: sessions may have come or gone while the folder was looked at.
						const record = await recordOf(worktreeId, ctx);
						const { activeSessions, archivedSessions } = await sessionsOf(things, holdersOf(record), ctx);
						const attached = [...activeSessions, ...archivedSessions];
						if (soleSession !== undefined) {
							if (attached.length !== 1 || attached[0] !== soleSession)
								throw refused("git: the worktree is not that session's alone", "sharedRefused");
						} else if (!force && attached.length > confirmedAttachedCount)
							throw refused(
								"git: sessions work in the worktree; force removes it all the same",
								"attachedRefused",
							);
						// In turn: a subagent's work may be on its way into another checkout.
						await turnIn(record.repoRoot, () =>
							removeWorktree(at, record, { force: force || dirtyCount > 0 }, ctx),
						);
						await store.drop({ thing, id: worktreeId, onlyIfEmpty: true }, ctx);
						return { removed: true, branch: record.branch };
					}),
				removeShipped: async ({ worktreeId, session, ...work }, ctx) => {
					const now = async () => (await store.of({ thing }, ctx)).find(({ id }) => id === worktreeId);
					const record = await now();
					// It went with its session.
					if (record === undefined) return { kind: "removed" };
					const heldBy = async () => {
						const held = await now();
						if (held?.path !== record.path || held.branch !== record.branch || held.writer !== undefined)
							return "Its record changed.";
						if (held.sessions.length > 1) return "Several sessions share it.";
						if (held.sessions[0] !== session) return "The session that did the work no longer has it.";
						const { archivedSessions } = await sessionsOf(things, held.sessions, ctx);
						return archivedSessions.length === 0 ? "Its session is not archived." : undefined;
					};
					const result = await removeShipped(await on(record.machine, ctx), record, { ...work, heldBy }, ctx);
					if (result.kind === "removed") await store.drop({ thing, id: worktreeId, onlyIfEmpty: true }, ctx);
					return result;
				},
				restore: async ({ worktreeId }, ctx) => {
					const record = await recordOf(worktreeId, ctx);
					try {
						const restored = await restoreWorktree(await on(record.machine, ctx), record, ctx);
						await store.touch({ thing }, ctx);
						return { restored };
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						const why = error instanceof CommandFailed ? error.said : String((error as Error).message ?? error);
						return { restored: false, error: why };
					}
				},
				cleanup: async ({ dryRun = false, worktreeIds }, ctx) => {
					const records = await store.of({ thing }, ctx);
					const result = await sweep(
						{
							things,
							records: records.filter(({ id }) => worktreeIds?.includes(id) ?? true),
							current: async ({ id }) => (await store.one({ thing, id }, ctx)) ?? undefined,
							rules: async () => (await store.effective({ thing }, ctx)).cleanup,
							reach: (record) => on(record.machine, ctx),
							drop: (record) => store.drop({ thing, id: record.id, onlyIfEmpty: true }, ctx),
							dryRun,
						},
						ctx,
					);
					if (!dryRun) await store.swept({ thing }, ctx);
					return result;
				},
				checkMerge: async ({ worktreeId, ...work }, ctx) => {
					const record = await recordOf(worktreeId, ctx);
					return checkMerge(await on(record.machine, ctx), record, work, ctx);
				},
				blockedBase: ({ worktreeId, ...work }, ctx) =>
					said(async () => {
						const record = await recordOf(worktreeId, ctx);
						return blockedBase(await on(record.machine, ctx), record, work, ctx);
					}),
				ship: async (work, ctx) => {
					const record = await recordOf(work.worktreeId, ctx);
					const result = await shipWork(await on(record.machine, ctx), record, work, ctx);
					if (result.kind === "pull") await store.touch({ thing }, ctx);
					return result;
				},
				revert: async ({ location: { machine, folder }, ...merge }, ctx) =>
					revertWork(await on(machine, ctx), { folder, ...merge }, ctx),
				canShip: ({ location }, ctx) =>
					said(async () => shipWays(await on(location.machine, ctx), location.folder, ctx)),
				hasWork: ({ worktreeId }, ctx) =>
					said(async () => {
						const record = await recordOf(worktreeId, ctx);
						return hasWork(await on(record.machine, ctx), record, ctx);
					}),
				baseNews: ({ asked }, ctx) =>
					said(async () => {
						const records = new Map((await store.of({ thing }, ctx)).map((record) => [record.id, record]));
						const byMachine = new Map<MachineId, Asked[]>();
						for (const { worktreeId, ...each } of asked) {
							const record = records.get(worktreeId);
							if (record === undefined) continue;
							byMachine.set(record.machine, [...(byMachine.get(record.machine) ?? []), { record, ...each }]);
						}
						const failed = (what: string, error: unknown) =>
							reportError(`git: looking for news of ${what}`, error, ctx);
						return baseNews(byMachine, on, failed, ctx);
					}),
				setSettings: (change, ctx) => store.configure({ thing, change }, ctx),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(Store, {})).clear({ thing }, ctx);
		},
	});
}

/** One worktrees thing in every project, the sweeps, and what a removed session leaves. */
function keepWorktrees(host: FacetHost<PiRoamPrincipal>) {
	serveSelections(host, [ProjectWorktreeThings]);
	contribute(host, gitPlugin.id("worktrees-keeper"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const keep = self.registry(MachineConnections);

		self.contribute(SessionRemoved, async (session, ctx) => {
			const store = await ctx.get(Store, {});
			const things = await ctx.get(Things, {});
			for (const { thing, record } of await store.all({}, ctx)) {
				if (!holdersOf(record).includes(session)) continue;
				const at = { thing, id: record.id };
				await store.detach({ ...at, session }, ctx);
				const home = (await store.home({ thing }, ctx)).workspace ?? (await things.pi({}, ctx));
				await removeAbandoned(
					{
						things,
						reach: (each) => connect(things, keep.value, home, each.machine, ctx),
						drop: () => store.drop({ ...at, onlyIfEmpty: true }, ctx),
					},
					{ ...record, sessions: record.sessions.filter((each) => each !== session) },
					ctx,
				);
			}
		});

		self.onLive(async (life) => {
			await runtime.value.host
				.root(async (ctx) => {
					const store = await ctx.get(Store, {});
					const things = await ctx.get(Things, {});
					const pi = await things.pi({}, ctx);
					const list = await ctx.get(SelectionList, {
						screen: "gdezan-git-worktrees",
						selection: ProjectWorktreeThings.name,
						workspace: PI_WORKSPACE,
					});
					let homes: { thing: ThingId; workspace: WorkspaceId }[] = [];
					const watched = await list.list.watch(ctx);
					const keepThings = async ({ rows, moreAfter }: typeof watched.value) => {
						const worktrees = rows.filter((row) => row.kind === WorktreesKind.name);
						homes = worktrees.map((row) => ({ thing: row.row as ThingId, workspace: row.parent }));
						await store.homes({ rows: homes }, ctx);
						// With rows still to come, a project's thing may be among them.
						if (moreAfter) return void (await list.more(ctx));
						const have = new Set(worktrees.map((row) => row.parent));
						// Global's seeded thing first: one made before it would stand for it, and Global would get none.
						if (!have.has(pi)) return;
						for (const row of rows) {
							const workspace = row.row as WorkspaceId;
							if (row.kind !== Project.name || have.has(workspace)) continue;
							const by = { kind: "plugin", plugin: gitPlugin.name } as const;
							const args = { workspace, name: "Worktrees", input: {}, by, key: workspace };
							await makeThing(things, WorktreesKind, args, ctx).catch((error: unknown) =>
								reportError("git: a project's worktrees", error, ctx),
							);
						}
					};

					const sweepAll = async () => {
						for (const { thing, workspace } of homes)
							try {
								await sweep(
									{
										things,
										records: await store.of({ thing }, ctx),
										current: async ({ id }) =>
											(await store.of({ thing }, ctx)).find((each) => each.id === id),
										rules: async () => (await store.effective({ thing }, ctx)).cleanup,
										reach: (record) => connect(things, keep.value, workspace, record.machine, ctx),
										drop: (record) => store.drop({ thing, id: record.id, onlyIfEmpty: true }, ctx),
										dryRun: false,
									},
									ctx,
								);
								await store.swept({ thing }, ctx);
							} catch (error) {
								reportError("git: cleaning up worktrees", error, ctx);
							}
					};

					await keepThings(watched.value);
					watched.start(async (call) => {
						if (call.kind === "value") await keepThings(call.value);
					});
					const first = setTimeout(() => void sweepAll(), FIRST_SWEEP_MS).unref();
					const hourly = setInterval(() => void sweepAll(), SWEEP_MS).unref();
					try {
						await untilAborted(ctx);
					} finally {
						clearTimeout(first);
						clearInterval(hourly);
					}
				}, life)
				.catch((error: unknown) => {
					if (life.abortSignal?.aborted !== true) throw error;
				});
		});
	});
}
