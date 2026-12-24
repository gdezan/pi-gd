// The message box's button: an icon, lit while orchestration is on, that opens the menu to switch and set it up.
import { Switch } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Command,
	ErrorLine,
	Popover,
	useAction,
	useCommand,
	useMessages,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type ModelPickerProps, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { type ComposerButtonProps, useOpenConversation, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Chosen, RoleModelsChange } from "./contract.ts";
import { OrchestrateIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./orchestrate.module.css";
import { ForNextSession, hasRoles, isNew, NOTHING_CHOSEN, useDefaults, useOrchestration } from "./page-state.ts";
import { orchestratePlugin } from "./plugin.ts";
import { RoleRows } from "./role-rows.tsx";

export const OpenOrchestration: Command = {
	id: orchestratePlugin.id("open"),
	title: messages.message("orchestrate"),
	icon: OrchestrateIcon,
};

export function Orchestrate({ where }: ComposerButtonProps) {
	return (
		<Beside>
			{where.session === undefined ? (
				<BeforeSession workspace={where.workspace} />
			) : (
				<InSession key={where.session} session={where.session} />
			)}
		</Beside>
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

/** On the start screen, what is chosen waits for the session that is started next. */
function BeforeSession({ workspace }: { readonly workspace: WorkspaceId }) {
	const [next, choose] = usePageSlot(ForNextSession);
	const offered = useSessionModels(workspace, "new");
	return (
		<OrchestrationMenu
			chosen={next}
			models={offered.kind === "ready" ? offered.rows : undefined}
			onReset={() => choose({ ...next, roles: {} })}
			onRoles={(change) => choose({ ...next, roles: { ...next.roles, ...change } })}
			onSwitch={(on) => choose({ ...next, on })}
		/>
	);
}

const SUBAGENTS = ["subagents"] as const;

function InSession({ session }: { readonly session: SessionId }) {
	const held = useOrchestration(session);
	const action = useAction(held);
	const offered = useSessionModels(session, "own");
	const agent = useSessionAgent(session, SUBAGENTS);
	const [next, setNext] = usePageSlot(ForNextSession);
	const running =
		agent.kind === "ready" ? agent.held.data.subagents.rows.filter(({ run }) => run.kind === "busy") : [];
	const send = held?.can.send;
	const chosen = held?.data.chosen;
	const takeOver = useEffectEvent(() => {
		setNext(NOTHING_CHOSEN);
		void action.overlap(async (ctx) => {
			if (hasRoles(next.roles)) await send!.setRoles(next.roles, ctx);
			if (next.on) await send!.switch({ on: true }, ctx);
		});
	});
	const mine = (next.on || hasRoles(next.roles)) && send !== undefined && isNew(session);
	useEffect(() => {
		if (mine) takeOver();
	}, [mine]);
	if (chosen === undefined || chosen === null || (send === undefined && !chosen.on)) return null;
	return (
		<OrchestrationMenu
			chosen={chosen}
			error={action.error}
			models={offered.kind === "ready" ? offered.rows : undefined}
			running={running.length}
			{...(send === undefined
				? {}
				: {
						onReset: () => void action.overlap((ctx) => send.resetRoles({}, ctx)),
						onRoles: (change) => void action.overlap((ctx) => send.setRoles(change, ctx)),
						onSwitch: (on) => void action.overlap((ctx) => send.switch({ on }, ctx)),
					})}
		>
			{(close) => <Running onOpen={close} rows={running} session={session} />}
		</OrchestrationMenu>
	);
}

type MenuProps = {
	readonly chosen: Chosen;
	readonly models: ModelPickerProps["models"];
	readonly running?: number;
	readonly error?: string | undefined;
	/** Each is left out where the reader may not change it. */
	readonly onSwitch?: (on: boolean) => void;
	readonly onRoles?: (change: RoleModelsChange) => void;
	readonly onReset?: () => void;
	readonly children?: (close: () => void) => ReactNode;
};

/** The icon and its menu, where orchestration is switched and the roles get their models. */
function OrchestrationMenu({ chosen, models, running = 0, error, onSwitch, onRoles, onReset, children }: MenuProps) {
	const { t } = useMessages(messages);
	// Held here, so the menu opens at its full height.
	const defaults = useDefaults();
	const saving = useAction(defaults);
	const popup = usePopup();
	useCommand(OpenOrchestration, () => popup.onOpenChange(true));
	const { on } = chosen;
	const label = !on ? t("off") : running === 0 ? t("on") : t("onWith", running);
	const own = hasRoles(chosen.roles);
	const edit = defaults?.can.edit;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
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

/** The subagents at work, and Pi Roam's own list of them all. */
function Running({
	rows,
	session,
	onOpen,
}: {
	readonly rows: readonly SubagentRow[];
	readonly session: SessionId;
	readonly onOpen: () => void;
}) {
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
			<SubagentsBar session={session} />
		</div>
	);
}
