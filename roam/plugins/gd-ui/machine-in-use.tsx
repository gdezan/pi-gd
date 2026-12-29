// The machine a new session takes without being asked: the one in use. The start screen's message box decides it, and
// holds a message sent before that. It takes the first machine that is online and has a folder of the project, of the
// open session's and the project's most recently active session's; a read that fails or is refused gives none.
import {
	awaitWithContext,
	type Context,
	Pi,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, type LocationChoiceOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	useComponent,
	useLocate,
	useMessages,
	useRegistry,
	useSelection,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useConversationLocation, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { Composer, type ComposerProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ComponentType,
	createContext,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { cell, put } from "./cell.ts";
import { InTray } from "./composer-row.tsx";
import { RecentSessions } from "./contract.ts";
import {
	type BeforeSend,
	type StartWorkspaceHook,
	type StartWorkspacePhase,
	ThinkingMode,
	type ThinkingModeProps,
} from "./contract.web.ts";
import { chosenByPage, starts } from "./folders/clone-notice.tsx";
import { useFolderReads } from "./folders/use-folders.tsx";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import { useLead, useListed } from "./project-lead.tsx";
import { RecentHolds } from "./recent-holds.tsx";
import { ownLocationCommand } from "./run-on.tsx";
import { START } from "./session-acts.ts";
import { choiceKey, keyOf, useMachineList } from "./session-feeds.tsx";
import { useSessionPlace } from "./session-name.tsx";
import { ManagedAt, startRuns, useStartHooks } from "./start-hooks.tsx";

/** The session on screen; on a start screen, the one it was asked for from. */
const openSession = cell<SessionId | undefined>(undefined);

const INFO = ["info"] as const;
const LISTED = ["folders", "removed"] as const;

export function OpenSessionHold() {
	const on = useShows("machine");
	const route = useRoute();
	const starting = route.kind !== "unknown" && route.piece[0] === START;
	const at = route.kind === "target" || route.kind === "at" ? route.target.workspace : undefined;
	const held = useWorkspace(at, INFO);
	const kind = held.kind === "ready" ? held.held.data.info.kind : undefined;
	useEffect(() => {
		if (starting || (at !== undefined && kind === undefined)) return;
		openSession.set(at !== undefined && kind === SessionWorkspace.name ? sessionOf(at) : undefined);
	}, [starting, at, kind]);
	const session = openSession.use();
	return (
		<>
			<RecentHolds at={starting ? undefined : at} kind={kind} />
			{on && session !== undefined ? <KeptRead key={session} session={session} /> : null}
		</>
	);
}

/** Read while it is open and on the start screen after it, so that the screen knows at once where it works. */
function KeptRead({ session }: { readonly session: SessionId }) {
	useConversationLocation(session, undefined);
	useSessionPlace(session);
	return null;
}

/** Pi Roam's own `Composer`, once the page has it. */
export const ownComposer = cell<ComponentType<ComposerProps> | undefined>(undefined);

export const thinkingMode = cell<ComponentType<ThinkingModeProps> | undefined>(undefined);
/** Where a composer writes, for its own model picker alone. */
export const ComposerWhere = createContext<ComposerProps["where"] | undefined>(undefined);

/** Keeps Pi Roam's `Composer` for the one that stands in its place, which draws it. */
export function KeepComposer() {
	const now = useComponent(Composer);
	const mode = useRegistry(ThinkingMode);
	useLayoutEffect(() => {
		if (now !== undefined && now !== HeldComposer) ownComposer.set(now);
		thinkingMode.set(mode);
	}, [now, mode]);
	return null;
}

/** Stands in for Pi Roam's `Composer`: the start screen's holds a message sent until the machine in use is decided. */
export function HeldComposer(props: ComposerProps) {
	const Own = ownComposer.use();
	const box = useShows("box");
	const { t } = useMessages(messages);
	const machine = useShows("machine");
	const command = ownLocationCommand.use();
	const { where } = props;
	// Pi Roam's start screen keeps its draft under `start/<place>`.
	const start = props.draft.startsWith("start/");
	// The composer's own model picker is in its footer. A picker elsewhere in it, as a role's in a menu, chooses for
	// something else.
	const footer = useMemo(
		() =>
			props.footer === undefined ? undefined : (
				<ComposerWhere value={where}>
					{box && start ? <InTray pickers={props.footer} /> : props.footer}
				</ComposerWhere>
			),
		[box, start, props.footer, where],
	);
	if (Own === undefined) return null;
	const hold = machine && command !== undefined && start;
	const placeholder = props.placeholder ?? (box && props.stop ? t("steer") : undefined);
	const composer = { ...props, footer, placeholder };
	return hold ? <StartBox {...composer} Own={Own} /> : <Own {...composer} />;
}

function StartBox({ Own, ...props }: ComposerProps & { readonly Own: ComponentType<ComposerProps> }) {
	const { t } = useMessages(messages);
	const { workspace } = props.where;
	const hooks = useStartHooks();
	const befores = useRef(new Map<string, BeforeSend>());
	/** A send the hooks are still preparing. */
	const preparing = useRef(false);
	// The place whose machine is decided: the screen may be moved to another one.
	const [decided, setDecided] = useState<WorkspaceId>();
	const now = useRef({ props, decided, left: false });
	const waiting = useRef(new Set<() => void>());
	useLayoutEffect(() => {
		now.current = { props, decided, left: false };
		for (const wake of waiting.current) wake();
	});
	useLayoutEffect(
		() => () => {
			now.current.left = true;
			for (const wake of waiting.current) wake();
			put(startRuns, workspace, undefined);
		},
		[workspace],
	);
	const stays = () => !now.current.left && now.current.props.where.workspace === workspace;
	/** Waits for a render that `met` what it asks, or for the screen to go. */
	const until = async (met: () => boolean, context: Context) => {
		while (stays() && !met()) {
			const { promise, resolve } = Promise.withResolvers<void>();
			waiting.current.add(resolve);
			try {
				await awaitWithContext(promise, context);
			} finally {
				waiting.current.delete(resolve);
			}
		}
		// Refused, the message goes back into the box.
		if (!stays()) throw new Error(t("startChanged"));
	};
	/** Lets each hook prepare where the session works, and waits for the screen to show the folder it moved to. */
	const prepare = async (context: Context, onPhase: (phase: StartWorkspacePhase) => void, signal: AbortSignal) => {
		// A copy: a render while a hook is awaited puts its entry back, which a live walk would visit again.
		for (const before of [...befores.current.values()]) {
			const start = starts.now().get(workspace);
			if (start === undefined) return;
			const moved = await before({
				location: start.value,
				context: withAbortSignal(signal, context),
				onLocationChange: start.onChange,
				onPhase,
			});
			signal.throwIfAborted();
			if (moved === undefined) continue;
			const shown = () => choiceKey(starts.now().get(workspace)?.value ?? null) === choiceKey(moved.location);
			await until(shown, context);
		}
	};
	const send: ComposerProps["send"] = async (parts, how, context, handOver) => {
		await until(() => now.current.decided === workspace, context);
		if (befores.current.size === 0) return now.current.props.send(parts, how, context, handOver);
		if (preparing.current) throw new Error(t("startBusy"));
		preparing.current = true;
		const abort = new AbortController();
		const cancel = () => abort.abort();
		const show = (phase: StartWorkspacePhase) =>
			put(startRuns, workspace, phase.kind === "idle" ? undefined : { phase, cancel });
		const failed = () => startRuns.now().get(workspace)?.phase.kind === "error";
		show({ kind: "idle" });
		try {
			await prepare(context, show, abort.signal).catch((error: unknown) => {
				if (abort.signal.aborted) throw new Error(t("startCancelled"));
				// The start line says why, with what to do about it.
				throw failed() ? new Error(t("startNotSent")) : error;
			});
			return await now.current.props.send(parts, how, context, handOver);
		} finally {
			preparing.current = false;
			if (!failed()) show({ kind: "idle" });
		}
	};
	return (
		<>
			<Own {...props} send={send} />
			{hooks.map((hook) => (
				<HookSend hook={hook} into={befores.current} key={hook.id} place={workspace} />
			))}
			{decided === workspace ? null : (
				<>
					<span data-gd-deciding="" hidden />
					<Decide key={workspace} onDone={() => setDecided(workspace)} place={workspace} />
				</>
			)}
		</>
	);
}

/** One component for each hook, which keeps what it does before a send. */
function HookSend({
	hook,
	place,
	into,
}: {
	readonly hook: StartWorkspaceHook;
	readonly place: WorkspaceId;
	readonly into: Map<string, BeforeSend>;
}) {
	const before = hook.useBeforeSend(place);
	useLayoutEffect(() => {
		if (before === undefined) return;
		into.set(hook.id, before);
		return () => {
			into.delete(hook.id);
		};
	});
	return null;
}

/** Puts the machine in use on the start screen of `place`, unless the person chose for themselves, then is done. */
function Decide({ place, onDone }: { readonly place: WorkspaceId; readonly onDone: () => void }) {
	const nearest = useNearestDefaults(place);
	const start = starts.use().get(place);
	const [found, setFound] = useState<{ readonly choice: LocationChoice | undefined }>();
	// None while loading, or with no defaults to read: Pi Roam then has no location on the screen to change.
	const preset = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	const chose = preset !== undefined && start !== undefined && choiceKey(start.value) !== choiceKey(preset);
	const other =
		preset === undefined || found?.choice === undefined || choiceKey(found.choice) === choiceKey(preset)
			? undefined
			: found.choice;
	const done =
		chose ||
		(preset === undefined
			? nearest.kind !== "loading"
			: found !== undefined && (other === undefined || start !== undefined));
	// biome-ignore lint/correctness/useExhaustiveDependencies: run once, with what is known when it is done.
	useLayoutEffect(() => {
		if (!done) return;
		if (!chose && other !== undefined && start !== undefined) {
			chosenByPage.add(other);
			start.onChange(other);
		}
		onDone();
	}, [done]);
	return preset === undefined ? null : (
		<MachineInUse onFound={(choice) => setFound({ choice })} place={place} preset={preset} />
	);
}

type Asked = {
	readonly place: WorkspaceId;
	/** Where a session at `place` starts by itself. */
	readonly preset: LocationChoiceOrNull;
	/** Where it starts instead, `undefined` to leave it there. */
	readonly onFound: (choice: LocationChoice | undefined) => void;
};

type Known = Asked & {
	/** The machines that are online and the person may use. */
	readonly online: ReadonlySet<string>;
	/** The machine Pi runs on. */
	readonly here: string | undefined;
	/** `place` is a project; outside one, every machine can make a scratch folder. */
	readonly project: boolean;
};

function MachineInUse(asked: Asked) {
	const read = useMachines(asked.place);
	const device = useThings(asked.place, { kind: ThisDevice });
	const machines = useMachineList(asked.place);
	const held = useWorkspace(asked.place, INFO);
	const open = openSession.use();
	if (read.kind === "loading" || device.kind === "loading" || held.kind === "loading") return null;
	if (machines === undefined || held.kind !== "ready") return <Answer onFound={asked.onFound} />;
	const known: Known = {
		...asked,
		online: new Set(machines.filter(({ usable, off }) => usable && !off).map(({ id }) => id)),
		here: machines.find(({ here }) => here)?.id,
		project: held.held.data.info.kind !== Pi.name,
	};
	const lately = <Lately {...known} />;
	return open === undefined ? lately : <Candidate {...known} key={open} next={lately} session={open} very />;
}

const NONE: readonly SelectionRow[] = [];

function Lately(known: Known) {
	const recent = useSelection(RecentSessions, { workspace: known.place });
	const lead = useLead(known.place);
	const listed = useListed(recent.kind === "ready" ? recent.rows : NONE);
	if (recent.kind === "loading" || lead === null) return null;
	const last = listed.find(({ parent }) => parent === known.place);
	const none = <Answer onFound={known.onFound} />;
	return last === undefined ? none : <Candidate {...known} next={none} session={sessionOf(last.row as WorkspaceId)} />;
}

type Candidacy = Known & {
	readonly session: SessionId;
	/** Who is asked where this one gives no machine. */
	readonly next: ReactNode;
	/** The folder `session` works in is the one to take, if it is one of the project's. */
	readonly very?: boolean;
};

function Candidate(candidacy: Candidacy) {
	const { session, next, preset, online, here, project, onFound } = candidacy;
	const where = useConversationLocation(session, undefined);
	if (where.kind === "loading") return null;
	const at = where.kind === "ready" ? where.chosen : null;
	if (at === null || !online.has(at.machine)) return next;
	// A new session doesn't start in another's worktree, but in the checkout it was made from.
	if (project)
		return (
			<ManagedAt at={at}>
				{(managed) =>
					managed === null ? null : managed ? (
						<InProject {...candidacy} at={{ machine: at.machine, folder: managed.repoRoot }} very={false} />
					) : (
						<InProject {...candidacy} at={at} />
					)
				}
			</ManagedAt>
		);
	// A folder chosen as the default stays: only a scratch folder can be on another machine.
	const moves = preset?.kind !== "folder" && at.machine !== (preset?.machine ?? here);
	return <Answer choice={moves ? { kind: "scratch", machine: at.machine } : undefined} onFound={onFound} />;
}

const folderChoice = ({ machine, folder }: Location): LocationChoice => ({
	kind: "folder",
	location: { machine, folder },
});

function InProject({ at, session, very, next, place, onFound }: Candidacy & { readonly at: Location }) {
	const reads = useFolderReads(place, LISTED);
	const belongs = useLocate({ kind: "workspace", workspace: session });
	// Read before the wait: Pi Roam warns of a member never used when the screen is left while this still loads.
	const saved: readonly Location[] = [
		...(reads.own === undefined ? [] : [reads.own]),
		...(reads.held?.data.folders ?? []),
	];
	const removed = new Set(reads.held?.data.removed.map(keyOf));
	if (reads.loading || belongs.kind === "loading") return null;
	// A folder the project's session works in is one of the project's, unless it was taken off the list.
	const its =
		belongs.kind === "ready" && belongs.path.at(-2)?.workspace === place && !removed.has(keyOf(at)) ? at : undefined;
	const first = saved.find(({ machine }) => machine === at.machine);
	const folder = very ? (saved.find((each) => keyOf(each) === keyOf(at)) ?? its ?? first) : (first ?? its);
	if (folder !== undefined) return <Answer choice={folderChoice(folder)} onFound={onFound} />;
	return <AmongSessions machine={at.machine} next={next} onFound={onFound} place={place} removed={removed} />;
}

/** A folder of the project on `machine` that is only some session's: the first one known. */
function AmongSessions({
	place,
	machine,
	removed,
	next,
	onFound,
}: Pick<Candidacy, "place" | "next" | "onFound"> & {
	readonly machine: string;
	readonly removed: ReadonlySet<string>;
}) {
	const recent = useSelection(RecentSessions, { workspace: place });
	const [seen, setSeen] = useState<ReadonlyMap<SessionId, Location | null>>(new Map());
	const lead = useLead(place);
	const listed = useListed(recent.kind === "ready" ? recent.rows : NONE);
	if (recent.kind === "loading" || lead === null) return null;
	const sessions = listed.filter(({ parent }) => parent === place).map(({ row }) => sessionOf(row as WorkspaceId));
	const found = sessions
		.map((session) => seen.get(session))
		.find((at) => at && at.machine === machine && !removed.has(keyOf(at)));
	if (found)
		return (
			<ManagedAt at={found}>
				{(managed) =>
					managed === null ? null : (
						<Answer
							choice={folderChoice(managed ? { machine: found.machine, folder: managed.repoRoot } : found)}
							onFound={onFound}
						/>
					)
				}
			</ManagedAt>
		);
	if (sessions.every((session) => seen.has(session))) return next;
	return sessions.map((session) => (
		<Tell key={session} onTell={(at) => setSeen((before) => new Map(before).set(session, at))} session={session} />
	));
}

function Tell({ session, onTell }: { readonly session: SessionId; readonly onTell: (at: Location | null) => void }) {
	const where = useConversationLocation(session, undefined);
	const known = where.kind !== "loading";
	const at = where.kind === "ready" ? where.chosen : null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: told when the answer changes.
	useLayoutEffect(() => {
		if (known) onTell(at);
	}, [known, at]);
	return null;
}

function Answer({
	choice,
	onFound,
}: {
	readonly choice?: LocationChoice | undefined;
	readonly onFound: Asked["onFound"];
}) {
	// biome-ignore lint/correctness/useExhaustiveDependencies: said once.
	useLayoutEffect(() => onFound(choice), []);
	return null;
}
