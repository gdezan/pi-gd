// What the sidebar's rows say that their lists don't carry: open questions, machines, and each checkout's git state.
import { RequestInbox, type SessionId, type WorkspaceId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { plugin, useAction, useHeld, usePageSlot, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import type { PausedSession, UsageRecoverySnapshot } from "../provider-usage/contract.web.ts";
import { cell, put } from "./cell.ts";
import { hostName } from "./look.tsx";
import type { Ask } from "./standing.ts";

/** Whether the sidebar draws the session list, whose rows follow all of this. */
export const listed = cell(false);

export const asks = cell<ReadonlyMap<string, Ask>>(new Map());

export type MachineSeen = {
	readonly id: MachineId;
	readonly name: string;
	readonly off: boolean;
	/** The person may start sessions on it. */
	readonly usable: boolean;
	/** Pi runs on it. */
	readonly here: boolean;
};
type BadgedMachine = MachineSeen & { readonly badge: string };

/** The machines a session may work on. */
export const machines = cell<ReadonlyMap<string, BadgedMachine>>(new Map());

/** Where each session on the page works. */
export const locations = cell<ReadonlyMap<string, Location>>(new Map());

/** Where each place's sessions work, one of each folder: what a session there can start on or go on in. */
export const checkoutsAt = cell<ReadonlyMap<string, readonly Location[]>>(new Map());

export type Checkout = {
	readonly machine: string;
	readonly root: string;
	readonly branch: string;
	/** The branch it left, as git names it: `origin/main`. */
	readonly base: string | undefined;
	readonly ahead: number;
	readonly files: readonly string[];
};
/** Each checkout's state by `keyOf` its location. */
export const checkouts = cell<ReadonlyMap<string, Checkout>>(new Map());
export const keyOf = ({ machine, folder }: Location) => `${machine}\n${folder}`;
export const choiceKey = (choice: LocationChoiceOrNull) =>
	choice === null ? "" : choice.kind === "folder" ? keyOf(choice.location) : choice.machine;

let clock = Date.now();
const ticks = new Set<() => void>();
/** The time to the half minute, while something shows it. */
export function useNow(): number {
	return useSyncExternalStore(
		(changed) => {
			const timer = setInterval(() => {
				clock = Date.now();
				changed();
			}, 30_000);
			ticks.add(changed);
			return () => {
				clearInterval(timer);
				ticks.delete(changed);
			};
		},
		() => clock,
	);
}

const REVISION = ["revision"] as const;
const PAGE = 50;

// Named here, not imported from provider-usage's web code: gd-ui works with provider-usage uninstalled, and the slot
// then keeps its empty first value.
const UsageRecoverySlot = plugin("gdezan.provider-usage").pageSlot<UsageRecoverySnapshot>("recovery-state", {
	initial: { autoResumeDefault: true, armed: {}, cooldowns: {}, bySession: {} },
});

/** Each session's armed usage-limit wait, as provider-usage publishes it; empty while it isn't installed. */
export function useLimitWaits(): Readonly<Record<string, PausedSession>> {
	return usePageSlot(UsageRecoverySlot)[0].bySession;
}

/** Follows the questions open for this person, for as long as it is drawn. */
export function AsksFeed() {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `revision` says that the questions changed.
	useEffect(() => {
		if (held === undefined) return;
		let current = true;
		void overlap((ctx) => held.plain.actionablePage({ limit: PAGE }, ctx)).then((page) => {
			if (!current || page.kind !== "done") return;
			// A session's newest question is the one its row tells.
			const rows = page.value.rows.toSorted((a, b) => a.raisedAt - b.raisedAt);
			asks.set(new Map(rows.map((row) => [row.workspace, { text: row.description, raisedAt: row.raisedAt }])));
		});
		return () => {
			current = false;
		};
	}, [held, revision, overlap]);
	return null;
}

/** What Pi Roam names its own machine until someone renames it. */
const SEEDED = "This device";

/** The machines a person sees at `workspace`, the one Pi runs on first; `undefined` until they are known. */
export function useMachineList(workspace: WorkspaceId): readonly MachineSeen[] | undefined {
	const hold = useMachines(workspace);
	const rows = hold.kind === "ready" ? hold.rows : undefined;
	const device = useThings(workspace, { kind: ThisDevice });
	const here = device.kind === "ready" ? device.rows[0] : undefined;
	const host = hostName.use();
	return useMemo(() => {
		const seen = rows?.map(({ machine, name, status, access }) => {
			const own = machine === here?.thing;
			return {
				id: machine,
				name: own && name === SEEDED ? (host ?? name) : name,
				off: status !== "ready",
				usable: access === "use",
				here: own,
			};
		});
		return seen?.toSorted((a, b) => Number(b.here) - Number(a.here));
	}, [rows, here, host]);
}

function initials(name: string) {
	const [first = name, second] = name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	if (second === undefined) return Array.from(first).slice(0, 2).join("");
	return [Array.from(first)[0], Array.from(second)[0]].join("");
}

/** Number collisions across the whole sidebar, not just the machines of one project. */
function badges(seen: readonly MachineSeen[]) {
	const byId = new Map<string, BadgedMachine>();
	const groups = Map.groupBy(seen, ({ name }) => initials(name));
	for (const [short, group] of groups) {
		group.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
		const prefix = Array.from(short).length === 1 ? `${short}·` : short;
		group.forEach((machine, index) => {
			const badge = group.length === 1 ? short : `${prefix}${index + 1}`;
			byId.set(machine.id, { ...machine, badge });
		});
	}
	return byId;
}

export function MachinesFeed({ root }: { readonly root: WorkspaceId }) {
	const list = useMachineList(root);
	useEffect(() => {
		if (list !== undefined) machines.set(badges(list));
	}, [list]);
	return null;
}

/** Follows where a session works. */
export function LocationFeed({ session }: { readonly session: SessionId }) {
	const where = useConversationLocation(session, undefined);
	const chosen = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	useEffect(() => {
		if (chosen !== undefined) put(locations, session, chosen);
	}, [session, chosen]);
	return null;
}

/** The branch of a checkout that is not on its repository's main one. */
export const ownBranch = ({ branch, base }: Checkout): string | undefined =>
	branch === "" || base === undefined || base === branch || base.endsWith(`/${branch}`) ? undefined : branch;

const NOTHING = [] as const;

/** Reads a checkout's state through `session`, one that works there: now, and as `turn` changes. */
export function CheckoutFeed({
	session,
	at,
	turn,
}: {
	readonly session: SessionId;
	readonly at: Location;
	readonly turn: string;
}) {
	const hold = useHeld(Vcs, { session }, NOTHING);
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const { overlap } = useAction();
	const read = useEffectEvent((signal: AbortSignal) =>
		overlap(async (context): Promise<Checkout | undefined> => {
			const ctx = withAbortSignal(signal, context);
			const found = await review?.stack({ at }, ctx);
			if (review === undefined || found?.kind !== "repository") return undefined;
			const { branch, root, base, revisions } = found.stack;
			const working = revisions.find(({ kind }) => kind === "working")?.revision;
			const files =
				working === undefined ? [] : (await review.files({ at, range: { from: working, to: working } }, ctx)).files;
			return {
				machine: at.machine,
				root,
				branch,
				base: base?.name,
				ahead: base === null ? 0 : revisions.filter(({ kind }) => kind === "commit").length,
				files: files.map(({ path }) => path),
			};
		}),
	);
	const ready = review !== undefined;
	const key = keyOf(at);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a run that starts or ends is when the files may differ.
	useEffect(() => {
		if (!ready) return;
		const aborted = new AbortController();
		void read(aborted.signal).then((result) => {
			if (!aborted.signal.aborted && result.kind === "done") put(checkouts, key, result.value);
		});
		return () => aborted.abort();
	}, [ready, key, turn]);
	return null;
}

type AtWork = { readonly id: string; readonly facts: { readonly attention: unknown } };

/** Follows the folders `sessions` work in, each through one of them; with `place`, theirs, tells where it has copies. */
export function FoldersFeed({
	sessions,
	place,
}: {
	readonly sessions: readonly AtWork[];
	readonly place?: WorkspaceId;
}) {
	const where = locations.use();
	const folders = [
		...Map.groupBy(
			sessions.flatMap(({ id, facts }) => {
				const at = where.get(id);
				return at === undefined ? [] : [{ id, at, working: facts.attention === "working" }];
			}),
			({ at }) => keyOf(at),
		),
	];
	const key = folders.map(([folder]) => folder).join("\n\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when the folders differ.
	useEffect(() => {
		if (place !== undefined)
			put(
				checkoutsAt,
				place,
				folders.map(([, [first]]) => first!.at),
			);
	}, [place, key]);
	return folders.map(([folder, there]) => (
		<CheckoutFeed
			at={there[0]!.at}
			key={folder}
			session={there[0]!.id as SessionId}
			// Changes as a run there starts or ends, which is when its files may differ.
			turn={there
				.map(({ id, working }) => `${id}:${working}`)
				.sort()
				.join()}
		/>
	));
}

const folderOf = (root: string) => root.split(/[\\/]/).at(-1)!.toLowerCase();

/** The files changed in more than one copy of the same repository, told by its folder's name: they will meet later. */
export function sharedFiles(copies: readonly Checkout[]): readonly string[] {
	const shared = new Set<string>();
	copies.forEach((copy, at) => {
		for (const other of copies.slice(at + 1))
			if (
				folderOf(copy.root) === folderOf(other.root) &&
				(copy.machine !== other.machine || copy.root !== other.root)
			)
				for (const file of copy.files) if (other.files.includes(file)) shared.add(file);
	});
	return [...shared];
}
