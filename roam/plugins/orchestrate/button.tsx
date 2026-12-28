// The message box's button, an icon lit while the agent doesn't work alone, and the menu it opens to choose how. The
// menu is a part of its own below the box: a phone may put the button behind its More, which unmounts it once pressed.
import { SegmentedControl } from "@earendil-works/elanor-react";
import type { MessageData, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Command,
	ErrorLine,
	Popover,
	useAction,
	useCommand,
	useMessages,
	useMessageText,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionModelsHold, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Condition } from "./condition.ts";
import { type Chosen, MODES, type Mode, type Paused, type SlotModelsChange } from "./contract.ts";
import { conditionWords, HeldUpSlot, PausedSlot } from "./contract.web.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { MODE_WORDS } from "./mode-words.ts";
import { useOpenByCommand } from "./open-by-command.ts";
import styles from "./orchestrate.module.css";
import { useConditions, useDefaults, useNext, useOrchestration } from "./page-state.ts";
import { orchestratePlugin } from "./plugin.ts";
import { Presets } from "./presets-row.tsx";
import { SlotRows } from "./slot-rows.tsx";

/** Opens the menu. */
export const OpenOrchestration: Command = {
	id: orchestratePlugin.id("open"),
	title: messages.message("orchestrate"),
	icon: OrchestrateIcon,
};

type Handle = ReturnType<typeof Popover.createHandle>;

/** What ties a message box's button to its menu: the box's parts share its `where`. */
const handles = new WeakMap<MentionWhere, Handle>();

function handleOf(where: MentionWhere): Handle {
	const handle = handles.get(where) ?? Popover.createHandle();
	handles.set(where, handle);
	return handle;
}

/** The message boxes with an element around them that has `data-orchestrate-none`. */
const without = new WeakSet<MentionWhere>();

/**
 * Nothing in the message box of an agent that never orchestrates, which another plugin marks with that attribute: the
 * registry can't leave a part out of one box. Pi Roam's ⋯ opens outside the box, after the menu's part marked it here.
 */
function Offered({ where, children }: { readonly where: MentionWhere; readonly children: ReactNode }) {
	const here = useRef<HTMLSpanElement>(null);
	const [offered, setOffered] = useState(false);
	useLayoutEffect(() => {
		if (here.current?.closest("[data-orchestrate-none]")) without.add(where);
		setOffered(!without.has(where));
	}, [where]);
	return (
		<>
			<span hidden ref={here} />
			{offered ? children : null}
		</>
	);
}

export function OrchestrateButton({ where }: ComposerButtonProps) {
	const handle = handleOf(where);
	return (
		<Offered where={where}>
			<Beside>
				{where.session === undefined ? (
					<StartButton handle={handle} />
				) : (
					<SessionButton handle={handle} key={where.session} session={where.session} />
				)}
			</Beside>
		</Offered>
	);
}

export function OrchestratePanel({ where }: ComposerButtonProps) {
	const handle = handleOf(where);
	return (
		<Offered where={where}>
			{where.session === undefined ? (
				<BeforeSession handle={handle} workspace={where.workspace} />
			) : (
				<InSession handle={handle} key={where.session} session={where.session} />
			)}
		</Offered>
	);
}

/** gd-ui keeps a place for it beside the model; elsewhere it stands where Pi Roam puts a composer's buttons. */
function Beside({ children }: { readonly children: ReactNode }) {
	const here = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<Element | null>();
	useLayoutEffect(() => {
		const composer = here.current?.closest("[data-composer]");
		const look = () => setPlace(composer?.querySelector("[data-gd-beside-model]") ?? null);
		look();
		if (composer === null || composer === undefined) return;
		const watch = new MutationObserver(look);
		watch.observe(composer, { childList: true, subtree: true });
		return () => watch.disconnect();
	}, []);
	return (
		<>
			<span hidden ref={here} />
			{place === undefined ? null : place === null ? children : createPortal(children, place)}
		</>
	);
}

function StartButton({ handle }: { readonly handle: Handle }) {
	const next = useNext();
	return next === undefined ? null : <Trigger handle={handle} mode={next.chosen.mode} />;
}

function SessionButton({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const mode = useSessionMode(session);
	return mode === undefined ? null : (
		<Trigger
			handle={handle}
			mode={mode.chosen.mode}
			running={mode.running.filter(({ name }) => !mode.paused.has(name) && !mode.heldUp.has(name)).length}
			waiting={new Set([...mode.paused.keys(), ...mode.heldUp.keys()]).size}
		/>
	);
}

/** On the start screen, what is chosen waits for the session that is started next. */
function BeforeSession({ handle, workspace }: { readonly handle: Handle; readonly workspace: WorkspaceId }) {
	const next = useNext();
	const action = useAction(next?.held);
	const offered = useSessionModels(workspace, "new");
	if (next === undefined) return null;
	const { chosen, start } = next;
	const choose = (to: Chosen) => void action.overlap((ctx) => start.setNext(to, ctx));
	return (
		<OrchestrationMenu
			chosen={chosen}
			error={action.error}
			handle={handle}
			models={offered}
			onMode={(mode) => choose({ ...chosen, mode })}
			onModels={(change) => choose({ ...chosen, models: { ...chosen.models, ...change } })}
			onReset={() => choose({ ...chosen, models: {} })}
		/>
	);
}

const SUBAGENTS = ["subagents"] as const;

/** A wait for a usage limit or for the place after it, which the page draws with its time from `PausedSlot`. */
const isPause = (condition: Condition) =>
	(condition.kind === "waiting" && condition.on === "provider") ||
	(condition.kind === "queued" && condition.for === "place");

/** A session's orchestration and its subagents at work, where the person is shown it. */
function useSessionMode(session: SessionId) {
	const held = useOrchestration(session);
	const agent = useSessionAgent(session, SUBAGENTS);
	const conditions = useConditions(session);
	const { locale } = useMessages(messages);
	const [heldUp, beside] = useMemo(() => {
		const waits = conditions?.workers.filter(({ condition }) => condition.kind !== "active") ?? [];
		const wordsOf = (each: typeof waits) =>
			new Map(
				each.map(({ name, condition }) => [name, conditionWords(condition, (at) => clockOf(at, locale))] as const),
			);
		return [wordsOf(waits), wordsOf(waits.filter(({ condition }) => !isPause(condition)))];
	}, [conditions, locale]);
	const running =
		agent.kind === "ready"
			? agent.held.data.subagents.rows.filter(({ name, run }) => run.kind === "busy" || heldUp.has(name))
			: [];
	const send = held?.can.send;
	const chosen = held?.data.chosen;
	if (chosen === undefined || chosen === null || (send === undefined && chosen.mode === "solo")) return undefined;
	const paused = new Map(held!.data.paused.map((each) => [each.name, each]));
	return { held, send, chosen, running, paused, heldUp, beside };
}

function InSession({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const mode = useSessionMode(session);
	const action = useAction(mode?.held);
	const offered = useSessionModels(session, "own");
	const [, publish] = usePageSlot(PausedSlot, session);
	const pauses = mode?.held?.data.paused;
	useEffect(
		() => publish(Object.fromEntries((pauses ?? []).map(({ name, resetAt }) => [name, resetAt]))),
		[pauses, publish],
	);
	useEffect(() => () => publish({}), [publish]);
	const [, publishHeldUp] = usePageSlot(HeldUpSlot, session);
	const holds = mode?.beside;
	useEffect(() => publishHeldUp(Object.fromEntries(holds ?? [])), [holds, publishHeldUp]);
	useEffect(() => () => publishHeldUp({}), [publishHeldUp]);
	if (mode === undefined) return null;
	const { send, chosen, running, paused, heldUp } = mode;
	return (
		<OrchestrationMenu
			chosen={chosen}
			error={action.error}
			handle={handle}
			models={offered}
			{...(send === undefined
				? {}
				: {
						onMode: (to) => void action.overlap((ctx) => send.choose({ mode: to }, ctx)),
						onModels: (models) => void action.overlap((ctx) => send.choose({ models }, ctx)),
						onReset: () => void action.overlap((ctx) => send.choose({ models: null }, ctx)),
					})}
		>
			{(close) => <Running heldUp={heldUp} onOpen={close} paused={paused} rows={running} />}
		</OrchestrationMenu>
	);
}

type MenuProps = {
	readonly handle: Handle;
	readonly chosen: Chosen;
	readonly models: SessionModelsHold;
	readonly error?: string | undefined;
	/** Each is left out where the reader may not change it. */
	readonly onMode?: (mode: Mode) => void;
	readonly onModels?: (change: SlotModelsChange) => void;
	readonly onReset?: () => void;
	readonly children?: (close: () => void) => ReactNode;
};

/** The menu where the mode and the models are chosen. */
function OrchestrationMenu({ handle, chosen, models, error, onMode, onModels, onReset, children }: MenuProps) {
	const { t } = useMessages(messages);
	// Held here, so the menu opens at its full height.
	const defaults = useDefaults();
	const saving = useAction(defaults);
	const popup = usePopup();
	useCommand(OpenOrchestration, useOpenByCommand(popup));
	const { mode } = chosen;
	const own = Object.keys(chosen.models).length > 0;
	const edit = defaults?.can.edit;
	const now = defaults && { ...defaults.data.models, ...chosen.models };
	return (
		<Popover.Root handle={handle} popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup className={styles.panel} data-orchestrate-panel="">
						<header className={styles.head}>
							<Popover.Title className={styles.title}>{t("title")}</Popover.Title>
						</header>
						<div className={styles.mode}>
							<SegmentedControl.Root<Mode>
								aria-label={t("modeLabel")}
								className={styles.segments}
								data-orchestrate-modes=""
								density="compact"
								disabled={onMode === undefined}
								onValueChange={([next]) => {
									if (next !== undefined) onMode?.(next);
								}}
								value={[mode]}
							>
								{MODES.map((id) => (
									<SegmentedControl.Item data-orchestrate-mode={id} key={id} value={id}>
										{t(MODE_WORDS[id][0])}
									</SegmentedControl.Item>
								))}
							</SegmentedControl.Root>
							<small aria-live="polite">{t(MODE_WORDS[mode][1])}</small>
						</div>
						{mode === "solo" ? null : children?.(() => popup.onOpenChange(false))}
						{defaults === undefined || now === undefined ? null : (
							<>
								<Presets models={models} now={now} onChange={onModels} />
								<SlotRows chosen={now} models={models} onChange={onModels} />
								<footer className={styles.foot}>
									<button
										className={styles.act}
										data-orchestrate-save=""
										disabled={!own || edit === undefined || onReset === undefined || saving.pending}
										onClick={async () => {
											const saved = await saving.run((ctx) => edit!.setModels(chosen.models, ctx));
											if (saved.kind === "done") onReset!();
										}}
										type="button"
									>
										{t("saveDefault")}
									</button>
									<button
										className={styles.act}
										data-orchestrate-reset=""
										disabled={!own || onReset === undefined}
										onClick={onReset}
										type="button"
									>
										{t("reset")}
									</button>
								</footer>
							</>
						)}
						<ErrorLine text={error ?? saving.error} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Trigger({
	handle,
	mode,
	running = 0,
	waiting = 0,
}: {
	readonly handle: Handle;
	readonly mode: Mode;
	readonly running?: number;
	readonly waiting?: number;
}) {
	const { t } = useMessages(messages);
	const name = t(MODE_WORDS[mode][0]);
	const label = running + waiting === 0 ? `${t("title")}: ${name}` : t("withRunning", name, running, waiting);
	return (
		<Popover.Trigger
			handle={handle}
			render={
				<button aria-label={label} className={styles.button} data-orchestrate={mode} title={label} type="button" />
			}
		>
			<OrchestrateIcon />
		</Popover.Trigger>
	);
}

type RunningProps = {
	readonly rows: readonly SubagentRow[];
	readonly paused: ReadonlyMap<string, Paused>;
	readonly heldUp: ReadonlyMap<string, MessageData>;
	readonly onOpen: () => void;
};

function clockOf(time: number, locale: string | undefined): string {
	const at = new Date(time);
	const isToday = at.toDateString() === new Date().toDateString();
	const day = isToday ? {} : ({ weekday: "short", day: "numeric", month: "short" } as const);
	return at.toLocaleString(locale, { ...day, hour: "numeric", minute: "2-digit" });
}

/** The subagents at work, and those that wait for their provider's limit. */
function Running({ rows, paused, heldUp, onOpen }: RunningProps) {
	const { t, locale } = useMessages(messages);
	const text = useMessageText();
	const open = useOpenConversation();
	const waitOf = (name: string) => {
		const pause = paused.get(name);
		const words = heldUp.get(name);
		if (words !== undefined) return text(words);
		// The page hears of a pause a moment before the server says so.
		if (pause === undefined) return undefined;
		if (pause.resetAt === null) return t("pausedForPlace");
		return t("pausedUntil", pause.providerName, clockOf(pause.resetAt, locale));
	};
	return (
		<div className={styles.running}>
			{rows
				.map(({ conversation, name }) => ({ conversation, name, wait: waitOf(name) }))
				.map(({ conversation, name, wait }) => (
					<button
						aria-label={wait === undefined ? t("openAgent", name) : t("openPaused", name, wait)}
						className={styles.agent}
						data-orchestrate-agent={name}
						data-orchestrate-paused={wait === undefined ? undefined : ""}
						disabled={open === undefined}
						key={conversation}
						onClick={() => {
							onOpen();
							open?.(conversation);
						}}
						type="button"
					>
						<WorkingMark working={wait === undefined} />
						<span className={styles.name}>{name}</span>
						{wait === undefined ? null : <small>{wait}</small>}
					</button>
				))}
		</div>
	);
}
