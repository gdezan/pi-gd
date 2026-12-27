// The message box's button, an icon lit while orchestration is on, and the menu it opens to switch and set it up. The
// menu is a part of its own below the box: a phone may put the button behind its More, which unmounts it once pressed.
import { Switch } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Command,
	ErrorLine,
	Popover,
	useAction,
	useCommand,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionModelsHold, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Chosen, hasRoles, type RoleModelsChange } from "./contract.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { useOpenByCommand } from "./open-by-command.ts";
import styles from "./orchestrate.module.css";
import { useDefaults, useNext, useOrchestration } from "./page-state.ts";
import { orchestratePlugin } from "./plugin.ts";
import { RoleRows } from "./role-rows.tsx";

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
	return next === undefined ? null : <Trigger handle={handle} on={next.chosen.on} />;
}

function SessionButton({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const mode = useSessionMode(session);
	return mode === undefined ? null : <Trigger handle={handle} on={mode.chosen.on} running={mode.running.length} />;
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
			onReset={() => choose({ ...chosen, roles: {} })}
			onRoles={(change) => choose({ ...chosen, roles: { ...chosen.roles, ...change } })}
			onSwitch={(on) => choose({ ...chosen, on })}
		/>
	);
}

const SUBAGENTS = ["subagents"] as const;

/** A session's orchestration and its subagents at work, where the person is shown it. */
function useSessionMode(session: SessionId) {
	const held = useOrchestration(session);
	const agent = useSessionAgent(session, SUBAGENTS);
	const running =
		agent.kind === "ready" ? agent.held.data.subagents.rows.filter(({ run }) => run.kind === "busy") : [];
	const send = held?.can.send;
	const chosen = held?.data.chosen;
	if (chosen === undefined || chosen === null || (send === undefined && !chosen.on)) return undefined;
	return { held, send, chosen, running };
}

function InSession({ handle, session }: { readonly handle: Handle; readonly session: SessionId }) {
	const mode = useSessionMode(session);
	const action = useAction(mode?.held);
	const offered = useSessionModels(session, "own");
	if (mode === undefined) return null;
	const { send, chosen, running } = mode;
	return (
		<OrchestrationMenu
			chosen={chosen}
			error={action.error}
			handle={handle}
			models={offered}
			{...(send === undefined
				? {}
				: {
						onReset: () => void action.overlap((ctx) => send.resetRoles({}, ctx)),
						onRoles: (change) => void action.overlap((ctx) => send.setRoles(change, ctx)),
						onSwitch: (on) => void action.overlap((ctx) => send.switch({ on }, ctx)),
					})}
		>
			{(close) => <Running onOpen={close} rows={running} />}
		</OrchestrationMenu>
	);
}

type MenuProps = {
	readonly handle: Handle;
	readonly chosen: Chosen;
	readonly models: SessionModelsHold;
	readonly error?: string | undefined;
	/** Each is left out where the reader may not change it. */
	readonly onSwitch?: (on: boolean) => void;
	readonly onRoles?: (change: RoleModelsChange) => void;
	readonly onReset?: () => void;
	readonly children?: (close: () => void) => ReactNode;
};

/** The menu where orchestration is switched and the roles get their models. */
function OrchestrationMenu({ handle, chosen, models, error, onSwitch, onRoles, onReset, children }: MenuProps) {
	const { t } = useMessages(messages);
	// Held here, so the menu opens at its full height.
	const defaults = useDefaults();
	const saving = useAction(defaults);
	const popup = usePopup();
	useCommand(OpenOrchestration, useOpenByCommand(popup));
	const { on } = chosen;
	const own = hasRoles(chosen.roles);
	const edit = defaults?.can.edit;
	return (
		<Popover.Root handle={handle} popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup className={styles.panel} data-orchestrate-panel="">
						<header className={styles.head}>
							<Popover.Title className={styles.title}>{t("title")}</Popover.Title>
							<Switch.Root
								aria-label={t("title")}
								checked={on}
								data-orchestrate-switch=""
								disabled={onSwitch === undefined}
								onCheckedChange={(to) => onSwitch?.(to)}
							>
								<Switch.Thumb />
							</Switch.Root>
						</header>
						{on ? children?.(() => popup.onOpenChange(false)) : null}
						{defaults === undefined ? null : (
							<>
								<RoleRows
									models={models}
									onChange={onRoles}
									roles={{ ...defaults.data.roles, ...chosen.roles }}
								/>
								<footer className={styles.foot}>
									<button
										className={styles.act}
										data-orchestrate-save=""
										disabled={!own || edit === undefined || onReset === undefined || saving.pending}
										onClick={async () => {
											const saved = await saving.run((ctx) => edit!.setRoles(chosen.roles, ctx));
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
}: {
	readonly handle: Handle;
	readonly on: boolean;
	readonly running?: number;
}) {
	const { t } = useMessages(messages);
	const label = !on ? t("off") : running === 0 ? t("on") : t("onWith", running);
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

/** The subagents at work. */
function Running({ rows, onOpen }: { readonly rows: readonly SubagentRow[]; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	return (
		<div className={styles.running}>
			{rows.map(({ conversation, name }) => (
				<button
					aria-label={t("openAgent", name)}
					className={styles.agent}
					data-orchestrate-agent={name}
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
