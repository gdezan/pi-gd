import { IconButton, Tabs } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CloseIcon,
	ContextMenu,
	useMessages,
	useNarrowViewport,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	type PaneId,
	PaneTab,
	type PaneTabBarProps,
	PaneTabMenu,
	type PaneTabModel,
	type PaneTabProps,
} from "@earendil-works/pi-roam/v1/web/layout";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, type ReactNode, useRef } from "react";
import { ChangesButton, useChangesView, useRepository } from "./changes-button.tsx";
import { useSheetEntrance } from "./entrance.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import { useSessionAround, useSessionName } from "./session-name.tsx";
import { SessionTitle } from "./session-title.tsx";
import styles from "./view-tabs.module.css";

export const CHAT = "transcript" as PaneId;
const MIDDLE_BUTTON = 1;

/** A sheet's head: its views as tabs, or the session's own name for the chat alone, then the tools. */
export function ViewTabs(props: PaneTabBarProps) {
	const { band, tabs, focused } = props;
	const probe = useRef<HTMLSpanElement>(null);
	const session = useSessionAround(probe);
	useSheetEntrance(probe);
	const chat = tabs.some((tab) => tab.pane === CHAT);
	return (
		<div
			{...band}
			className={styles.band}
			data-focused={focused ? "" : undefined}
			data-pane-solo={tabs.length === 1 ? tabs[0]?.pane : undefined}
		>
			<span hidden ref={probe} />
			{session !== undefined && chat ? <ChatHead {...props} session={session} /> : <Head {...props} />}
		</div>
	);
}

function ChatHead(props: PaneTabBarProps & { readonly session: SessionId }) {
	const { session, tabs } = props;
	const { repository, changes } = useHeadChanges(session);
	const title =
		tabs.length === 1 && tabs[0] !== undefined ? (
			<span {...tabs[0].mark} className={styles.crumbs}>
				<SessionTitle branch={repository?.branch} fallback={tabs[0].title} session={session} />
			</span>
		) : undefined;
	const facts = (
		<>
			{changes}
			<HeaderParts session={session} />
		</>
	);
	return <Head {...props} facts={facts} title={title} />;
}

/** The session's repository, and the button for its changes where there is something to see. */
export function useHeadChanges(session: SessionId) {
	const { open, offered } = useChangesView();
	const repository = useRepository(session, offered);
	const touched = repository !== undefined && repository.added + repository.removed > 0;
	const shown = useShows("changes") && repository !== undefined && (touched || open);
	return { repository, changes: shown ? <ChangesButton repository={repository} /> : undefined };
}

const MAIN = ["main"] as const;

/** What other plugins add to a session's header, which Pi Roam's own Coding screen has no place for. */
export function HeaderParts({ session }: { readonly session: SessionId }) {
	const agent = useSessionAgent(session, MAIN);
	const conversation = agent.kind === "ready" ? agent.held.data.main : null;
	const parts = useRegistry(SessionParts);
	if (conversation === null) return null;
	return parts?.map((entry) =>
		entry.slot === "header" ? (
			<entry.component conversation={conversation} key={entry.part} session={session} />
		) : null,
	);
}

export function Head({
	tabs,
	insertBefore,
	end,
	actions,
	title,
	facts,
	listed = tabs,
}: Omit<PaneTabBarProps, "band" | "focused"> & {
	readonly title?: ReactNode;
	readonly facts?: ReactNode;
	/** The tabs of the menu, where the strip leaves some out. */
	readonly listed?: readonly PaneTabModel[];
}) {
	const { t } = useMessages(messages);
	const strip = useRef<HTMLDivElement>(null);
	const addView = useShows("addView");
	const active = listed.find((tab) => tab.active);
	const insert = <span className={styles.insert} data-pane-insert="" />;
	return (
		<>
			{title === undefined ? (
				<Tabs.Root className={styles.tabs} value={active?.pane ?? null}>
					<div className={styles.strip} data-strip="" ref={strip}>
						<Tabs.List aria-label={t("views")} className={styles.list}>
							{tabs.map((tab, index) => (
								<Fragment key={tab.pane}>
									{insertBefore === tab.pane ? insert : null}
									<PaneTab actions={actions} index={index} tab={tab} tabs={tabs} />
								</Fragment>
							))}
							{insertBefore === null ? insert : null}
						</Tabs.List>
					</div>
				</Tabs.Root>
			) : (
				<div className={styles.tabs}>
					{insertBefore !== undefined && insertBefore !== null ? insert : null}
					{title}
					{insertBefore === null ? insert : null}
				</div>
			)}
			<div className={styles.tools}>
				{facts}
				{!addView || end === undefined || end === null ? null : <span data-pane-group-end="">{end}</span>}
				{active === undefined ? null : (
					<PaneTabMenu
						onClose={actions.close}
						onShow={(pane) => {
							strip.current
								?.querySelector(`[data-pane-tab="${CSS.escape(pane)}"]`)
								?.scrollIntoView({ block: "nearest", inline: "nearest" });
							actions.show(pane);
						}}
						shown={active.pane}
						tabs={listed}
					/>
				)}
			</div>
		</>
	);
}

/** One view's tab; the chat's, beside others, is the session's own name. */
export function ViewTab({ tab, index, tabs, actions }: PaneTabProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	// A phone's bar names the session over its views.
	const narrow = useNarrowViewport();
	const { pane, icon: Icon } = tab;
	return (
		<ContextMenu.Root popup={popup}>
			<ContextMenu.Trigger
				render={
					<span
						{...tab.mark}
						className={styles.tab}
						data-active={tab.active ? "" : undefined}
						data-pane-pending={tab.pending ? "" : undefined}
					/>
				}
			>
				<Tabs.Tab
					className={styles.tabButton}
					onAuxClick={(event) => {
						if (event.button === MIDDLE_BUTTON && tab.closable) actions.close([pane]);
					}}
					onClick={() => actions.show(pane)}
					onDoubleClick={() => {
						if (tab.pending) actions.keep(pane);
					}}
					onPointerDown={(event) => actions.drag(pane, event)}
					value={pane}
				>
					{Icon === undefined ? null : (
						<span aria-hidden="true" className={styles.icon}>
							<Icon />
						</span>
					)}
					{pane === CHAT && !narrow ? (
						<ChatTitle fallback={tab.title} />
					) : (
						<span className={styles.title} data-pane-title="">
							{tab.title}
						</span>
					)}
					{tab.unseen ? <span className={styles.hidden}>{t("newView")}</span> : null}
				</Tabs.Tab>
				{tab.closable || tab.unseen ? (
					<span className={styles.trail}>
						{tab.unseen ? <span aria-hidden="true" className={styles.unseen} data-pane-unseen={pane} /> : null}
						{tab.closable ? (
							<IconButton
								aria-label={t("close", tab.title)}
								className={styles.close}
								data-pane-close={pane}
								density="compact"
								hierarchy="tertiary"
								onClick={() => actions.close([pane])}
							>
								<CloseIcon />
							</IconButton>
						) : null}
					</span>
				) : null}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup data-pane-menu={pane}>
						{closeChoices(index, tabs).map(({ label, panes }) => (
							<ContextMenu.Item disabled={panes.length === 0} key={label} onClick={() => actions.close(panes)}>
								{t(label)}
							</ContextMenu.Item>
						))}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

function ChatTitle({ fallback }: { readonly fallback: string }) {
	const title = useRef<HTMLSpanElement>(null);
	const { name = fallback } = useSessionName(useSessionAround(title));
	return (
		<span className={styles.title} data-pane-title="" ref={title}>
			{name}
		</span>
	);
}

function closeChoices(index: number, tabs: readonly PaneTabModel[]) {
	const closable = (some: readonly PaneTabModel[]) => some.filter((tab) => tab.closable).map((tab) => tab.pane);
	const own = { label: "closeTab", panes: closable(tabs.slice(index, index + 1)) } as const;
	if (tabs.length === 1) return [own];
	return [
		own,
		{ label: "closeOthers", panes: closable(tabs.filter((_, at) => at !== index)) },
		{ label: "closeRight", panes: closable(tabs.slice(index + 1)) },
		{ label: "closeAll", panes: closable(tabs) },
	] as const;
}
