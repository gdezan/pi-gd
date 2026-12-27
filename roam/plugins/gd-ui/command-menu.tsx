// The command menu's first page: recent sessions, then the commands in groups; typing searches both at once. Pi Roam
// draws the panel, its field and every page after this one. Its command that opens the menu is answered here with this
// page; it stays Pi Roam's own with the piece off.
import {
	type MessageData,
	PI_WORKSPACE,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	type Command,
	type CommandResult,
	ForumIcon,
	useCommand,
	useLinks,
	useMessages,
	useMessageText,
	useRegistry,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	CommandGroup,
	CommandItem,
	OpenMenu,
	useCommandMenuInput,
	useCommandMenuQuery,
} from "@earendil-works/pi-roam/v1/web/commands";
import {
	appleDevice,
	bindingsOf,
	CommandMenu,
	Commands,
	commandsAt,
	KeyRules,
	keyLabel,
	useCommandsVersion,
	useRoute,
} from "@earendil-works/pi-roam/v1/web/kit";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import styles from "./command-menu.module.css";
import { RecentSessions } from "./contract.ts";
import { ClockIcon } from "./icons.tsx";
import { useShows } from "./look.tsx";
import { grouped } from "./menu-groups.ts";
import { type FoundItem, useFound } from "./menu-search.tsx";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";
import { useHidden, useListed } from "./project-lead.tsx";
import { useLimitWaits } from "./session-feeds.tsx";
import { useSessionName } from "./session-name.tsx";

const RECENT = 6;
const INFO = ["info"] as const;

const focusedNow = () => (document.activeElement === document.body ? null : document.activeElement);

/** Closes the menu if it is open, by its own Close. */
function closeMenu(): boolean {
	const close = document.querySelector<HTMLElement>("[data-command-menu] [data-command-close]");
	close?.click();
	return close !== null;
}

/** Opens the menu on this page, as a control elsewhere does; `undefined` where Pi Roam's own page stays. */
export function useOpenCommands(): (() => void) | undefined {
	const on = useShows("menu");
	const menu = useRegistry(CommandMenu);
	if (!on || menu === undefined) return undefined;
	return () => menu.open(<FirstPage focused={null} />);
}

/** What runs now for the command that opens the menu. */
const opener = () => commandsAt(null).find(({ command }) => command === OpenMenu.id)?.handler;

/** Answers the command that opens the menu, for the page's life. */
export function CommandMenuHold() {
	const on = useShows("menu");
	const version = useCommandsVersion();
	const own = useRef<ReturnType<typeof opener>>(undefined);
	const [turn, setTurn] = useState(0);
	// The newest handler of a command is the one that runs, and Pi Roam's may come after this one: then this one goes
	// and comes again.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what tells that the handlers changed
	useEffect(() => {
		if (on && own.current !== opener()) setTurn((now) => now + 1);
	}, [on, version]);
	const pi = usePi();
	if (!on) return null;
	return (
		<>
			<Handler key={turn} own={own} />
			{pi === undefined ? null : <KeepRecent pi={pi} />}
		</>
	);
}

function Handler({ own }: { readonly own: { current: ReturnType<typeof opener> } }) {
	useCommand(OpenMenu, () => (closeMenu() ? undefined : { page: <FirstPage focused={focusedNow()} /> }));
	useLayoutEffect(() => {
		own.current = opener();
	}, [own]);
	return null;
}

const NONE: readonly SelectionRow[] = [];

/** Holds the sessions, so they are there as the menu opens. */
function KeepRecent({ pi }: { readonly pi: WorkspaceId }) {
	const sessions = useSelection(RecentSessions, { workspace: pi });
	useListed(sessions.kind === "ready" ? sessions.rows : NONE);
	return null;
}

/** Pi's own id: a list takes no stand-in for it. */
function usePi(): WorkspaceId | undefined {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	return pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
}

type Offered = {
	readonly id: string;
	readonly title: string;
	readonly declaration: Command<unknown>;
	readonly run: () => CommandResult;
};

/** Handled only by this page, so that the page finds the menu's own scope, and lists what is handled beneath it. */
const Here: Command = { id: gdUiPlugin.id("menu-here"), title: messages.message("menuSearch") };

/** The commands that can run where the menu was opened. */
function useOffered(focused: Element | null, element: HTMLElement | null): readonly Offered[] {
	const declared = useRegistry(Commands);
	const version = useCommandsVersion();
	const text = useMessageText();
	useCommand(Here, () => undefined);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `version` is what tells that the handlers changed
	return useMemo(() => {
		if (element === null) return [];
		const beneath = commandsAt(element).find(({ command }) => command === Here.id)?.scope;
		if (beneath === undefined) return [];
		return commandsAt(focused, { beneath }).flatMap(({ command, handler }) => {
			const declaration = declared?.get(command)?.value;
			const shown = declaration !== undefined && declaration.args === undefined && command !== OpenMenu.id;
			if (!shown) return [];
			return [{ id: command, title: text(declaration.title), declaration, run: () => handler.run(undefined) }];
		});
	}, [element, focused, declared, version, text]);
}

function FirstPage({ focused }: { readonly focused: Element | null }) {
	const { t } = useMessages(messages);
	const query = useCommandMenuQuery().trim();
	const [element, setElement] = useState<HTMLElement | null>(null);
	const offered = useOffered(focused, element);
	const order = useRef<readonly string[]>([]);
	const [fixed, setFixed] = useState<readonly string[]>();
	useLayoutEffect(() => {
		const field = element?.closest("[data-command-menu]")?.querySelector("input");
		if (!field) return;
		field.placeholder = t("menuPlaceholder");
		const press = (event: KeyboardEvent) => {
			// This is the first page: Backspace in its empty field has nowhere to go back to.
			if (event.key === "Backspace" && field.value === "") event.stopPropagation();
			if (event.key === "ArrowDown" || event.key === "ArrowUp") setFixed(order.current);
			else if (event.key.length === 1 || event.key === "Backspace") setFixed(undefined);
		};
		field.addEventListener("keydown", press);
		return () => field.removeEventListener("keydown", press);
	}, [element, t]);
	return (
		<div className={styles.page} data-gd-menu="" ref={setElement}>
			{query === "" ? (
				<Start offered={offered} />
			) : (
				<Results fixed={fixed} offered={offered} order={order} query={query} />
			)}
		</div>
	);
}

function Start({ offered }: { readonly offered: readonly Offered[] }) {
	const recent = useShows("recent");
	const pi = usePi();
	return (
		<>
			{recent && pi !== undefined ? <Recent pi={pi} /> : null}
			{grouped(offered).map(({ group, commands }) => (
				<CommandGroup key={group} title={messages.message(group)}>
					{commands.map((each) => (
						<CommandRow each={each} key={each.id} />
					))}
				</CommandGroup>
			))}
		</>
	);
}

/** The sessions last worked in, but the one shown. */
function Recent({ pi }: { readonly pi: WorkspaceId }) {
	const route = useRoute();
	const shown = route.kind === "target" ? route.target.workspace : undefined;
	const sessions = useSelection(RecentSessions, { workspace: pi });
	const listed = useListed(sessions.kind === "ready" ? sessions.rows : NONE);
	const rows = listed.filter((row) => row.row !== shown).slice(0, RECENT);
	if (rows.length === 0) return null;
	return (
		<CommandGroup title={messages.message("menuRecent")}>
			{rows.map((row) => (
				<SessionRow key={row.row} row={row} />
			))}
		</CommandGroup>
	);
}

function SessionRow({ row }: { readonly row: SelectionRow }) {
	const links = useLinks();
	// The selection lists workspaces alone.
	const workspace = row.row as WorkspaceId;
	const session = sessionOf(workspace);
	const { place } = useSessionName(session);
	const status = markOf(row);
	return (
		<Line
			end={<TimeAgo at={row.touchedAt} />}
			lead={status === "idle" ? undefined : <Status row={row} session={session} />}
		>
			<CommandItem
				hint={place}
				icon={status === "idle" ? ForumIcon : undefined}
				onPick={() => links.open({ kind: "workspace", workspace })}
				title={row.name}
			/>
		</Line>
	);
}

export function Status({ row, session }: { readonly row: Parameters<typeof markOf>[0]; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const waits = useLimitWaits();
	const status = markOf(row);
	const wait = waits[session];
	if (status === "failed" && wait !== undefined && !wait.blocked) {
		const label = t(wait.longWait ? "longWait" : "waitingReset");
		return (
			<span
				aria-label={label}
				data-gd-sign={wait.longWait ? "long-wait" : "waiting"}
				role="img"
				style={{
					display: "inline-flex",
					color: wait.longWait
						? "var(--gd-warm, var(--semantic-color-icon-warning))"
						: "var(--gd-text-quiet, var(--semantic-color-text-secondary))",
				}}
				title={label}
			>
				<ClockIcon />
			</span>
		);
	}
	return status === "working" ? <WorkingMark working /> : <SessionMark reason={reasonOf(row)} status={status} />;
}

function CommandRow({ each }: { readonly each: Offered }) {
	return (
		<Line end={<Keys command={each.id} />}>
			<CommandItem icon={each.declaration.icon} onPick={each.run} title={each.title} />
		</Line>
	);
}

/** A choice with what stands over its two ends: a session's status before its name, a time or a key after it. */
function Line({
	lead,
	end,
	children,
}: {
	readonly lead?: ReactNode;
	readonly end?: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		<div className={styles.line}>
			{children}
			{lead === undefined ? null : <span className={styles.lead}>{lead}</span>}
			{end === undefined ? null : <span className={styles.end}>{end}</span>}
		</div>
	);
}

function Keys({ command }: { readonly command: string }) {
	const declared = useRegistry(Commands);
	const rules = useRegistry(KeyRules);
	const apple = appleDevice();
	const first = bindingsOf(declared, rules, apple).byCommand.get(command)?.[0];
	return first === undefined ? null : <kbd className={styles.keys}>{keyLabel(first.steps, apple)}</kbd>;
}

/** Where to look: the place shown, else all of Pi. */
function usePlace(): WorkspaceId | undefined {
	const route = useRoute();
	const target = route.kind === "target" || route.kind === "at" ? route.target.workspace : undefined;
	const pi = usePi();
	return target ?? pi;
}

function scoreOf(query: string, each: Offered, text: (message: MessageData) => string): number {
	const title = rankLabel(query, each.title);
	const terms = (each.declaration.searchTerms ?? []).map((term) => rankLabel(query, text(term)));
	// A title beats a search term that matches as well.
	return Math.max(title, ...terms.map((score) => score - 0.5));
}

type Row = { readonly key: string; readonly score: number; readonly row: ReactNode };

function Results({
	query,
	offered,
	order,
	fixed,
}: {
	readonly query: string;
	readonly offered: readonly Offered[];
	readonly order: { current: readonly string[] };
	readonly fixed: readonly string[] | undefined;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const { sources, items, done } = useFound(query, usePlace());
	const hidden = useHidden();
	const rows: Row[] = items
		.filter(({ target }) => !hidden(target.workspace))
		.map((item) => ({ key: item.key, score: item.score, row: <FoundRow item={item} key={item.key} /> }));
	for (const each of offered) {
		const score = scoreOf(query, each, text);
		if (score > 0) {
			const ranked = score + (each.declaration.priority ?? 0) * 0.1;
			rows.push({ key: each.id, score: ranked, row: <CommandRow each={each} key={each.id} /> });
		} else if (each.declaration.forQuery !== undefined)
			rows.push({ key: each.id, score: -1, row: <QueryRow each={each} key={each.id} query={query} /> });
	}
	// What is found late joins below the rows someone is moving through.
	const place = (key: string) => {
		const at = fixed?.indexOf(key) ?? -1;
		return at === -1 ? Number.MAX_SAFE_INTEGER : at;
	};
	rows.sort((a, b) => place(a.key) - place(b.key) || b.score - a.score);
	useLayoutEffect(() => {
		order.current = rows.map(({ key }) => key);
	});
	return (
		<>
			{sources}
			{rows.map(({ row }) => row)}
			{rows.length === 0 ? <p className={styles.nothing}>{t(done ? "menuNothing" : "menuSearching")}</p> : null}
		</>
	);
}

function FoundRow({ item }: { readonly item: FoundItem }) {
	const links = useLinks();
	return (
		<CommandItem
			hint={item.hint}
			icon={item.icon}
			onPick={() => links.open(item.target, item.to)}
			title={item.label}
		/>
	);
}

/** A command that takes what is typed, "Search messages", with it as its hint: its page then starts with it. */
function QueryRow({ each, query }: { readonly each: Offered; readonly query: string }) {
	const pick = (): CommandResult => {
		const answer = each.run();
		return typeof answer === "object" && answer !== null && "page" in answer
			? { page: <Typed query={query}>{answer.page}</Typed> }
			: answer;
	};
	return <CommandItem hint={`“${query}”`} icon={each.declaration.icon} onPick={pick} title={each.title} />;
}

/** A page that starts with `query` in its field. */
function Typed({ query, children }: { readonly query: string; readonly children: ReactNode }) {
	const { setQuery } = useCommandMenuInput();
	const typed = useRef(false);
	useEffect(() => {
		if (typed.current) return;
		typed.current = true;
		setQuery(query);
	}, [query, setQuery]);
	return children;
}
