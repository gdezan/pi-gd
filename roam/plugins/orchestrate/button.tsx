// The message box's button, lit while Orchestrate is on, and its menu (anchored popover on desktop, bottom drawer on
// phone) for Off/On, active work, and optional Worker/Reader/Reviewer overrides. The panel mounts below the box so a
// phone's More menu never unmounts it while open.
import { Drawer, SegmentedControl } from "@earendil-works/elanor-react";
import type { MessageData, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChevronRightIcon,
	type Command,
	ErrorLine,
	Popover,
	useAction,
	useCommand,
	useMessages,
	useMessageText,
	useNarrowViewport,
	usePageSlot,
	usePopup,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionModelsHold, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Condition } from "./condition.ts";
import type { Chosen, GuardAlert, OverridesChange, Paused, ReaderChoice } from "./contract.ts";
import { conditionWords, HeldUpSlot, PausedSlot } from "./contract.web.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { useOpenByCommand } from "./open-by-command.ts";
import styles from "./orchestrate.module.css";
import { useConditions, useDefaults, useNext, useOrchestration } from "./page-state.ts";
import { orchestratePlugin } from "./plugin.ts";
import { OverrideRows } from "./slot-rows.tsx";

/** Opens the menu. */
export const OpenOrchestration: Command = {
	id: orchestratePlugin.id("open"),
	title: messages.message("orchestrate"),
	icon: OrchestrateIcon,
};

type Handle = ReturnType<typeof Popover.createHandle>;

type SheetBridge = {
	readonly popover: Handle;
	open: boolean;
	toggle: (() => void) | undefined;
	readonly listeners: Set<() => void>;
};

const bridges = new WeakMap<MentionWhere, SheetBridge>();

function bridgeOf(where: MentionWhere): SheetBridge {
	let bridge = bridges.get(where);
	if (bridge === undefined) {
		bridge = { popover: Popover.createHandle(), open: false, toggle: undefined, listeners: new Set() };
		bridges.set(where, bridge);
	}
	return bridge;
}

function useBridgeOpen(bridge: SheetBridge): boolean {
	const [open, setOpen] = useState(bridge.open);
	useEffect(() => {
		const sync = () => setOpen(bridge.open);
		sync();
		bridge.listeners.add(sync);
		return () => {
			bridge.listeners.delete(sync);
		};
	}, [bridge]);
	return open;
}

const sameReader = (a: ReaderChoice, b: ReaderChoice): boolean => {
	if (a === b) return true;
	if (a === null || b === null) return false;
	if ("provider" in a && "provider" in b)
		return a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
	return !("provider" in a) && !("provider" in b) && a.thinking === b.thinking;
};

const sameModelOverride = (a: ModelChoice | null, b: ModelChoice | null) =>
	a === b ||
	(a !== null && b !== null && a.provider === b.provider && a.model === b.model && a.thinking === b.thinking);

const without = new WeakSet<MentionWhere>();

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
	const bridge = bridgeOf(where);
	return (
		<Offered where={where}>
			<Beside>
				{where.session === undefined ? (
					<StartButton bridge={bridge} />
				) : (
					<SessionButton bridge={bridge} key={where.session} session={where.session} />
				)}
			</Beside>
		</Offered>
	);
}

export function OrchestratePanel({ where }: ComposerButtonProps) {
	const bridge = bridgeOf(where);
	return (
		<Offered where={where}>
			{where.session === undefined ? (
				<BeforeSession bridge={bridge} workspace={where.workspace} />
			) : (
				<InSession bridge={bridge} key={where.session} session={where.session} />
			)}
		</Offered>
	);
}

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

function StartButton({ bridge }: { readonly bridge: SheetBridge }) {
	const next = useNext();
	return next === undefined ? null : <Trigger bridge={bridge} on={next.chosen.on} />;
}

function SessionButton({ bridge, session }: { readonly bridge: SheetBridge; readonly session: SessionId }) {
	const state = useSessionState(session);
	return state === undefined ? null : (
		<Trigger
			alerts={state.alerts.length}
			bridge={bridge}
			on={state.chosen.on}
			running={state.running.filter(({ name }) => !state.paused.has(name) && !state.heldUp.has(name)).length}
			waiting={new Set([...state.paused.keys(), ...state.heldUp.keys()]).size}
		/>
	);
}

function BeforeSession({ bridge, workspace }: { readonly bridge: SheetBridge; readonly workspace: WorkspaceId }) {
	const next = useNext();
	const action = useAction(next?.held);
	const offered = useSessionModels(workspace, "new");
	if (next === undefined) return null;
	const { chosen, start } = next;
	const choose = (to: Chosen) => void action.overlap((ctx) => start.setNext(to, ctx));
	return (
		<OrchestrationMenu
			bridge={bridge}
			chosen={chosen}
			error={action.error}
			models={offered}
			onOverrides={(change) => choose({ ...chosen, overrides: { ...chosen.overrides, ...change } })}
			onReset={() => choose({ ...chosen, overrides: {} })}
			onToggle={(on) => choose({ ...chosen, on })}
		/>
	);
}

const SUBAGENTS = ["subagents", "model"] as const;

const isPause = (condition: Condition) =>
	(condition.kind === "waiting" && condition.on === "provider") || condition.kind === "queued";

function useSessionState(session: SessionId) {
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
	const sessionModel: ModelChoice | null = agent.kind === "ready" ? (agent.held.data.model ?? null) : null;
	const send = held?.can.send;
	const chosen = held?.data.chosen;
	if (chosen === undefined || chosen === null || (send === undefined && !chosen.on)) return undefined;
	const paused = new Map(held!.data.paused.map((each) => [each.name, each]));
	const alerts = held!.data.alerts;
	const experiment = held!.data.experiment;
	return { held, send, chosen, running, paused, heldUp, beside, alerts, experiment, sessionModel };
}

function InSession({ bridge, session }: { readonly bridge: SheetBridge; readonly session: SessionId }) {
	const state = useSessionState(session);
	const action = useAction(state?.held);
	const offered = useSessionModels(session, "own");
	const [, publish] = usePageSlot(PausedSlot, session);
	const pauses = state?.held?.data.paused;
	useEffect(
		() => publish(Object.fromEntries((pauses ?? []).map(({ name, resetAt }) => [name, resetAt]))),
		[pauses, publish],
	);
	useEffect(() => () => publish({}), [publish]);
	const [, publishHeldUp] = usePageSlot(HeldUpSlot, session);
	const holds = state?.beside;
	useEffect(() => publishHeldUp(Object.fromEntries(holds ?? [])), [holds, publishHeldUp]);
	useEffect(() => () => publishHeldUp({}), [publishHeldUp]);
	if (state === undefined) return null;
	const { send, chosen, running, paused, heldUp, alerts, experiment, sessionModel } = state;
	return (
		<OrchestrationMenu
			alerts={alerts}
			bridge={bridge}
			chosen={chosen}
			error={action.error}
			experiment={experiment}
			models={offered}
			sessionModel={sessionModel}
			{...(send === undefined
				? {}
				: {
						onToggle: (on) => void action.overlap((ctx) => send.choose({ on }, ctx)),
						onOverrides: (overrides) => void action.overlap((ctx) => send.choose({ overrides }, ctx)),
						onReset: () => void action.overlap((ctx) => send.choose({ overrides: null }, ctx)),
					})}
		>
			{(close) => <Running heldUp={heldUp} onOpen={close} paused={paused} rows={running} />}
		</OrchestrationMenu>
	);
}

type Toggle = "off" | "on";

type MenuProps = {
	readonly bridge: SheetBridge;
	readonly chosen: Chosen;
	readonly models: SessionModelsHold;
	readonly sessionModel?: ModelChoice | null;
	readonly alerts?: readonly GuardAlert[];
	readonly experiment?: string | null;
	readonly error?: string | undefined;
	readonly onToggle?: (on: boolean) => void;
	readonly onOverrides?: (change: OverridesChange) => void;
	readonly onReset?: () => void;
	readonly children?: (close: () => void) => ReactNode;
};

function OrchestrationMenu({
	bridge,
	chosen,
	models,
	sessionModel,
	alerts = [],
	experiment = null,
	error,
	onToggle,
	onOverrides,
	onReset,
	children,
}: MenuProps) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const defaults = useDefaults();
	const saving = useAction(defaults);
	const popup = usePopup();
	useCommand(OpenOrchestration, useOpenByCommand(popup));
	useEffect(() => {
		bridge.open = popup.open;
		bridge.toggle = () => popup.onOpenChange(!popup.open);
		for (const listener of bridge.listeners) listener();
		return () => {
			bridge.toggle = undefined;
		};
	}, [bridge, popup.open, popup.onOpenChange]);
	const { on } = chosen;
	const edit = defaults?.can.edit;
	const effective = defaults && { ...defaults.data.overrides, ...chosen.overrides };
	const workerDiffers =
		defaults !== undefined &&
		effective !== undefined &&
		!sameModelOverride(effective.worker, defaults.data.overrides.worker);
	const readerDiffers =
		defaults !== undefined &&
		effective !== undefined &&
		!sameReader(effective.reader, defaults.data.overrides.reader);
	const reviewerDiffers =
		defaults !== undefined &&
		effective !== undefined &&
		!sameModelOverride(effective.reviewer, defaults.data.overrides.reviewer);
	const differing = [
		...(workerDiffers ? [t("worker")] : []),
		...(readerDiffers ? [t("reader")] : []),
		...(reviewerDiffers ? [t("reviewer")] : []),
	];
	const own = differing.length > 0 || Object.keys(chosen.overrides).length > 0;
	const diffStatus =
		differing.length === 0
			? t("sameAsDefaults")
			: differing.length === 1
				? t("oneDiffers", differing[0]!)
				: t("severalDiffer", differing.join(", "));
	const close = () => popup.onOpenChange(false);

	const content = (
		<>
			{narrow ? <div aria-hidden="true" className={styles.grip} /> : null}
			<header className={styles.head}>
				{narrow ? (
					<Drawer.Title className={styles.title}>{t("title")}</Drawer.Title>
				) : (
					<Popover.Title className={styles.title}>{t("title")}</Popover.Title>
				)}
				<SegmentedControl.Root<Toggle>
					aria-label={t("modeLabel")}
					className={styles.segments}
					data-orchestrate-modes=""
					density="compact"
					disabled={onToggle === undefined}
					onValueChange={([next]) => {
						if (next !== undefined) onToggle?.(next === "on");
					}}
					value={[on ? "on" : "off"]}
				>
					<SegmentedControl.Item data-orchestrate-mode="off" value="off">
						{t("off")}
					</SegmentedControl.Item>
					<SegmentedControl.Item data-orchestrate-mode="on" value="on">
						{t("on")}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
			</header>
			<div className={styles.body}>
				{alerts.length === 0 ? null : (
					<ul className={styles.alerts} data-orchestrate-alerts="">
						{alerts.map((alert) => (
							<li data-selectable="" key={`${alert.conversation}:${alert.kind}:${alert.at}`}>
								<WarningIcon className={styles.alertIcon} />
								<span>
									<strong>{alert.name}</strong> {alert.summary}
								</span>
							</li>
						))}
					</ul>
				)}
				{experiment === null ? null : (
					<div className={styles.banner} data-orchestrate-experiment="" data-selectable="">
						<span className={styles.bannerLabel}>{t("experimentLabel")}</span>
						<span className={styles.bannerGoal}>{experiment}</span>
					</div>
				)}
				{!on ? null : children?.(close)}
				{defaults === undefined || effective === undefined ? null : (
					<OverrideRows models={models} onChange={onOverrides} overrides={effective} sessionModel={sessionModel} />
				)}
				<ErrorLine text={error ?? saving.error} />
			</div>
			{defaults === undefined || effective === undefined ? null : (
				<footer className={styles.foot}>
					<span className={styles.footStatus} data-orchestrate-diff="">
						{diffStatus}
					</span>
					<span className={styles.footActions}>
						<button
							className={styles.act}
							data-orchestrate-reset=""
							disabled={!own || onReset === undefined}
							onClick={onReset}
							type="button"
						>
							{t("reset")}
						</button>
						<button
							className={styles.act}
							data-orchestrate-save=""
							disabled={differing.length === 0 || edit === undefined || onReset === undefined || saving.pending}
							onClick={async () => {
								const saved = await saving.run((ctx) => edit!.setOverrides(chosen.overrides, ctx));
								if (saved.kind === "done") onReset!();
							}}
							type="button"
						>
							{t("saveDefault")}
						</button>
					</span>
				</footer>
			)}
		</>
	);

	if (narrow) {
		return (
			<Drawer.Root onOpenChange={popup.onOpenChange} open={popup.open}>
				<Drawer.Portal>
					<Drawer.Backdrop className={styles.backdrop} />
					<Drawer.Viewport>
						<Drawer.Popup className={`${styles.panel} ${styles.sheet}`} data-orchestrate-panel="">
							{content}
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		);
	}

	return (
		<Popover.Root handle={bridge.popover} popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup className={styles.panel} data-orchestrate-panel="">
						{content}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Trigger({
	bridge,
	on,
	running = 0,
	waiting = 0,
	alerts = 0,
}: {
	readonly bridge: SheetBridge;
	readonly on: boolean;
	readonly running?: number;
	readonly waiting?: number;
	readonly alerts?: number;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const isOpen = useBridgeOpen(bridge);
	const state = t(on ? "onLabel" : "offLabel");
	const base = running + waiting === 0 ? state : t("withRunning", state, running, waiting);
	const label = alerts === 0 ? base : t("withAlerts", base, alerts);
	const dot =
		alerts === 0 ? null : <span aria-hidden="true" className={styles.alertDot} data-orchestrate-alert-dot="" />;
	if (narrow) {
		return (
			<button
				aria-expanded={isOpen}
				aria-haspopup="dialog"
				aria-label={label}
				className={styles.button}
				data-orchestrate={on ? "on" : "off"}
				data-popup-open={isOpen ? "" : undefined}
				onClick={() => bridge.toggle?.()}
				title={label}
				type="button"
			>
				<OrchestrateIcon />
				{dot}
			</button>
		);
	}
	return (
		<Popover.Trigger
			handle={bridge.popover}
			render={
				<button
					aria-label={label}
					className={styles.button}
					data-orchestrate={on ? "on" : "off"}
					title={label}
					type="button"
				/>
			}
		>
			<OrchestrateIcon />
			{dot}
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

function Running({ rows, paused, heldUp, onOpen }: RunningProps) {
	const { t, locale } = useMessages(messages);
	const text = useMessageText();
	const open = useOpenConversation();
	const waitOf = (name: string) => {
		const pause = paused.get(name);
		const words = heldUp.get(name);
		if (words !== undefined) return text(words);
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
						{open === undefined ? null : <ChevronRightIcon className={styles.agentChevron} />}
					</button>
				))}
		</div>
	);
}
