// A project's Chief outside its page: what gd-ui says of it at the project's name, and the way from its conversation's
// own address, which other lists know, to that page.
import {
	type IdOf,
	idOf,
	type Messages,
	type SessionId,
	type Translator,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Held,
	inEffectOf,
	plugin,
	useLinks,
	useLocate,
	useMessages,
	usePageSlot,
	useThing,
	useThings,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import type {
	LeadHeads as GdUiLeadHeads,
	ProjectLeadHooks as GdUiLeadHooks,
	ProjectLead,
} from "../gd-ui/contract.web.ts";
import { isHeldUp } from "./condition.ts";
import { ChiefKind, type Lead } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./note.module.css";
import { Outline } from "./outline.tsx";
import { usePi, useProjectName } from "./page-state.ts";
import { useConditionWords, usePausedSessions } from "./parts.tsx";

type Words = typeof messages extends Messages<infer Name, infer All> ? Translator<Name, All> : never;

/** gd-ui's, by its name: Chief works without gd-ui, whose code it must not load. */
export const ProjectLeadHooks: typeof GdUiLeadHooks = plugin("gdezan.gd-ui").registry("project-lead", { version: 1 });
export const LeadHeads: typeof GdUiLeadHeads = plugin("gdezan.gd-ui").registry("lead-head", { version: 1 });

const LEAD = ["lead"] as const;
type ChiefAt = {
	readonly thing: IdOf<typeof ChiefKind>;
	readonly held: Held<typeof ChiefKind.contract, typeof LEAD>;
};

/**
 * The Chief of `project`: Pi's own where it was never used there. `null` until it is read, `undefined` where it can't
 * be. The last one stays while the project's first board, which takes the place of Pi's, is read.
 */
export function useChiefAt(project: WorkspaceId): ChiefAt | null | undefined {
	const listed = useThings(project, { kind: ChiefKind });
	const row = listed.kind === "ready" ? inEffectOf(listed.rows, ChiefKind.name) : undefined;
	const thing = row === undefined ? undefined : idOf(ChiefKind, row);
	const hold = useThing(ChiefKind, project, thing, LEAD);
	const last = useRef<ChiefAt | null>(null);
	if (listed.kind === "loading" || (thing !== undefined && hold.kind === "loading")) return last.current;
	if (thing === undefined || hold.kind !== "ready") return undefined;
	last.current = { thing, held: hold.held };
	return last.current;
}

/** The project the page shows, or one of whose sessions or things it shows; none at Global. */
export function useProjectShown(): WorkspaceId | undefined {
	const route = useRoute();
	const at = route.kind === "target" ? route.target.workspace : undefined;
	const located = useLocate(at === undefined ? undefined : { kind: "workspace", workspace: at });
	if (located.kind !== "ready") return undefined;
	return located.path.findLast(({ kind }) => kind === Project.name)?.workspace;
}

/** How a project's Chief stands: for a screen reader at the project's name, and in the quick note. */
export function leadNote(
	{ live, used, waiting, working, session }: Lead,
	bySession: ReturnType<typeof usePausedSessions>,
	t: Words,
): { readonly text: string; readonly tone: "calls" | "quiet" } {
	const wait = session === null ? undefined : bySession[session];
	if (live === "failed" && wait && !wait.blocked)
		return { text: t("executionWaiting"), tone: wait.longWait ? "calls" : "quiet" };
	if (live === "failed") return { text: t("chiefFailed"), tone: "calls" };
	if (waiting > 0) return { text: t("forYouCount", waiting), tone: "calls" };
	if (!used) return { text: t("notUsed"), tone: "quiet" };
	if (working > 0) return { text: t("atWorkCount", working), tone: "quiet" };
	return { text: t(live === "busy" ? "atWork" : "quiet"), tone: "quiet" };
}

/** Whether the page shows Chief's page of `project`. */
function useAtChief(project: WorkspaceId, thing: string | undefined): boolean {
	const route = useRoute();
	return (
		route.kind === "target" &&
		route.target.kind === "thing" &&
		route.target.workspace === project &&
		route.target.thing === thing
	);
}

/** The project whose Chief the quick note is open for. */
const NoteFor = plugin("gdezan.chief").pageSlot<WorkspaceId | "">("note", { initial: "" });
export const useNoteFor = () => usePageSlot(NoteFor);

const THREAD_WORDS = {
	queued: "stateLaunching",
	launching: "stateLaunching",
	working: "atWork",
	needs_you: "needsYou",
	ready: "readyForReview",
	shipping: "merges",
	failed: "executionFailed",
	resolved: "shipped",
	cancelled: "executionStopped",
} as const satisfies Record<Lead["threads"][number]["workState"], string>;

/** An answer is still news while other work runs, even for someone who hasn't opened Chief yet. */
function useUnreadAt(project: WorkspaceId, session: SessionId | null | undefined) {
	const place = useWorkspace(session ? project : undefined, []);
	const children = useWatch(place.kind === "ready" ? place.held.plain.children : undefined);
	const row = children?.rows.find((child) => child.workspace === session)?.presence;
	if (!session || row?.kind !== "present") return undefined;
	const answer = row.summary?.answeredAt;
	const read = row.marks[ReadAt.name];
	return typeof answer === "number" && answer > (typeof read === "number" ? read : 0) ? answer : undefined;
}

export function useProjectLead(project: WorkspaceId): ProjectLead | null | undefined {
	const { t } = useMessages(messages);
	const pi = usePi();
	const chief = useChiefAt(project);
	const name = useProjectName(project);
	const bySession = usePausedSessions();
	const reason = useConditionWords();
	const [, setNote] = useNoteFor();
	// A phone raises its keyboard only for a field that takes the focus within the press.
	const openNote = useCallback(() => flushSync(() => setNote(project)), [setNote, project]);
	const thing = chief?.thing;
	const selected = useAtChief(project, thing);
	const unreadAt = useUnreadAt(project, chief?.held.data.lead.session);
	// The board also changes for what stands nowhere here, which must not draw the sidebar again.
	const told = chief && JSON.stringify(chief.held.data.lead);
	const lead = useMemo((): ProjectLead | undefined => {
		if (!told || thing === undefined) return undefined;
		const now: Lead = JSON.parse(told);
		const note = leadNote(now, bySession, t);
		const waits = now.live === "failed" && now.waiting > 0 ? `, ${t("forYouCount", now.waiting)}` : "";
		return {
			target: { kind: "thing", workspace: project, thing },
			icon: <ChiefIcon />,
			name: t("chief"),
			label: t("chiefIn", name ?? "", note.text + waits + (unreadAt ? `, ${t("unreadUpdate")}` : "")),
			unread: unreadAt && now.session ? { session: now.session, at: unreadAt } : undefined,
			selected,
			waiting: now.waiting,
			asks: now.live === "asks",
			working: now.live === "busy" || now.working > 0,
			hidden: new Set<SessionId>(now.session === null ? now.past : [now.session, ...now.past]),
			threads: new Map(
				now.threads.map(({ session, workState, line, condition, waits }) => [
					session,
					<span className={waits ? styles.waits : undefined} key={session}>
						{!waits && condition !== undefined && isHeldUp(condition)
							? reason(condition)
							: (line ?? t(THREAD_WORDS[workState]))}
					</span>,
				]),
			),
			openNote,
			noteTitle: t("tellChiefShort"),
			Outline: now.used ? Outline : undefined,
		};
	}, [bySession, told, unreadAt, thing, selected, name, project, openNote, reason, t]);
	if (pi === undefined || chief === null) return null;
	return project === pi ? undefined : lead;
}

/** The address of the conversation's session leads to its Chief's page, wherever it was found. One of a message in it stays. */
export function ConversationRedirect() {
	const route = useRoute();
	const project = useProjectShown();
	if (route.kind !== "target" || route.target.kind !== "workspace" || route.face.kind === "settings") return null;
	if (route.face.kind === "app" && route.piece.length > 0) return null;
	const { workspace } = route.target;
	return project === undefined || project === workspace ? null : <Redirect project={project} session={workspace} />;
}

function Redirect({ project, session }: { readonly project: WorkspaceId; readonly session: WorkspaceId }) {
	const links = useLinks();
	const chief = useChiefAt(project);
	const thing = chief?.held.data.lead.session === session ? chief.thing : undefined;
	useEffect(() => {
		if (thing !== undefined) links.replace({ kind: "thing", workspace: project, thing });
	}, [thing, project, links]);
	return null;
}
