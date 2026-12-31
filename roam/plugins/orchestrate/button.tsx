// The message box's button, lit while Orchestrate is on, and its popover menu for Off/On and optional Reader/Reviewer
// overrides. The menu mounts below the box so a phone's More menu never unmounts it while open.
import { SegmentedControl } from "@earendil-works/elanor-react";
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
import type { Chosen, GuardAlert, OverridesChange, Paused } from "./contract.ts";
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

const handles = new WeakMap<MentionWhere, Handle>();

function handleOf(where: MentionWhere): Handle {
	const handle = handles.get(where) ?? Popover.createHandle();
	handles.set(where, handle);
	return handle;
}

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
	return next === undefined ? null : <Trigger handle={handle} on={next.chosen.on} />;
}

function SessionButton({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const state = useSessionState(session);
	return state === undefined ? null : (
		<Trigger
			handle={handle}
			on={state.chosen.on}
			running={state.running.filter(({ name }) => !state.paused.has(name) && !state.heldUp.has(name)).length}
			waiting={new Set([...state.paused.keys(), ...state.heldUp.keys()]).size}
		/>
	);
}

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

function InSession({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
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
			chosen={chosen}
			error={action.error}
			experiment={experiment}
			handle={handle}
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
	readonly handle: Handle;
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
	handle,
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
	const defaults = useDefaults();
	const saving = useAction(defaults);
	const popup = usePopup();
	useCommand(OpenOrchestration, useOpenByCommand(popup));
	const { on } = chosen;
	const own = Object.keys(chosen.overrides).length > 0;
	const edit = defaults?.can.edit;
	const effective = defaults && { ...defaults.data.overrides, ...chosen.overrides };
	return (
		<Popover.Root handle={handle} popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup className={styles.panel} data-orchestrate-panel="">
						<header className={styles.head}>
							<Popover.Title className={styles.title}>{t("title")}</Popover.Title>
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
						{experiment === null ? null : (
							<div className={styles.banner} data-orchestrate-experiment="" data-selectable="">
								<span className={styles.bannerLabel}>{t("experimentLabel")}</span>
								<span className={styles.bannerGoal}>{experiment}</span>
							</div>
						)}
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
						{!on ? null : children?.(() => popup.onOpenChange(false))}
						{defaults === undefined || effective === undefined ? null : (
							<>
								<OverrideRows
									models={models}
									onChange={onOverrides}
									overrides={effective}
									sessionModel={sessionModel}
								/>
								<footer className={styles.foot}>
									<button
										className={styles.act}
										data-orchestrate-save=""
										disabled={!own || edit === undefined || onReset === undefined || saving.pending}
										onClick={async () => {
											const saved = await saving.run((ctx) => edit!.setOverrides(chosen.overrides, ctx));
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
	on,
	running = 0,
	waiting = 0,
}: {
	readonly handle: Handle;
	readonly on: boolean;
	readonly running?: number;
	readonly waiting?: number;
}) {
	const { t } = useMessages(messages);
	const state = t(on ? "onLabel" : "offLabel");
	const label = running + waiting === 0 ? state : t("withRunning", state, running, waiting);
	return (
		<Popover.Trigger
			handle={handle}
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
