// Project folders on the server: the thing each project gets, its methods, and the store that keeps the lists, runs the
// clones and remembers what a search found.
import {
	and,
	appendedPath,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	type Ctx,
	contribute,
	eq,
	type FacetHost,
	FolderPath,
	gt,
	int,
	invalid,
	json,
	lte,
	method,
	nul,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	parentPath,
	queries,
	query,
	reportError,
	SelectionList,
	str,
	ThingId,
	union,
	untilAborted,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	makeThing,
	placedFolder,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { nearestDefaults } from "@earendil-works/pi-roam/v1/server/sessions";
import { IdentityKind } from "../identity.ts";
import { gdUiPlugin } from "../plugin.ts";
import { CloneArgs, CloneJob, type CloneResult, type Progress, removeFolder, runClone, temporary } from "./clone.ts";
import { At, Clone, Folder, FoldersKind, ProjectFolderThings } from "./contract.ts";
import {
	branchOf,
	checkoutsOn,
	connected,
	destination,
	freeBeside,
	fullPath,
	ignoredFiles,
	ignoredPaths,
	must,
	prefixOf,
	reacher,
	repositoryOf,
	statusOf,
} from "./machine.ts";
import { folderName, mayClone, overProtocol, type Protocol, protocolOf, repositoryName } from "./remote.ts";

/** How long a finished clone nobody asked to keep stays in `clones`. */
const DONE_MS = 30_000;
/** How long what a search found on a machine is used again. */
const SEARCH_MS = 5 * 60_000;
const FOUND_MAX = 3;
const ROWS_MAX = 500;

const Folders = gdUiPlugin.table("project-folders", {
	version: 1,
	columns: {
		thing: str<ThingId>(),
		machine: str<MachineId>(),
		folder: str<FolderPath>(),
		repository: str(),
		branch: str(),
	},
	key: ["thing", "machine", "folder"],
});

const Removed = gdUiPlugin.table("project-folders-removed", {
	version: 1,
	columns: { thing: str<ThingId>(), machine: str<MachineId>(), folder: str<FolderPath>() },
	key: ["thing", "machine", "folder"],
});

/** Clones that ended. `expires`: when the row goes by itself, 0 for never. `leftover`: what a failed one left. */
const Ended = gdUiPlugin.table("project-clones", {
	version: 1,
	columns: {
		id: str(),
		thing: str<ThingId>(),
		machine: str<MachineId>(),
		folder: str<FolderPath>(),
		expires: int(),
		leftover: str(),
		clone: json(Clone, { version: 1 }),
		args: json(CloneArgs, { version: 1 }),
	},
	key: ["id"],
});

const OfThing = obj({ thing: ThingId });
const OfClone = obj({ thing: ThingId, id: str() });
const Kept = obj({ thing: ThingId, machine: MachineId, folder: FolderPath, repository: str(), branch: str() });
const Running = obj({ thing: ThingId, clone: Clone });

/** Server code of this plugin only: it checks no caller. */
const Store = gdUiPlugin.local("folders-store", {
	version: 1,
	params: {},
	members: {
		folders: queries(Folder, { of: OfThing }),
		removed: queries(At, { of: OfThing }),
		ended: queries(Clone, { of: OfThing }),
		running: arr(Running),
		add: method(Kept),
		/** Updates a folder still on the list. */
		saw: method(Kept),
		remove: method(obj({ thing: ThingId, machine: MachineId, folder: FolderPath })),
		start: method(CloneArgs, obj({ id: str() })),
		/** Whether a running clone is making that folder: its destination, or the temporary folder beside it. */
		reserved: method(At, bool()),
		/** Whether that clone still runs. */
		active: method(OfClone, bool()),
		cancel: method(OfClone),
		get: method(OfClone, union([obj({ clone: Clone, args: CloneArgs, leftover: str() }), nul()])),
		drop: method(OfClone),
		clear: method(OfThing),
		/** The git checkouts on a machine, searched once for all who ask within a few minutes. */
		search: method(
			obj({ workspace: WorkspaceId, machine: MachineId, parents: arr(str()), again: bool() }),
			obj({ checkouts: arr(obj({ folder: str(), key: str() })), partial: bool() }),
		),
		/** The projects there are, as the keeper sees them. */
		projects: method(obj({ workspaces: arr(WorkspaceId) })),
		/** The project's own folder, from its session defaults. */
		own: method(obj({ workspace: WorkspaceId }), union([At, nul()])),
		/** The folder most of the machine's other projects are in, or `null`. */
		beside: method(obj({ thing: ThingId, workspace: WorkspaceId, machine: MachineId }), union([str(), nul()])),
	},
});

const same = (a: At) => (b: At) => a.machine === b.machine && a.folder === b.folder;

export function foldersServer(host: FacetHost<PiRoamPrincipal>) {
	serveStore(host);
	serveKind(host);
	keepProjectThings(host);
}

function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const folders = self.table(Folders);
		const removed = self.table(Removed);
		const ended = self.table(Ended);
		const things = self.get(Things, {});
		const keep = self.registry(MachineConnections);
		const runtime = self.registry(ServerRuntime);
		const cancelling = self.writable<readonly string[]>([]);
		let projects: readonly WorkspaceId[] = [];
		const searches = new Map<MachineId, { at: number; found: ReturnType<typeof checkoutsOn> }>();

		const sweep = () => {
			void self
				.tx(async (tx) => {
					tx.deleteWhere(ended, (row) => and(gt(row.expires, 0), lte(row.expires, Date.now())));
					return null;
				}, BACKGROUND_CONTEXT)
				// The store ended: its next start sweeps.
				.catch(() => {});
		};
		const sweepLater = () => setTimeout(sweep, DONE_MS + 100).unref();
		self.onLive(() => {
			sweep();
			sweepLater();
		});

		const job = self.job(CloneJob, {
			run: (args, ctx) =>
				runClone(
					reacher(things, () => keep.value),
					args,
					ctx,
				),
			finish: (outcome, tx) => {
				const { args, state } = outcome;
				let result: CloneResult;
				if (outcome.kind === "done") result = outcome.result;
				else {
					const { error } = outcome;
					const leftover = temporary(args.folder, outcome.id);
					result =
						error.kind === "aborted"
							? { kind: "cancelled", problem: "", leftover }
							: {
									kind: "failed",
									problem:
										error.kind === "threw" ? error.error.message : "Pi restarted too often while cloning.",
									leftover,
								};
				}
				const { thing, machine } = args;
				if (result.kind === "done" && args.into === null) {
					const { saved: folder, repository, branch } = result;
					tx.put(folders, { thing, machine, folder, repository, branch });
					tx.delete(removed, { thing, machine, folder });
				}
				const keepForever = result.kind !== "done" || args.asked !== null || state.failed.length > 0;
				tx.put(ended, {
					id: outcome.id,
					thing,
					machine,
					folder: args.folder,
					expires: keepForever ? 0 : Date.now() + DONE_MS,
					leftover: result.kind === "done" ? "" : result.leftover,
					args,
					clone: {
						...shown(outcome.id, args, state),
						saved: result.kind === "done" ? result.saved : args.into,
						state: result.kind,
						problem: result.kind === "done" ? "" : result.problem,
					},
				});
				if (!keepForever) sweepLater();
			},
		});

		const running = (id: string, thing: ThingId) =>
			job.running.value.some((run) => run.id === id && run.phase !== "blocked" && run.args.thing === thing);
		/** Stops a run, and waits until its end is stored. */
		const stop = async (id: string, context: Context) => {
			// It may end by itself before the wait starts.
			const stored = job.outcome(id, context).catch(() => {});
			await job.abort(id, context);
			await stored;
		};
		const start = (args: CloneArgs, context: Context) =>
			self.tx(async (tx) => {
				const key = `${args.machine}:${args.folder}`;
				const current = job.running.value.some((run) => run.phase !== "blocked" && run.key === key);
				if (current) throw invalid("args", "A clone into this destination is already in progress.");
				const leftovers = [...args.leftovers];
				// A new clone into a destination replaces the ended ones there.
				const there = query(Ended).where((row) => and(eq(row.machine, args.machine), eq(row.folder, args.folder)));
				for await (const row of tx.rows(ended, there)) {
					if (row.thing !== args.thing) continue;
					if (row.leftover !== "") leftovers.push(row.leftover);
					tx.delete(ended, { id: row.id });
				}
				return { id: tx.start(job, { ...args, leftovers }, { key }).id };
			}, context);

		/** As the server: what people can't see of each other's projects is read, never answered. */
		const ownFolder = (workspace: WorkspaceId, context: Context) =>
			runtime.value.host.root(async (own) => {
				const { location } = await nearestDefaults(workspace, own);
				return location?.kind === "folder" ? location.location : null;
			}, context);

		const foldersOn = (machine: MachineId, context: Context) =>
			self.tx(async (tx) => {
				const rows: { thing: ThingId; folder: FolderPath }[] = [];
				for await (const row of tx.rows(
					folders,
					query(Folders).where((r) => eq(r.machine, machine)),
				))
					rows.push(row);
				return rows;
			}, context);
		const parentsOn = async (machine: MachineId, context: Context) =>
			(await foldersOn(machine, context)).map((row) => parentPath(row.folder)!);

		return {
			folders: self.queries(
				folders,
				{ map: ({ machine, folder, repository, branch }) => ({ machine, folder, repository, branch }) },
				{ of: ({ thing }: { thing: ThingId }) => query(Folders).where((row) => eq(row.thing, thing)) },
			),
			removed: self.queries(
				removed,
				{ map: ({ machine, folder }) => ({ machine, folder }) },
				{ of: ({ thing }: { thing: ThingId }) => query(Removed).where((row) => eq(row.thing, thing)) },
			),
			ended: self.queries(
				ended,
				{ map: ({ clone }) => clone },
				{ of: ({ thing }: { thing: ThingId }) => query(Ended).where((row) => eq(row.thing, thing)) },
			),
			running: self.derive([job.running, cancelling], ([runs, cancelled]) =>
				runs.flatMap((run) => {
					if (run.phase === "blocked") return [];
					const state = cancelled.includes(run.id) ? ("cancelling" as const) : ("running" as const);
					return [{ thing: run.args.thing, clone: { ...shown(run.id, run.args, run.state!), state } }];
				}),
			),
			add: ({ thing, machine, folder, repository, branch }, ctx) =>
				self.tx(async (tx) => {
					tx.put(folders, { thing, machine, folder, repository, branch });
					tx.delete(removed, { thing, machine, folder });
					return null;
				}, ctx),
			saw: ({ thing, machine, folder, repository, branch }, ctx) =>
				self.tx(async (tx) => {
					tx.update(folders, { thing, machine, folder }, { repository, branch });
					return null;
				}, ctx),
			remove: (row, ctx) =>
				self.tx(async (tx) => {
					tx.delete(folders, row);
					tx.put(removed, row);
					return null;
				}, ctx),
			start,
			// A run for failed files copies into a folder that is there and in use: it reserves nothing.
			reserved: async ({ machine, folder }) =>
				job.running.value.some(
					(run) =>
						run.phase !== "blocked" &&
						run.args.into === null &&
						run.args.machine === machine &&
						(folder === run.args.folder || folder === temporary(run.args.folder, run.id)),
				),
			active: async ({ thing, id }) => running(id, thing),
			cancel: async ({ thing, id }, ctx) => {
				if (running(id, thing)) {
					cancelling.set([...cancelling.value, id]);
					await stop(id, ctx);
					cancelling.set(cancelling.value.filter((each) => each !== id));
					return null;
				}
				const row = await self.tx((tx) => tx.get(ended, { id }), ctx);
				// Cancelled twice, or just too late: nothing left to stop.
				if (row?.thing !== thing) throw invalid("args", "No clone of that id.");
				return null;
			},
			get: async ({ thing, id }, ctx) => {
				const row = await self.tx((tx) => tx.get(ended, { id }), ctx);
				return row?.thing === thing ? { clone: row.clone, args: row.args, leftover: row.leftover } : null;
			},
			drop: ({ thing, id }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(ended, { id }))?.thing === thing) tx.delete(ended, { id });
					return null;
				}, ctx),
			clear: async ({ thing }, ctx) => {
				for (const run of job.running.value)
					if (run.phase !== "blocked" && run.args.thing === thing) await stop(run.id, ctx);
				return self.tx(async (tx) => {
					tx.deleteWhere(folders, (row) => eq(row.thing, thing));
					tx.deleteWhere(removed, (row) => eq(row.thing, thing));
					tx.deleteWhere(ended, (row) => eq(row.thing, thing));
					return null;
				}, ctx);
			},
			search: async ({ workspace, machine, parents, again }, ctx) => {
				let search = searches.get(machine);
				// One under way is joined, also by who asks to search again.
				if (
					search === undefined ||
					(again && search.at !== 0) ||
					(search.at !== 0 && Date.now() - search.at > SEARCH_MS)
				) {
					// Every project's folders there: the answer is shared by all who ask.
					const found = Promise.all([
						connected(things, keep.value, workspace, machine, BACKGROUND_CONTEXT),
						parentsOn(machine, ctx),
					]).then(([at, listed]) => checkoutsOn(at, [...new Set([...parents, ...listed])], BACKGROUND_CONTEXT));
					const started = { at: 0, found };
					searches.set(machine, started);
					found.then(
						() => {
							started.at = Date.now();
						},
						() => searches.delete(machine),
					);
					search = started;
				}
				return search.found;
			},
			projects: async ({ workspaces }) => {
				projects = workspaces;
				return null;
			},
			own: ({ workspace }, ctx) => ownFolder(workspace, ctx),
			beside: async ({ thing, workspace, machine }, ctx) => {
				const others = await Promise.all(
					projects.filter((each) => each !== workspace).map((each) => ownFolder(each, ctx).catch(() => null)),
				);
				const listed = (await foldersOn(machine, ctx))
					.filter((row) => row.thing !== thing)
					.map((row) => ({ machine, folder: row.folder }));
				const there = [...others, ...listed].flatMap((each) => (each?.machine === machine ? [each.folder] : []));
				const counts = new Map<string, number>();
				// A project's default may be listed too: its folder counts once.
				for (const folder of new Set(there)) {
					const parent = parentPath(folder)!;
					counts.set(parent, (counts.get(parent) ?? 0) + 1);
				}
				return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
			},
		};
	});
}

/** A run as people see it, before how it ended. */
function shown(id: string, args: CloneArgs, state: Progress): Clone {
	const { from, machine, folder, asked, files } = args;
	const { stage, percent, detail, heard, fellBack, copied, failed } = state;
	return {
		id,
		from,
		machine,
		folder,
		saved: args.into,
		state: "running",
		stage,
		percent,
		detail,
		heard,
		protocol: fellBack ? state.protocol : args.protocol,
		fellBack,
		copied,
		total: files.length,
		problem: "",
		failed,
		asked,
	};
}

function serveKind(host: FacetHost<PiRoamPrincipal>) {
	thingServer(host, FoldersKind, {
		implement: ({ thing, workspace, caller, self }) => {
			const store = self.get(Store, {});
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const reach = reacher(things, () => keep.value);
			const on = (machine: MachineId, context: Context) => reach(workspace, machine, caller, context);

			const listed = async (context: Ctx<PiRoamPrincipal>) => {
				const [folders, removed, own] = await Promise.all([
					store.folders.of.page({ thing }, ROWS_MAX, context),
					store.removed.of.page({ thing }, ROWS_MAX, context),
					store.own({ workspace }, context),
				]);
				return { folders: folders.items, removed: removed.items, own };
			};
			/** A typed path as it is listed: the machine's spelling where it is there. */
			const spelled = async (at: MachineHost, typed: string, context: Context) => {
				const full = fullPath(at, typed);
				const placed = await placedFolder(at.env, full, context);
				return placed.ok ? placed.value : (full as FolderPath);
			};
			const sourceOf = async (from: At, context: Context) => {
				const source = await on(from.machine, context);
				const repository = await repositoryOf(source, from.folder, context);
				return { source, ...repository };
			};
			const cloneable = (url: string, protocol: Protocol) => {
				const form = overProtocol(url, protocol);
				return form !== undefined && mayClone(form) ? form : null;
			};
			const remoteOf = async (from: At, context: Context) => {
				const { source, url } = await sourceOf(from, context);
				if (url === "") throw invalid("args", "This folder has no Git remote to clone from.");
				const own = protocolOf(url);
				// Another protocol's form of a URL git must not get at all (ext::, http) is no better than it.
				if (own === undefined || !mayClone(url))
					// Without the remote itself: what git is not given may hold anything.
					throw invalid("args", "This folder's remote is no https or ssh address that can be cloned.");
				const forms = { ssh: cloneable(url, "ssh"), https: cloneable(url, "https") };
				const protocol: Protocol = forms[own] !== null ? own : own === "ssh" ? "https" : "ssh";
				return { source, url, forms, protocol };
			};

			/**
			 * The repositories that are the project's (its own folder's, and the listed ones'), and where in one of them the
			 * project sits.
			 */
			const repositories = async ({ folders, own }: Awaited<ReturnType<typeof listed>>, context: Context) => {
				const keys = new Set(folders.map((each) => each.repository).filter((key) => key !== ""));
				let cloneUrl = "";
				let subfolder: string | undefined;
				let unread = false;
				if (own !== null) {
					try {
						const { source, url, key } = await sourceOf(own, context);
						if (key !== "") keys.add(key);
						cloneUrl = url;
						subfolder = await prefixOf(source, own.folder, context);
					} catch {
						// Its machine is offline, or it is no repository: the listed folders still say which are the project's.
						context.abortSignal?.throwIfAborted();
						unread = !(await readable(own, context));
					}
				}
				// The default can't say: a listed folder of a repository does.
				for (const place of folders) {
					if (subfolder !== undefined) break;
					if (place.repository === "") continue;
					try {
						subfolder = await prefixOf(await on(place.machine, context), place.folder, context);
					} catch {
						context.abortSignal?.throwIfAborted();
					}
				}
				const remote = mayClone(cloneUrl) || folders.some((each) => each.repository !== "");
				return { keys, subfolder: subfolder ?? "", unread, remote };
			};
			const readable = async (own: At, context: Context) => {
				try {
					return (await placedFolder((await on(own.machine, context)).env, own.folder, context)).ok;
				} catch {
					context.abortSignal?.throwIfAborted();
					return false;
				}
			};

			/** What stands for the project in the checkout at `root`: its subfolder, or the root where that is missing. */
			const counterpart = async (at: MachineHost, root: FolderPath, subfolder: string, context: Context) => {
				if (subfolder === "") return root;
				const sub = await placedFolder(at.env, appendedPath(root, subfolder)!, context);
				return sub.ok ? sub.value : root;
			};
			/** The checkout `folder` speaks of: itself a root, or the project's subfolder of one. */
			const checkoutOf = async (at: MachineHost, folder: FolderPath, subfolder: string, context: Context) => {
				if (must(await at.env.exists(appendedPath(folder, ".git")!, context))) return folder;
				if (subfolder === "") return undefined;
				const prefix = await prefixOf(at, folder, context).catch(() => {
					context.abortSignal?.throwIfAborted();
				});
				if (prefix !== subfolder) return undefined;
				let root: string = folder;
				for (const _ of subfolder.split("/")) root = parentPath(root)!;
				return root as FolderPath;
			};

			return {
				folders: () =>
					self.derive([self.liveQuery(store.folders.of, { thing }, { first: ROWS_MAX })], ([{ rows }]) => rows),
				removed: () =>
					self.derive([self.liveQuery(store.removed.of, { thing }, { first: ROWS_MAX })], ([{ rows }]) => rows),
				clones: () =>
					self.derive(
						[store.running, self.liveQuery(store.ended.of, { thing }, { first: ROWS_MAX })],
						([running, { rows }]) => {
							const now = running.filter((each) => each.thing === thing).map((each) => each.clone);
							return [...rows.filter((row) => !now.some((each) => each.id === row.id)), ...now];
						},
					),
				add: async ({ machine, folder, ifSame }, ctx) => {
					const project = await listed(ctx);
					const isOwn = (place: At) => project.own !== null && same(project.own)(place);
					// The project's own folder is placed already, and is listed as it stops being the default while its
					// machine may be off: `look` fills in the rest once it answers.
					const refuseReserved = async (place: FolderPath) => {
						if (await store.reserved({ machine, folder: place }, ctx))
							throw invalid("args", "That folder is still being cloned.");
					};
					if (isOwn({ machine, folder: folder as FolderPath })) {
						await refuseReserved(folder as FolderPath);
						const own = { machine, folder: folder as FolderPath };
						const added = project.folders.find(same(own)) ?? { ...own, repository: "", branch: "" };
						await store.add({ thing, ...added }, ctx);
						return added;
					}
					const at = await on(machine, ctx);
					const placed = await placedFolder(at.env, fullPath(at, folder), ctx);
					if (!placed.ok) throw invalid("args", `No folder at ${folder}: ${placed.error.message}`);
					await refuseReserved(placed.value);
					const { key } = await repositoryOf(at, placed.value, ctx);
					const added = {
						machine,
						folder: placed.value,
						repository: key,
						branch: await branchOf(at, placed.value, ctx),
					};
					if (ifSame === true && !isOwn(added)) {
						const { keys, unread } = await repositories(project, ctx);
						// An own folder that can't be read may have a repository this one isn't.
						if (!keys.has(key) && (keys.size > 0 || unread)) return added;
					}
					await store.add({ thing, ...added }, ctx);
					return added;
				},
				remove: async ({ machine, folder }, ctx) => {
					const { folders, own } = await listed(ctx);
					// One named as it is listed needs no machine: it can be taken off while its machine is off.
					const named = [...folders, ...(own === null ? [] : [own])].some(
						same({ machine, folder: folder as FolderPath }),
					);
					const place = named ? (folder as FolderPath) : await spelled(await on(machine, ctx), folder, ctx);
					if (own !== null && same(own)({ machine, folder: place }))
						throw invalid(
							"args",
							"This is the project's own folder: change it in the project's session defaults instead.",
						);
					await store.remove({ thing, machine, folder: place }, ctx);
					return null;
				},
				find: async ({ machine, again }, ctx) => {
					const at = await on(machine, ctx);
					const project = await listed(ctx);
					const { folders, removed, own } = project;
					const { keys, subfolder, remote } = await repositories(project, ctx);
					if (keys.size === 0) return { found: [], partial: false, remote };
					const skip = [...folders, ...removed, ...(own === null ? [] : [own])];
					const parents = [
						...new Set(skip.filter((each) => each.machine === machine).map((each) => parentPath(each.folder)!)),
					];
					const { checkouts, partial } = await store.search(
						{ workspace, machine, parents, again: again === true },
						ctx,
					);
					const beside = (folder: string) => parents.includes(parentPath(folder)!);
					const depth = (folder: string) => folder.split(/[\\/]/).length;
					const candidates = checkouts
						.filter(({ key }) => keys.has(key))
						.sort(
							(a, b) =>
								Number(beside(b.folder)) - Number(beside(a.folder)) ||
								depth(a.folder) - depth(b.folder) ||
								a.folder.localeCompare(b.folder),
						);
					const found: Folder[] = [];
					for (const { folder: checkout, key } of candidates) {
						if (found.length === FOUND_MAX) break;
						const root = await placedFolder(at.env, checkout, ctx);
						// Gone since the search.
						if (!root.ok) continue;
						const folder = await counterpart(at, root.value, subfolder, ctx);
						if (skip.some(same({ machine, folder })) || found.some((each) => each.folder === folder)) continue;
						found.push({ machine, folder, repository: key, branch: await branchOf(at, folder, ctx) });
					}
					return { found, partial, remote };
				},
				look: async ({ places }, ctx) => {
					const { folders } = await listed(ctx);
					return Promise.all(
						places.map(async ({ machine, folder }) => {
							const none = {
								machine,
								folder,
								reached: false,
								exists: false,
								repository: "",
								branch: "",
								changed: 0,
							};
							try {
								const at = await on(machine, ctx);
								if (!(await placedFolder(at.env, folder, ctx)).ok) return { ...none, reached: true };
								const { branch, changed } = await statusOf(at, folder, ctx);
								const { key: repository } = await repositoryOf(at, folder, ctx);
								const saved = folders.find(same({ machine, folder }));
								if (saved !== undefined && (saved.branch !== branch || saved.repository !== repository))
									await store.saw({ thing, machine, folder, repository, branch }, ctx);
								return { machine, folder, reached: true, exists: true, repository, branch, changed };
							} catch {
								// One place that can't be read says so; the others are still looked at.
								ctx.abortSignal?.throwIfAborted();
								return none;
							}
						}),
					);
				},
				check: async ({ from, machine, path }, ctx) => {
					const at = await on(machine, ctx);
					const { folder, is } = await destination(at, path, ctx);
					const answer = { folder, branch: "", saved: false, free: "" };
					if (await store.reserved({ machine, folder }, ctx)) return { ...answer, is: "cloning" as const };
					if (is === "new" || is === "empty") return { ...answer, is };
					if (is === "full") {
						const project = await listed(ctx);
						const { subfolder } = await repositories(project, ctx);
						const root = await checkoutOf(at, folder, subfolder, ctx);
						const key = root === undefined ? "" : (await repositoryOf(at, root, ctx)).key;
						if (root !== undefined && key !== "" && key === (await sourceOf(from, ctx)).key) {
							const place = await counterpart(at, root, subfolder, ctx);
							const { folders, own } = project;
							const saved = [...folders, ...(own === null ? [] : [own])].some(same({ machine, folder: place }));
							const branch = await branchOf(at, root, ctx);
							return { folder: place, is: "repository" as const, branch, saved, free: "" };
						}
					}
					const free = await freeBeside(at, folder, ctx);
					return { ...answer, is: is === "file" ? ("file" as const) : ("taken" as const), free };
				},
				plan: async ({ from, machine }, ctx) => {
					const at = await on(machine, ctx);
					const { url, forms, protocol } = await remoteOf(from, ctx);
					const parent = (await store.beside({ thing, workspace, machine }, ctx)) ?? at.home;
					const path = appendedPath(parent, folderName(url)) as FolderPath;
					return { repository: repositoryName(url), ...forms, protocol, path };
				},
				ignored: async ({ from, search }, ctx) =>
					ignoredFiles(await on(from.machine, ctx), from.folder, search ?? "", ctx),
				clone: async ({ from, machine, path, protocol: asked, files, asked: session }, ctx) => {
					const at = await on(machine, ctx);
					const remote = await remoteOf(from, ctx);
					const protocol = asked ?? remote.protocol;
					const url = remote.forms[protocol];
					if (url === null) throw invalid("args", `This repository has no ${protocol} address to clone from.`);
					const chosen = [...new Set(files)];
					if (chosen.length > 0) {
						const ignored = new Set(await ignoredPaths(remote.source, from.folder, ctx));
						const other = chosen.find((file) => !ignored.has(file));
						if (other !== undefined)
							throw invalid("args", `${other} is not an ignored file of the source folder.`);
					}
					const there = await destination(at, path, ctx);
					if (there.is === "file")
						throw invalid("args", "Destination path already exists and is not a directory.");
					if (there.is === "full") throw invalid("args", "Destination path already exists and is not empty.");
					return store.start(
						{
							thing,
							workspace,
							caller,
							// An agent's clone is its own session's, whatever it says.
							asked: caller.kind === "agent" ? caller.session : session,
							from,
							machine,
							folder: there.folder,
							url,
							protocol,
							subfolder: await prefixOf(remote.source, from.folder, ctx),
							files: chosen,
							leftovers: [],
							into: null,
						},
						ctx,
					);
				},
				cancel: ({ id }, ctx) => store.cancel({ thing, id }, ctx),
				rerun: async ({ id }, ctx) => {
					const row = await store.get({ thing, id }, ctx);
					if (row === null) throw invalid("args", "No ended clone of that id.");
					const { clone, args, leftover } = row;
					await on(args.machine, ctx);
					await on(args.from.machine, ctx);
					if (clone.state === "done" && clone.failed.length === 0)
						throw invalid("args", "Nothing failed: there is nothing to retry.");
					const again =
						clone.state === "done"
							? { into: clone.saved, files: clone.failed.map((each) => each.path), leftovers: [] }
							: { leftovers: leftover === "" ? [] : [leftover] };
					return store.start({ ...args, ...again, caller }, ctx);
				},
				dismiss: async ({ id }, ctx) => {
					if (await store.active({ thing, id }, ctx))
						throw invalid("args", "That clone is still running: cancel it first.");
					const row = await store.get({ thing, id }, ctx);
					if (row === null) return null;
					if (row.leftover !== "") {
						try {
							await removeFolder(await on(row.args.machine, ctx), row.leftover);
						} catch {
							// Its machine is gone: the clone is forgotten all the same.
							ctx.abortSignal?.throwIfAborted();
						}
					}
					return store.drop({ thing, id }, ctx);
				},
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(Store, {})).clear({ thing }, ctx);
		},
	});
}

/** One folders thing and one identity per project: made as the project appears, and again if someone removes it. */
function keepProjectThings(host: FacetHost<PiRoamPrincipal>) {
	serveSelections(host, [ProjectFolderThings]);
	contribute(host, gdUiPlugin.id("folders-keeper"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (life) => {
			await runtime.value.host
				.root(async (ctx) => {
					// Taking the store up also resumes the clones a restart cut off.
					const store = await ctx.get(Store, {});
					const things = await ctx.get(Things, {});
					const list = await ctx.get(SelectionList, {
						screen: "gd-ui-project-folders",
						selection: ProjectFolderThings.name,
						workspace: PI_WORKSPACE,
					});
					const watched = await list.list.watch(ctx);
					const keep = async ({ rows, moreAfter }: typeof watched.value) => {
						const projects = rows.filter((row) => row.kind === Project.name).map((row) => row.row as WorkspaceId);
						await store.projects({ workspaces: projects }, ctx);
						// With rows still to come, a project's thing may be among them.
						if (moreAfter) return void (await list.more(ctx));
						const folders = new Set(rows.filter((row) => row.kind === FoldersKind.name).map((row) => row.parent));
						const identities = new Set(
							rows.filter((row) => row.kind === IdentityKind.name).map((row) => row.parent),
						);
						for (const workspace of projects) {
							const by = { kind: "plugin", plugin: gdUiPlugin.name } as const;
							const args = { workspace, input: {}, by, key: workspace };
							if (!folders.has(workspace))
								await makeThing(things, FoldersKind, { ...args, name: "Folders" }, ctx).catch(
									(error: unknown) => reportError("gd-ui: a project's folders", error, ctx),
								);
							if (!identities.has(workspace))
								await makeThing(things, IdentityKind, { ...args, name: "Project icon" }, ctx).catch(
									(error: unknown) => reportError("gd-ui: a project's icon", error, ctx),
								);
						}
					};
					await keep(watched.value);
					watched.start(async (call) => {
						if (call.kind === "value") await keep(call.value);
					});
					await untilAborted(ctx);
				}, life)
				.catch((error: unknown) => {
					if (life.abortSignal?.aborted !== true) throw error;
				});
		});
	});
}
