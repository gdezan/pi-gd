// Where a project's Chiefs and their threads stand in gd-ui's sidebar, each thread under its Chief, and the way back
// from a thread to its Chief.
import type { Messages, SessionId, Translator, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import type {
	SessionTreeHooks as GdUiTreeHooks,
	PlaceSessionTree,
	SessionTreeHook,
	TreeChild,
	TreeParent,
} from "../gd-ui/contract.web.ts";
import type { PausedSession } from "../provider-usage/contract.web.ts";
import styles from "./chief.module.css";
import type { ChiefBoardData, ChiefTask } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { groupOf, groupsOf, isOn, useReadyBoard } from "./page-state.ts";
import {
	HeaderButton,
	pausedOf,
	Sign,
	type SignName,
	STATE_WORDS,
	signOf,
	useOpenThread,
	usePausedSessions,
	useTaskLine,
} from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";

/** gd-ui's, by its name: Chief works without gd-ui, whose code it must not load. */
export const SessionTreeHooks: typeof GdUiTreeHooks = plugin("gdezan.gd-ui").registry("session-tree-hooks", {
	version: 1,
});

type Words = typeof messages extends Messages<infer Name, infer All> ? Translator<Name, All> : never;
/** The tree in plain values, to compare with the one before. */
type Told = {
	readonly parents: readonly (readonly [SessionId, Omit<TreeParent, "icon">])[];
	readonly children: readonly (readonly [
		SessionId,
		Omit<TreeChild, "icon"> & { readonly sign: SignName; readonly label: string },
	])[];
};

function toldOf(
	board: ChiefBoardData,
	t: Words,
	line: (task: ChiefTask) => string,
	bySession: Readonly<Record<string, PausedSession>>,
): Told {
	const parents = (Object.keys(board.chiefs) as SessionId[]).flatMap((chief): Told["parents"] => {
		const { needs, ready, working, queued } = groupsOf(board, chief);
		const threads = needs.length + ready.length + working.length;
		if (!isOn(board, chief) && threads + queued.length === 0) return [];
		const folded = [
			needs.length > 0 ? t("countNeedsYou", needs.length) : "",
			ready.length > 0 ? t("countReady", ready.length) : "",
			working.length > 0 ? t("countWorking", working.length) : "",
		].filter(Boolean);
		return [
			[
				chief,
				{
					subtitle: threads > 0 ? t("openThreads", threads) : t("chief"),
					warm: needs.length > 0,
					noSnooze: true,
					...(threads > 0 ? { foldedFact: folded.join(" · "), blockArchive: t("threadsStillOpen", threads) } : {}),
				},
			],
		];
	});
	const drawn = new Set(parents.map(([chief]) => chief));
	const children = Object.values(board.tasks).flatMap((task): Told["children"] => {
		const state = groupOf(task);
		if (task.childSession === null || state === "queued" || !drawn.has(task.ownerChief)) return [];
		const paused = pausedOf(task, bySession);
		return [
			[
				task.childSession,
				{
					parent: task.ownerChief,
					state,
					detail: line(task),
					warm: paused?.longWait === true || state === "needs",
					noSnooze: true,
					sign: signOf(task, paused),
					label: t(paused === undefined ? STATE_WORDS[task.workState] : "executionWaiting"),
				},
			],
		];
	});
	return { parents, children };
}

const drawnOf = ({ parents, children }: Told): PlaceSessionTree => ({
	parents: new Map(
		parents.map(([chief, parent]) => [
			chief,
			{
				...parent,
				icon: (
					<span className={styles.treeSign} data-chief-tree="">
						<ChiefIcon />
					</span>
				),
			},
		]),
	),
	children: new Map(
		children.map(([session, { sign, label, ...child }]) => [
			session,
			{
				...child,
				icon: (
					<span aria-label={label} className={styles.treeSign} role="img">
						<Sign name={sign} warm={child.warm === true} />
					</span>
				),
			},
		]),
	),
});

function usePlaceTree(place: WorkspaceId): PlaceSessionTree | undefined {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const bySession = usePausedSessions();
	const found = useReadyBoard(place);
	const board = found?.project === place ? found.board : undefined;
	// The board also changes for what the sidebar doesn't show, which must not draw its rows again.
	const told = useMemo(
		() => (board === undefined ? undefined : JSON.stringify(toldOf(board, t, line, bySession))),
		[board, t, line, bySession],
	);
	return useMemo(() => (told === undefined ? undefined : drawnOf(JSON.parse(told))), [told]);
}

export const chiefTreeHook: SessionTreeHook = { id: chiefPlugin.id("threads"), usePlaceTree };

/** In the header of a Chief's thread: the way back to that Chief. */
export function ChildBreadcrumb({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const board = useReadyBoard(session);
	const open = useOpenThread();
	const task = Object.values(board?.board.tasks ?? {}).find(({ childSession }) => childSession === session);
	if (task === undefined) return null;
	const chief = task.ownerChiefName ?? t("unnamedChief");
	return (
		<HeaderButton
			data-chief-back=""
			label={`${t("childOf", chief)} · ${t("backTo", chief)}`}
			onClick={() => open(task.ownerChief)}
			sign={<ChiefIcon />}
			words={t("backTo", chief)}
		/>
	);
}
