// The message box's one button for how a session works, and the menu it opens: Off, Orchestrate or Chief, and the models
// each uses. The menu is a part of its own below the box: a phone may put the button behind its More, which unmounts it
// once pressed.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import {
	type Command,
	ErrorLine,
	KeyboardArrowDownIcon,
	Popover,
	useAction,
	useCommand,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import {
	ModelPicker,
	type ModelPickerProps,
	type SessionModelsHold,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hasRoles, ROLES, type RoleModelsChange } from "../orchestrate/contract.ts";
import { OpenOrchestration, OrchestrateIcon, orchestrateMessages } from "../orchestrate/contract.web.ts";
import styles from "./chief.module.css";
import type { ChiefTask } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import {
	activeOf,
	groupOf,
	groupsOf,
	NOTHING_NEXT,
	useChiefBoard,
	useChiefNext,
	useDefaultLead,
	useOrchestrateDefaults,
	useOrchestrateState,
} from "./page-state.ts";
import { Act, Fold, Refusal, Sign, StateSign, TaskTime, useOpenThread, useTaskLine } from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";

export const OpenChief: Command = {
	id: chiefPlugin.id("open"),
	title: messages.message("chief"),
	icon: ChiefIcon,
};

const MODES = [
	["off", "modeOff", "modeOffDoes"],
	["orchestrate", "modeOrchestrate", "modeOrchestrateDoes"],
	["chief", "modeChief", "modeChiefDoes"],
] as const;
type Mode = (typeof MODES)[number][0];

type Handle = ReturnType<typeof Popover.createHandle>;
/** What ties a message box's button to its menu: the box's parts share its `where`. */
const handles = new WeakMap<MentionWhere, Handle>();
function handleOf(where: MentionWhere): Handle {
	const handle = handles.get(where) ?? Popover.createHandle();
	handles.set(where, handle);
	return handle;
}

const NO_TASKS: readonly ChiefTask[] = [];

/** How a session works, and the ways to change it that the reader has; `undefined` while it loads or says nothing. */
function useSessionMode(session: SessionId) {
	const hold = useChiefBoard(session);
	const orchestrate = useOrchestrateState(session);
	const action = useAction();
	const { chosen, send } = orchestrate;
	if (hold.kind === "loading" || chosen === undefined) return undefined;
	const chief = hold.kind === "ready" ? hold : undefined;
	const use = chief?.can.use;
	const state = chief?.board.chiefs[session];
	const mode: Mode = state?.on === true ? "chief" : chosen?.on === true ? "orchestrate" : "off";
	if (mode === "off" && use === undefined && send === undefined) return undefined;
	const allowed: Readonly<Record<Mode, boolean>> = {
		off: mode === "chief" ? use !== undefined : send !== undefined,
		orchestrate: send !== undefined && (mode !== "chief" || use !== undefined),
		chief: use !== undefined && (mode !== "orchestrate" || send !== undefined),
	};
	/** The one that ends goes last or first so that no other mode shows in between. */
	const choose = (to: Mode) =>
		void action.overlap(async (ctx) => {
			if (to === "chief") await use?.setMode({ session, on: true }, ctx);
			if (chosen !== null && chosen.on !== (to === "orchestrate"))
				await send?.switch({ on: to === "orchestrate" }, ctx);
			if (to !== "chief" && mode === "chief") await use?.setMode({ session, on: false }, ctx);
		});
	const ownLead = state?.childLeadModel ?? null;
	const setLead = (model: ModelChoice | null) => async (ctx: Parameters<Parameters<typeof action.overlap>[0]>[0]) =>
		use?.setMode({ session, on: mode === "chief", childLeadModel: model }, ctx);
	return {
		mode,
		allowed,
		choose,
		tasks: chief === undefined ? NO_TASKS : activeOf(groupsOf(chief.board, session)),
		chief,
		ownRoles: chosen?.roles ?? {},
		ownLead,
		onLead: use === undefined ? undefined : (model: ModelChoice) => void action.overlap(setLead(model)),
		onRoles:
			send === undefined
				? undefined
				: (change: RoleModelsChange) => void action.overlap((ctx) => send.setRoles(change, ctx)),
		reset: () =>
			action.overlap(async (ctx) => {
				if (ownLead !== null) await setLead(null)(ctx);
				if (chosen !== null && hasRoles(chosen.roles)) await send?.resetRoles({}, ctx);
			}),
		error: action.error,
	};
}
type SessionMode = NonNullable<ReturnType<typeof useSessionMode>>;

/** On the start screen, what is chosen waits for the session that is started next. */
function useNextMode(workspace: WorkspaceId): SessionMode | undefined {
	const next = useChiefNext();
	const board = useChiefBoard(workspace);
	const orchestrate = useOrchestrateState(undefined);
	const action = useAction();
	const { chosen, start } = orchestrate;
	if ((next === undefined && chosen === undefined) || board.kind === "loading") return undefined;
	const lead = next?.chosen ?? NOTHING_NEXT;
	const mode: Mode = lead.on ? "chief" : chosen?.on === true ? "orchestrate" : "off";
	const setLead = (childLeadModel: ModelChoice | null) =>
		void action.overlap((ctx) => next?.start.setNext({ ...lead, childLeadModel }, ctx));
	return {
		mode,
		allowed: { off: true, orchestrate: start !== undefined, chief: next !== undefined },
		choose: (to) =>
			void action.overlap(async (ctx) => {
				if (to === "chief") await next?.start.setNext({ ...lead, on: true }, ctx);
				if (chosen && chosen.on !== (to === "orchestrate"))
					await start?.setNext({ ...chosen, on: to === "orchestrate" }, ctx);
				if (to !== "chief" && lead.on) await next?.start.setNext({ ...lead, on: false }, ctx);
			}),
		tasks: NO_TASKS,
		chief: board.kind === "ready" ? board : undefined,
		ownRoles: chosen?.roles ?? {},
		ownLead: lead.childLeadModel,
		onLead: next === undefined ? undefined : setLead,
		onRoles:
			start === undefined || !chosen
				? undefined
				: (change) =>
						void action.overlap((ctx) =>
							start.setNext({ ...chosen, roles: { ...chosen.roles, ...change } }, ctx),
						),
		reset: () =>
			action.overlap(async (ctx) => {
				if (lead.childLeadModel !== null) await next?.start.setNext({ ...lead, childLeadModel: null }, ctx);
				if (chosen && hasRoles(chosen.roles)) await start?.setNext({ ...chosen, roles: {} }, ctx);
			}),
		error: action.error,
	};
}

export function ChiefButton({ where }: ComposerButtonProps) {
	const handle = handleOf(where);
	return (
		<Beside>
			{where.session === undefined ? (
				<StartButton handle={handle} workspace={where.workspace} />
			) : (
				<SessionButton handle={handle} key={where.session} session={where.session} />
			)}
		</Beside>
	);
}

export function ChiefPanel({ where }: ComposerButtonProps) {
	const handle = handleOf(where);
	return where.session === undefined ? (
		<BeforeSession handle={handle} workspace={where.workspace} />
	) : (
		<InSession handle={handle} key={where.session} session={where.session} />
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

function StartButton({ handle, workspace }: { readonly handle: Handle; readonly workspace: WorkspaceId }) {
	const next = useNextMode(workspace);
	return next === undefined ? null : <Trigger handle={handle} mode={next.mode} />;
}

function SessionButton({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const state = useSessionMode(session);
	const running = useRunning(session);
	return state === undefined ? null : (
		<Trigger handle={handle} mode={state.mode} running={running.length} tasks={state.tasks} />
	);
}

function Trigger({
	handle,
	mode,
	running = 0,
	tasks = NO_TASKS,
}: {
	readonly handle: Handle;
	readonly mode: Mode;
	readonly running?: number;
	readonly tasks?: readonly ChiefTask[];
}) {
	const { t } = useMessages(messages);
	const waiting = tasks.filter((task) => groupOf(task) === "needs").length;
	const label =
		mode === "off"
			? t("buttonOff")
			: mode === "orchestrate"
				? running === 0
					? t("buttonOrchestrate")
					: t("buttonOrchestrateWith", running)
				: tasks.length === 0
					? t("buttonChief")
					: t("buttonChiefWith", tasks.length - waiting, waiting);
	return (
		<Popover.Trigger
			handle={handle}
			render={
				<button aria-label={label} className={styles.trigger} data-chief-mode={mode} title={label} type="button" />
			}
		>
			{mode === "chief" ? (
				<>
					<ChiefIcon />
					<span>{t("chief")}</span>
					{tasks.length === 0 ? null : <span className={styles.count}>{tasks.length}</span>}
					{waiting === 0 ? null : <i className={styles.dot} data-chief-asks="" data-state="needs" />}
					<KeyboardArrowDownIcon />
				</>
			) : (
				<OrchestrateIcon />
			)}
		</Popover.Trigger>
	);
}

function BeforeSession({ handle, workspace }: { readonly handle: Handle; readonly workspace: WorkspaceId }) {
	const state = useNextMode(workspace);
	const offered = useSessionModels(workspace, "new");
	const lead = useDefaultLead(workspace, "new");
	return state === undefined ? null : <ModeMenu handle={handle} lead={lead} offered={offered} state={state} />;
}

function InSession({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const state = useSessionMode(session);
	const offered = useSessionModels(session, "own");
	const lead = useDefaultLead(session, "own");
	return state === undefined ? null : (
		<ModeMenu handle={handle} lead={lead} offered={offered} state={state}>
			{(close) => <Subagents onOpen={close} session={session} />}
		</ModeMenu>
	);
}

type MenuProps = {
	readonly handle: Handle;
	readonly state: SessionMode;
	/** The child lead where neither the session nor its project chose one. */
	readonly lead: ModelChoice | null;
	readonly offered: SessionModelsHold;
	/** The session's own subagents. */
	readonly children?: (close: () => void) => ReactNode;
};

function ModeMenu({ handle, state, lead, offered, children }: MenuProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const reveal = () => {
		const open = () => popup.onOpenChange(true);
		// Pi Roam runs a pick of its command menu before the menu's step back in history lands, and a popup open by
		// then closes with that step. The current entry is still the menu's until it does.
		if (history.state?.roamSheet === undefined) open();
		else addEventListener("popstate", open, { once: true });
	};
	useCommand(OpenChief, reveal);
	// Orchestrate declares it; while Chief draws the menu, the command opens this one.
	useCommand(OpenOrchestration, reveal);
	const close = () => popup.onOpenChange(false);
	const { mode, tasks, chief } = state;
	const defaults = useOrchestrateDefaults();
	const does = MODES.find(([name]) => name === mode)![2];
	return (
		<Popover.Root handle={handle} popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup aria-label={t("openMode")} className={styles.panel} data-chief-panel="">
						<header className={styles.modes}>
							<ModeSwitch allowed={state.allowed} mode={mode} onChoose={state.choose} />
							<p className={styles.fact}>{t(does)}</p>
						</header>
						<Fold open={mode !== "chief" && tasks.length > 0}>
							<output className={styles.safe} data-chief-keep-running="">
								<Sign name="working" />
								{t("keepRunning", tasks.length)}
							</output>
						</Fold>
						<Fold open={mode !== "off"}>
							<Models offered={offered}>
								{(models) => (
									<>
										<Fold open={mode === "chief"}>
											<ul className={styles.roles} data-lead="">
												<ModelRow
													does={t("childLeadDoes")}
													models={models}
													name="lead"
													onChange={state.onLead}
													title={t("childLead")}
													value={state.ownLead ?? chief?.board.childLeadModel ?? lead}
												/>
											</ul>
										</Fold>
										<Fold open={defaults !== undefined}>
											{defaults === undefined ? null : (
												<Roles defaults={defaults} models={models} state={state} />
											)}
										</Fold>
									</>
								)}
							</Models>
							<Defaults defaults={defaults} state={state} />
						</Fold>
						{mode === "orchestrate" ? children?.(close) : null}
						<Fold open={mode === "chief" && tasks.length > 0}>
							<Threads onOpen={close} tasks={tasks} />
						</Fold>
						<ErrorLine text={state.error} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function ModeSwitch({
	mode,
	allowed,
	onChoose,
}: {
	readonly mode: Mode;
	readonly allowed: Readonly<Record<Mode, boolean>>;
	readonly onChoose: (mode: Mode) => void;
}) {
	const { t } = useMessages(messages);
	const at = MODES.findIndex(([name]) => name === mode);
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const buttons = event.currentTarget.parentElement!.querySelectorAll("button");
		for (let to = at + step; to >= 0 && to < MODES.length; to += step) {
			const [name] = MODES[to]!;
			if (!allowed[name]) continue;
			buttons[to]!.focus();
			return onChoose(name);
		}
	};
	return (
		<div aria-label={t("mode")} className={styles.switch} data-at={at} role="radiogroup">
			{MODES.map(([name, title]) => (
				// biome-ignore lint/a11y/useSemanticElements: a segment is drawn as a button, as Pi Roam's own are.
				<button
					aria-checked={name === mode}
					data-chief-choose={name}
					disabled={name !== mode && !allowed[name]}
					key={name}
					onClick={() => {
						if (name !== mode) onChoose(name);
					}}
					onKeyDown={onKeyDown}
					role="radio"
					tabIndex={name === mode ? 0 : -1}
					type="button"
				>
					{t(title)}
				</button>
			))}
		</div>
	);
}

/** What draws the models offered, or why there are none. */
export function Models({
	offered,
	children,
}: {
	readonly offered: SessionModelsHold;
	/** `undefined` while they load. */
	readonly children: (models: ModelPickerProps["models"]) => ReactNode;
}) {
	return offered.kind === "failed" || offered.kind === "unavailable" ? (
		<div className={styles.refused}>
			<Refusal hold={offered} />
		</div>
	) : (
		children(offered.kind === "ready" ? offered.rows : undefined)
	);
}

/** Who works, what for, and with which model. */
export function ModelRow({
	name,
	title,
	does,
	models,
	value,
	onChange,
}: {
	readonly name: string;
	readonly title: string;
	readonly does: string;
	readonly models: ModelPickerProps["models"];
	readonly value: ModelChoice | null;
	readonly onChange: ((choice: ModelChoice) => void) | undefined;
}) {
	return (
		<li data-chief-role={name}>
			<span>
				{title}
				<small>{does}</small>
			</span>
			<ModelPicker models={models} value={value} variant="ghost" {...(onChange === undefined ? {} : { onChange })} />
		</li>
	);
}

type RoleDefaults = NonNullable<ReturnType<typeof useOrchestrateDefaults>>;

function Roles({
	state,
	models,
	defaults,
}: Pick<MenuProps, "state"> & {
	readonly models: ModelPickerProps["models"];
	readonly defaults: RoleDefaults;
}) {
	const { t } = useMessages(messages);
	const { t: tOrchestrate } = useMessages(orchestrateMessages);
	const { ownRoles, onRoles, mode } = state;
	const roles = { ...defaults.roles, ...ownRoles };
	return (
		<>
			<p className={styles.caption}>{t(mode === "chief" ? "subagentRoles" : "sessionRoles")}</p>
			<ul className={styles.roles}>
				{ROLES.map((role) => (
					<ModelRow
						does={tOrchestrate(`${role}Does`)}
						key={role}
						models={models}
						name={role}
						onChange={onRoles === undefined ? undefined : (choice) => onRoles({ [role]: choice })}
						title={tOrchestrate(role)}
						value={roles[role]}
					/>
				))}
			</ul>
		</>
	);
}

/** Makes the models chosen here everyone's, or drops them. */
function Defaults({ state, defaults }: Pick<MenuProps, "state"> & { readonly defaults: RoleDefaults | undefined }) {
	const { t } = useMessages(messages);
	const saving = useAction();
	const [saved, setSaved] = useState(false);
	const { ownRoles, chief, onRoles, onLead } = state;
	const roles = hasRoles(ownRoles);
	const lead = state.ownLead;
	const own = roles || lead !== null;
	const editRoles = defaults?.edit;
	const editLead = chief?.can.edit;
	const maySave = (!roles || editRoles !== undefined) && (lead === null || editLead !== undefined);
	const mayReset = (!roles || onRoles !== undefined) && (lead === null || onLead !== undefined);
	return (
		<>
			<footer className={styles.foot}>
				<Act
					data-chief-save-default=""
					disabled={!own || !maySave || !mayReset || saving.pending}
					onClick={async () => {
						const result = await saving.run(async (ctx) => {
							if (roles) await editRoles!.setRoles(ownRoles, ctx);
							if (lead !== null) await editLead!.setDefaultChildLead({ model: lead }, ctx);
						});
						if (result.kind !== "done") return;
						await state.reset();
						setSaved(true);
					}}
				>
					{t(saved && !own ? "savedDefault" : "saveDefault")}
				</Act>
				<Act data-chief-reset="" disabled={!own || !mayReset} onClick={() => void state.reset()}>
					{t("reset")}
				</Act>
			</footer>
			<ErrorLine text={saving.error} />
		</>
	);
}

function Threads({ tasks, onOpen }: { readonly tasks: readonly ChiefTask[]; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const open = useOpenThread();
	return (
		<div className={styles.running}>
			<p className={styles.caption}>{t("childThreads")}</p>
			{tasks.map((task) => {
				const needs = task.workState === "needs_you";
				return (
					<button
						className={styles.agent}
						data-chief-thread={task.id}
						disabled={task.childSession === null}
						key={task.id}
						onClick={() => {
							onOpen();
							open(task.childSession!);
						}}
						type="button"
					>
						<StateSign task={task} />
						<span>{task.title}</span>
						<span className={styles.fact} data-warm={needs ? "" : undefined}>
							{needs ? t("stateNeedsYou") : line(task)}
						</span>
						<TaskTime task={task} />
					</button>
				);
			})}
		</div>
	);
}

const SUBAGENTS = ["subagents"] as const;

function useRunning(session: SessionId) {
	const agent = useSessionAgent(session, SUBAGENTS);
	return agent.kind === "ready" ? agent.held.data.subagents.rows.filter(({ run }) => run.kind === "busy") : [];
}

function Subagents({ session, onOpen }: { readonly session: SessionId; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	const rows = useRunning(session);
	const open = useOpenConversation();
	return rows.length === 0 ? null : (
		<div className={styles.running}>
			<p className={styles.caption}>{t("subagentsAtWork")}</p>
			{rows.map(({ conversation, name }) => (
				<button
					className={styles.agent}
					data-chief-agent={name}
					disabled={open === undefined}
					key={conversation}
					onClick={() => {
						onOpen();
						open?.(conversation);
					}}
					type="button"
				>
					<WorkingMark working />
					<span>{name}</span>
				</button>
			))}
		</div>
	);
}
