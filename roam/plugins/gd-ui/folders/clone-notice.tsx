// A clone over the message box of the session that asked for it, or under the start screen's.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { createPortal, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type LocationCommandProps,
	useConversationLocation,
	useSessionAgent,
} from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cell, put } from "../cell.ts";
import { messages } from "../messages.ts";
import { keyOf, type MachineSeen, useMachineList } from "../session-feeds.tsx";
import { useSessionPlace } from "../session-name.tsx";
import { CloneBody, type CloneBodyProps, phaseOf, running, Said, saidOf } from "./clone-body.tsx";
import type { Clone } from "./contract.ts";
import styles from "./folders.module.css";
import own from "./notice.module.css";
import { type ProjectFolders, useFolders, useLook } from "./use-folders.tsx";

type Start = Extract<LocationCommandProps, { kind: "start" }>;
/** What each place's start screen has chosen for the session to come, and how to choose something else. */
export const starts = cell<ReadonlyMap<string, Pick<Start, "value" | "onChange">>>(new Map());

/** A clone the start screen asked for: by its id until it is seen, then by where it goes, which a retry keeps. */
type Watched = { readonly id: string; readonly at?: string; readonly chosen?: boolean };

const STORED = "gdezan.gd-ui.start-clones";
const watched = cell<ReadonlyMap<string, readonly Watched[]>>(stored());

function stored(): ReadonlyMap<string, readonly Watched[]> {
	try {
		const kept: unknown = JSON.parse(sessionStorage.getItem(STORED) ?? "[]");
		return new Map(Array.isArray(kept) ? (kept as [string, readonly Watched[]][]) : []);
	} catch {
		return new Map();
	}
}

function watch(place: string, entries: readonly Watched[]): void {
	put(watched, place, entries.length === 0 ? undefined : entries);
	try {
		sessionStorage.setItem(STORED, JSON.stringify([...watched.now()]));
	} catch {
		// Storage refused: a reload forgets which clone this screen waits for.
	}
}

/** The start screen of `place` asked for clone `id`: its folder is chosen there once it is done. */
export const watchStart = (place: string, id: string) => watch(place, [...(watched.now().get(place) ?? []), { id }]);

/** The person chose for themselves: nothing is chosen by itself any more. */
export const forgetStart = (place: string) => watch(place, []);

const chosenByClones = new WeakSet<LocationChoice>();
/** Whether a start screen's choice was made here, not by the person. */
export const byClone = (choice: LocationChoice | null) => choice !== null && chosenByClones.has(choice);

const matches = (clone: Clone) => (each: Watched) => each.id === clone.id || each.at === keyOf(clone);

/** What is on screen that shows its own clones, so that no card does. */
const shown = cell<ReadonlySet<string>>(new Set());

function useShownAs(key: string): void {
	useEffect(() => {
		shown.set(new Set([...shown.now(), key]));
		return () => shown.set(new Set([...shown.now()].filter((each) => each !== key)));
	}, [key]);
}

/** Whether a notice on screen shows how `clone` of `place` ends. */
export const noticed = (place: string, clone: Clone) =>
	(clone.asked !== null && shown.now().has(clone.asked)) ||
	(shown.now().has(place) && (watched.now().get(place) ?? []).some(matches(clone)));

/** Notices a person closed. What needs an answer stays in the sidebar and in Folders. */
const CLOSED = "gdezan.gd-ui.closed-clones";
const closed = cell<ReadonlySet<string>>(remembered());

function remembered(): ReadonlySet<string> {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
		return new Set(Array.isArray(kept) ? (kept as string[]) : []);
	} catch {
		return new Set();
	}
}

function close(id: string): void {
	const next = [...closed.now(), id].slice(-50);
	closed.set(new Set(next));
	try {
		localStorage.setItem(CLOSED, JSON.stringify(next));
	} catch {
		// Storage refused: a reload shows it again.
	}
}

/** A part of the composer that a phone mounts too: it only finds where the notices go. */
export function CloneNotices({ where: { session, conversation, workspace } }: ComposerButtonProps) {
	const probe = useRef<HTMLSpanElement>(null);
	return (
		<>
			<span data-gd-clones="" hidden ref={probe} />
			{session === undefined ? (
				<OnStart key={workspace} place={workspace} probe={probe} />
			) : (
				<InSession conversation={conversation} key={session} probe={probe} session={session} />
			)}
		</>
	);
}

type Probe = RefObject<HTMLSpanElement | null>;

/** A place for the notices: over a session's message box, or at the end of the start screen. */
function useDock(probe: Probe, on: "session" | "start", wanted: boolean): HTMLElement | undefined {
	const [dock, setDock] = useState<HTMLElement>();
	// Pi Roam has no slot there.
	useLayoutEffect(() => {
		if (!wanted) return;
		const host = probe.current?.closest(on === "session" ? "[data-main-foot]" : "[data-coding-start-composer]");
		if (!host) return;
		const made = document.createElement("div");
		made.className = own.clones!;
		made.dataset.gdCloneDock = on;
		let composer = on === "session" ? host.querySelector("[data-composer]") : null;
		while (composer && composer.parentElement !== host) composer = composer.parentElement;
		host.insertBefore(made, composer);
		setDock(made);
		return () => {
			made.remove();
			setDock(undefined);
		};
	}, [probe, on, wanted]);
	return dock;
}

type Notice = Pick<CloneBodyProps, "clone" | "move" | "onClose">;

function Notices({
	folders,
	place,
	machines,
	notices,
	still,
	dock,
}: {
	readonly folders: ProjectFolders;
	readonly place: "session" | "start";
	readonly machines: readonly MachineSeen[];
	readonly notices: readonly Notice[];
	/** Those already there when the page came: they draw without their entrance. */
	readonly still: ReadonlySet<string>;
	readonly dock: HTMLElement | undefined;
}) {
	const { t } = useMessages(messages);
	const nameOf = (clone: Clone) => machines.find((each) => each.id === clone.machine)?.name ?? "";
	const said = notices.map(({ clone }) => saidOf(t, clone, folders.name, nameOf(clone)));
	return dock === undefined
		? null
		: createPortal(
				<>
					<Said text={said.join(". ")} />
					{notices.map(({ clone, ...more }) => (
						// biome-ignore lint/a11y/noStaticElementInteractions: keeps the composer's entry from cancelling the press.
						<div
							className={styles.over}
							data-gd-clone={clone.machine}
							data-still={still.has(clone.id) ? "" : undefined}
							key={keyOf(clone)}
							onMouseDown={(event) => event.stopPropagation()}
						>
							<CloneBody
								{...more}
								calls={folders.calls}
								clone={clone}
								machine={machines.find((each) => each.id === clone.machine)}
								place={place}
								project={folders.name}
							/>
						</div>
					))}
				</>,
				dock,
			);
}

type InComposer = {
	readonly session: SessionId;
	/** The composer's, when it isn't the session's main one. */
	readonly conversation: ComposerButtonProps["where"]["conversation"];
	readonly probe: Probe;
};

function InSession({ session, ...where }: InComposer) {
	useShownAs(session);
	const place = useSessionPlace(session);
	return place === undefined ? null : <SessionClones {...where} place={place} session={session} />;
}

const NOTHING = [] as const;

function SessionClones({ session, place, ...where }: InComposer & { readonly place: WorkspaceId }) {
	const folders = useFolders(place);
	const gone = closed.use();
	// The newest one is nearest to the box: the ids are in the order of their start.
	const mine = (folders?.clones ?? [])
		.filter((clone) => clone.asked === session && !gone.has(clone.id))
		.sort((a, b) => a.id.localeCompare(b.id));
	return folders === undefined ? null : (
		<SessionNotices {...where} clones={mine} folders={folders} session={session} />
	);
}

function SessionNotices({
	session,
	conversation,
	folders,
	clones,
	probe,
}: InComposer & { readonly folders: ProjectFolders; readonly clones: readonly Clone[] }) {
	const machines = useMachineList(folders.place) ?? NOTHING;
	const where = useConversationLocation(session, conversation);
	const at = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	const key = where.kind === "ready" ? where.key : undefined;
	const agent = useSessionAgent(session, NOTHING);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const moving = useAction(configure);
	const { overlap } = useAction(folders.calls);
	const [still] = useState(() => new Set(clones.map((clone) => clone.id)));
	const done = clones.some((clone) => phaseOf(clone) === "done");
	const looked = useLook(folders, at !== undefined && done ? [at] : NOTHING);
	const changed = at === undefined ? 0 : (looked.get(keyOf(at))?.changed ?? 0);
	const there = (clone: Clone) =>
		at !== undefined && clone.saved !== null && keyOf(at) === keyOf({ machine: clone.machine, folder: clone.saved });
	// The session got to the new folder: its notice leaves.
	const arrived = clones.filter(there);
	const calls = folders.calls;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the ids and states say which ones arrived.
	useEffect(() => {
		for (const clone of arrived) {
			if (phaseOf(clone) !== "done") close(clone.id);
			else if (calls !== undefined) void overlap((ctx) => calls.dismiss({ id: clone.id }, ctx));
		}
	}, [arrived.map((clone) => `${clone.id}:${clone.state}`).join(), calls === undefined]);
	const move = (clone: Clone) => {
		if (configure === undefined || key === undefined || clone.saved === null) return undefined;
		const location: Location = { machine: clone.machine, folder: clone.saved };
		return {
			from: machines.find((each) => each.id === at?.machine)?.name ?? "",
			changed: changed > 0,
			go: () => void moving.run((ctx) => configure.moveLocation({ conversation: key, location }, ctx)),
		};
	};
	const notices = clones
		.filter((clone) => !there(clone))
		.map((clone) => {
			const phase = phaseOf(clone);
			const dismiss = () => {
				if (phase === "done" && calls !== undefined) void overlap((ctx) => calls.dismiss({ id: clone.id }, ctx));
				else close(clone.id);
			};
			return {
				clone,
				move: phase === "done" || phase === "files" ? move(clone) : undefined,
				onClose: dismiss,
			};
		});
	const dock = useDock(probe, "session", notices.length > 0);
	return (
		<>
			<Notices dock={dock} folders={folders} machines={machines} notices={notices} place="session" still={still} />
			<ErrorLine text={moving.error} />
		</>
	);
}

/** A part that is drawn again at once, as React may do, has not left. */
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

function OnStart({ place, probe }: { readonly place: WorkspaceId; readonly probe: Probe }) {
	useShownAs(place);
	// The person leaves the screen, sends, or takes another project: this screen waits for nothing any more.
	useEffect(() => {
		clearTimeout(leaving.get(place));
		return () => {
			leaving.set(
				place,
				setTimeout(() => forgetStart(place), 0),
			);
		};
	}, [place]);
	const entries = watched.use().get(place);
	return entries === undefined ? null : <StartClones entries={entries} place={place} probe={probe} />;
}

function StartClones({
	place,
	entries,
	probe,
}: {
	readonly place: WorkspaceId;
	readonly entries: readonly Watched[];
	readonly probe: Probe;
}) {
	const folders = useFolders(place);
	return folders === undefined ? null : <StartNotices entries={entries} folders={folders} probe={probe} />;
}

function StartNotices({
	folders,
	entries,
	probe,
}: {
	readonly folders: ProjectFolders;
	readonly entries: readonly Watched[];
	readonly probe: Probe;
}) {
	const { t } = useMessages(messages);
	const { place } = folders;
	const machines = useMachineList(place) ?? NOTHING;
	const start = starts.use().get(place);
	const [chose, setChose] = useState("");
	// Seen before this screen was drawn: after a reload.
	const [still] = useState(() => new Set(entries.filter((entry) => entry.at !== undefined).map((entry) => entry.id)));
	const clones = folders.clones.filter((clone) => entries.some(matches(clone)));
	const state = clones.map((clone) => `${keyOf(clone)}:${phaseOf(clone)}`).join();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `state` says when a clone or its phase is new.
	useEffect(() => {
		let changed = false;
		const next = entries.flatMap((entry): readonly Watched[] => {
			const clone = clones.find((each) => matches(each)(entry));
			// One that was seen and is gone was dismissed; one not seen yet is still on its way here.
			if (clone === undefined) {
				if (entry.at === undefined) return [entry];
				changed = true;
				return [];
			}
			const phase = phaseOf(clone);
			const done = (phase === "done" || phase === "files") && clone.saved !== null;
			if (done && !entry.chosen && start !== undefined) {
				const location = { machine: clone.machine, folder: clone.saved! };
				const choice: LocationChoice = { kind: "folder", location };
				chosenByClones.add(choice);
				start.onChange(choice);
				setChose(t("cloned", folders.name, machines.find((each) => each.id === clone.machine)?.name ?? ""));
				changed = true;
				return [{ ...entry, at: keyOf(clone), chosen: true }];
			}
			if (entry.at !== undefined) return [entry];
			changed = true;
			return [{ ...entry, at: keyOf(clone) }];
		});
		if (changed) watch(place, next);
	}, [state, start === undefined]);
	const notices = clones
		.filter((clone) => phaseOf(clone) !== "done")
		.map((clone) => ({
			clone,
			onClose: running(clone)
				? undefined
				: () =>
						watch(
							place,
							entries.filter((entry) => !matches(clone)(entry)),
						),
		}));
	const dock = useDock(probe, "start", notices.length > 0 || chose !== "");
	return (
		<>
			<Notices dock={dock} folders={folders} machines={machines} notices={notices} place="start" still={still} />
			{dock === undefined ? null : createPortal(<Said text={chose} />, dock)}
		</>
	);
}
