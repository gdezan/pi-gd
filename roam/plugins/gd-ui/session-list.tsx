// The sidebar's sessions by activity: what waits for you, the pinned ones, then every project with its busiest sessions
// and one line for the quiet and the snoozed ones. Archive stays Pi Roam's own, after it; so does the whole list while it
// shows all things.
import { type Context, Pi, type SelectionRow, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArchiveIcon,
	createPortal,
	ErrorLine,
	KeyboardArrowDownIcon,
	useMessages,
	useNames,
	useNarrowViewport,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { type HeldLevel, type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type MouseEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { cell, put } from "./cell.ts";
import { PINNED, PinnedSessions, RecentSessions } from "./contract.ts";
import { CloneSign, needsSight } from "./folders/clone-body.tsx";
import { CloneRows } from "./folders/clone-row.tsx";
import type { Clone } from "./folders/contract.ts";
import { useFolders as useProjectFolders } from "./folders/use-folders.tsx";
import { ArrowForwardIcon } from "./icons.tsx";
import { useKeptScroll } from "./kept-scroll.ts";
import { useTouch } from "./layout.ts";
import { snoozing } from "./look.tsx";
import { ProjectBadge, ProjectMachines, SessionBadge, SpreadFeed } from "./machine-badge.tsx";
import { SharedFiles } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";
import { ProjectColumns } from "./project-columns.tsx";
import { ProjectHead, useProjectLink } from "./project-head.tsx";
import { ProjectQuickButtons, useIsLed, useLead, useListed, useUnlisted, useWaitingLeads } from "./project-lead.tsx";
import { howOf, leaving, leftFrom, type SessionActs, settle, useSessionActs, useShown } from "./session-acts.ts";
import {
	AsksFeed,
	asks,
	checkoutsAt,
	FoldersFeed,
	listed,
	MachinesFeed,
	useLimitWaits,
	useNow,
} from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { RowButton, type Session, SessionItem, type SessionRowOf, StandingSign, sessionModel } from "./session-row.tsx";
import { useSlides } from "./slides.ts";
import { calls, type Facts, hasSign, RANK, type Standing, standingOf } from "./standing.ts";

type SectionProps = { readonly root: WorkspaceId; readonly model: RailModel };

const useDrawn = (model: RailModel) => model.thingsShown !== "all";

const FOLDED = "gdezan.gd-ui.folded";
/** The screen of the sidebar's lists. By default each navigation would read them anew, and they would blink. */
const PAGE = "pi.page";
const folded = cell<ReadonlySet<string>>(rememberedFolds());
/** The lines of quiet sessions that are open, by their part of the list. */
const shelves = cell<ReadonlyMap<string, true>>(new Map());

function rememberedFolds(): ReadonlySet<string> {
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? "[]");
		return new Set(Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : []);
	} catch {
		return new Set();
	}
}

function fold(place: string, open: boolean): void {
	const next = new Set(folded.now());
	if (open) next.delete(place);
	else next.add(place);
	put(shelves, place, undefined);
	folded.set(next);
	try {
		localStorage.setItem(FOLDED, JSON.stringify([...next]));
	} catch {
		// Storage refused: the folds last as long as the page.
	}
}

/** How long a project that unfolds may take to draw its lead's outline. */
const OUTLINE_MS = 2000;

/** Shows the `nth` of what waits in the outline of a project's lead, and opens it there. */
function showWaiting(place: string, nth: number): void {
	if (folded.now().has(place)) fold(place, true);
	const until = performance.now() + OUTLINE_MS;
	const look = () => {
		const rows = document.querySelectorAll<HTMLElement>(`[data-gd-project="${place}"] [data-gd-waits]`);
		const row = rows[nth];
		if (row === undefined) {
			if (performance.now() < until) requestAnimationFrame(look);
			return;
		}
		row.scrollIntoView({ block: "center" });
		const way = row.matches("a, button") ? row : row.querySelector<HTMLElement>("a, button");
		if (way?.ariaExpanded !== "true") way?.click();
	};
	look();
}

/** How a session stands now, as everything the page knows of it tells. */
export function useStandingOf(): (id: string, facts: Facts) => Standing {
	const open = asks.use();
	const { snoozes } = snoozing.use();
	const waits = useLimitWaits();
	const now = useNow();
	return useMemo(
		() => (id, facts) => standingOf(facts, open.get(id), snoozes[id], now, waits[id]),
		[open, snoozes, waits, now],
	);
}

/** How much waits for you, for the head of a finger's list (rail-top.tsx), and what shows the next of it. */
export const needYou = cell<{ readonly count: number; readonly next: () => void } | undefined>(undefined);

/** How many sessions wait for you, wherever they are; a press opens them one after another. */
export function NeedYou({ root, model }: SectionProps) {
	return useDrawn(model) ? <Waiting root={root} /> : null;
}

function Waiting({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const list = useRef<HTMLElement>(null);
	const acts = useSessionActs(list);
	const shown = useShown();
	const standing = useStandingOf();
	const gone = leaving.use();
	const touch = useTouch();
	const phone = useNarrowViewport();
	const sessions = useSelection(RecentSessions, { workspace: root, screen: PAGE });
	const rows = useListed(sessions.kind === "ready" ? sessions.rows : NONE);
	const waiting = rows.filter((row) => !gone.has(row.row) && calls(standing(row.row, row)));
	const others = waiting.filter(({ row }) => row !== shown);
	const count = waiting.length;
	const after = waiting[(waiting.findIndex(({ row }) => row === shown) + 1) % count]?.row as WorkspaceId | undefined;
	const { show } = acts;
	const next = () => {
		if (after !== undefined) show(after);
	};
	const leads = useWaitingLeads();
	// Each stop with how many its project's lead has, `of`.
	const stops = [
		...waiting.map(({ row }) => ({ key: row, of: 1, go: () => show(row as WorkspaceId) })),
		...leads.flatMap(([place, of]) =>
			Array.from({ length: of }, (_, nth) => ({ key: `${place} ${nth}`, of, go: () => showWaiting(place, nth) })),
		),
	];
	const last = useRef({ key: "", of: 0 });
	const walk = useRef(() => {});
	walk.current = () => {
		const indexOf = (key: string | undefined) => stops.findIndex((stop) => stop.key === key);
		const at = indexOf(last.current.key);
		// One that was answered has left its place to the one after it.
		const stop =
			at >= 0 && stops[at]!.of < last.current.of
				? stops[at]!
				: stops[((at < 0 ? indexOf(shown) : at) + 1) % stops.length]!;
		last.current = stop;
		stop.go();
	};
	const total = stops.length;
	useLayoutEffect(() => {
		if (!touch || total === 0) return;
		needYou.set({ count: total, next: () => walk.current() });
		return () => needYou.set(undefined);
	}, [touch, total]);
	return (
		<>
			<AsksFeed />
			{phone && others.length > 0 ? (
				<TitleBarItem id={gdUiPlugin.id("waiting")}>
					<button
						aria-label={t("needYou", others.length)}
						className={styles.waiting}
						data-gd-waiting={others.length}
						onClick={next}
						type="button"
					>
						<span>{others.length}</span>
					</button>
				</TitleBarItem>
			) : null}
			{touch || count === 0 ? null : (
				<button className={styles.needYou} data-gd-need-you={count} onClick={next} type="button">
					{t("needYou", count)}
					<ArrowForwardIcon />
				</button>
			)}
		</>
	);
}

export function SessionList({ root, model }: SectionProps) {
	return useDrawn(model) ? <Projects model={model} root={root} /> : null;
}

const NO_ROWS: readonly RailRow[] = [];

/**
 * Pi Roam keeps the previous page mounted until it resolves a row's arrival address. `follow` keeps the name of the
 * session whose link is pressed: its row may leave the list meanwhile.
 */
function useOpeningSession() {
	const route = useRoute();
	const to = route.kind === "at" && route.target.kind === "workspace" ? route.target.workspace : undefined;
	const [pressed, setPressed] = useState<{ readonly id: string; readonly name: string }>();
	useEffect(() => setPressed((kept) => (kept?.id === to ? kept : undefined)), [to]);
	const follow = (event: MouseEvent) => {
		// The presses the page does not follow either.
		if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		const row = (event.target as Element).closest("a[href]")?.closest<HTMLElement>("[data-gd-session]");
		if (!row) return;
		setPressed({ id: row.dataset.gdSession!, name: row.querySelector("[data-coding-row-name]")!.textContent! });
	};
	const main = document.querySelector("[data-coding-app] > main");
	const shown = main?.firstElementChild?.getAttribute("data-coding-session");
	const opening = main && pressed && pressed.id === to && shown !== to ? { ...pressed, main } : undefined;
	return { opening, follow };
}

function Projects({ root, model }: SectionProps) {
	const { t } = useMessages(messages);
	const list = useRef<HTMLElement>(null);
	const acts = useSessionActs(list);
	const answer = model.source.useLevel(root, model.rootPath);
	const level = answer.kind === "ready" ? answer.value : undefined;
	const { sessions, places } = level === undefined ? { sessions: NO_ROWS, places: NO_ROWS } : model.level(level);
	const recent = useSelection(RecentSessions, { workspace: root, screen: PAGE });
	const rows = useListed(recent.kind === "ready" ? recent.rows : NONE);
	const pins = useSelection(PinnedSessions, { workspace: root, screen: PAGE });
	const pinned = useListed(pins.kind === "ready" ? pins.rows : NONE);
	const { opening, follow } = useOpeningSession();
	const drawn = useMemo(() => sessionModel(model, opening?.id), [model, opening?.id]);
	useWakeOnUse(rows, pinned, acts);
	useLayoutEffect(() => {
		listed.set(true);
		return () => listed.set(false);
	}, []);
	useSlides(list);
	const touch = useTouch();
	useKeptScroll(list, touch);
	const shared = { acts, drawn, model, recent: rows };
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link inside clicks it.
		<nav aria-label={t("sessions")} className={styles.list} data-gd-sessions="" onClick={follow} ref={list}>
			{opening &&
				createPortal(
					<output className={styles.opening}>
						<WorkingMark working />
						<span data-selectable="">{opening.name}</span>
					</output>,
					opening.main,
				)}
			<MachinesFeed root={root} />
			{touch ? <SpreadFeed place={root} sessions={sessions.map(({ workspace }) => workspace as SessionId)} /> : null}
			<ErrorLine text={acts.error} />
			{pins.kind !== "ready" || pinned.length === 0 ? null : (
				<Pinned {...shared} more={pins.moreAfter ? pins.more : undefined} pinned={pinned} />
			)}
			{level === undefined || sessions.length === 0 ? null : (
				<Rows {...shared} place={root} rows={sessions as readonly SessionRowOf[]} />
			)}
			<Places {...shared} places={places} top />
		</nav>
	);
}

const NONE: readonly SelectionRow[] = [];

type Shared = {
	readonly acts: SessionActs;
	readonly model: RailModel;
	/** The model a session's row is drawn over. */
	readonly drawn: RailModel;
	/** The sessions last worked in, of every project. */
	readonly recent: readonly SelectionRow[];
};

/** Places in alphabetical order, as Pi Roam lists them; sessions still sort inside each place. */
function Places({
	places,
	top = false,
	...shared
}: Shared & { readonly places: readonly RailRow[]; readonly top?: boolean }) {
	const touch = useTouch();
	if (places.length === 0) return null;
	if (touch) {
		const rows = new Map(places.flatMap((row) => (row.kind === "workspace" ? [[row.workspace as string, row]] : [])));
		return (
			<ProjectColumns ids={[...rows.keys()]} top={top}>
				{(id) => <Project {...shared} row={rows.get(id)!} />}
			</ProjectColumns>
		);
	}
	return (
		<ul className={styles.places}>
			{places.map((row) =>
				row.kind === "workspace" ? <Project {...shared} key={row.workspace} row={row} /> : null,
			)}
		</ul>
	);
}

/** A person who goes on with a snoozed session, or has seen one that came back, is done with its snooze. */
function useWakeOnUse(recent: readonly SelectionRow[], pinned: readonly SelectionRow[], acts: SessionActs): void {
	const shown = useShown();
	const { snoozes } = snoozing.use();
	const now = useNow();
	const facts = [...recent, ...pinned].find(({ row }) => row === shown);
	const working = facts?.attention === "working";
	const seen = useRef({ shown, working });
	const until = shown === undefined ? undefined : snoozes[shown]?.until;
	const wentOn = seen.current.shown === shown && working && !seen.current.working;
	const done = until !== undefined && (until <= now || wentOn);
	useEffect(() => {
		seen.current = { shown, working };
		if (done && shown !== undefined) acts.wake(shown);
	}, [done, shown, working, acts]);
}

const NOTHING = [] as const;

function ProjectRow({ model, row }: { readonly model: RailModel; readonly row: SessionRowOf }) {
	const marked = useMemo<RailModel>(
		() => ({ ...model, look: (row) => ({ ...model.look(row), mark: ProjectBadge }) }),
		[model],
	);
	return <RailRowView model={marked} row={row} />;
}

function Project({ row, ...shared }: Shared & { readonly row: SessionRowOf }) {
	const { model, acts, recent } = shared;
	const place = row.workspace;
	const present = row.presence.kind === "present";
	const open = !folded.use().has(place) || !present;
	const touch = useTouch();
	const lead = useLead(touch ? place : undefined);
	const led = useIsLed(place) && present && !touch;
	const standing = useStandingOf();
	const gone = leaving.use();
	const folders = useProjectFolders(place);
	const clones = folders?.clones.filter(needsSight) ?? [];
	const head = useMemo<RailModel>(
		() => ({
			...model,
			toggle: fold,
			state: { ...model.state, useOpening: (at) => (folded.use().has(at) ? "folded" : "person") },
		}),
		[model],
	);
	const signs = open
		? []
		: recent
				.filter((each) => each.parent === place && !gone.has(each.row))
				.flatMap((each) => {
					const stands = standing(each.row, each);
					return hasSign(stands) ? [{ id: each.row as WorkspaceId, standing: stands, row: rowOf(each) }] : [];
				});
	const signed = <Signs clones={open ? NOTHING : clones} of={signs} />;
	const level = open ? (
		<Level {...shared} row={row}>
			{folders !== undefined ? <CloneRows folders={folders} /> : null}
		</Level>
	) : null;
	if (touch)
		return (
			<>
				<SpreadFeed place={place} sessions={folders?.sessions ?? NOTHING} />
				<ProjectHead
					folded={{
						needs: signs.filter((each) => calls(each.standing)).length + (lead?.waiting ?? 0),
						works: lead?.working === true || signs.some((each) => each.standing === "working"),
						unread: signs.some((each) => each.standing === "unread"),
					}}
					lead={lead}
					model={model}
					onFold={() => fold(place, !open)}
					open={open}
					row={row}
					startAt={acts.startAt(place)}
					signs={
						<>
							{open ? null : clones.map((clone) => <CloneSign clone={clone} key={clone.id} />)}
							<SharedIn place={place} />
						</>
					}
				/>
				{level}
			</>
		);
	return (
		<li className={styles.project} data-gd-led={led ? "" : undefined} data-gd-project={place}>
			<ProjectMachines value={folders}>
				{led ? (
					<LeadHead acts={acts} model={model} open={open} row={row}>
						{signed}
					</LeadHead>
				) : (
					<div
						className={styles.head}
						data-coding-item={place}
						data-coding-item-of="place"
						data-gd-slides={`place ${place}`}
						onClickCapture={(event) => {
							const link = (event.target as Element).closest(`a[data-coding-row="${place}"]`);
							const newTab = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
							if (link === null || newTab || !present) return;
							event.preventDefault();
							event.stopPropagation();
							fold(place, !open);
						}}
					>
						<ProjectRow model={head} row={row} />
						{signed}
						{present ? <ProjectEnd acts={acts} name={row.name} place={place} /> : null}
					</div>
				)}
			</ProjectMachines>
			{level}
		</li>
	);
}

export const rowOf = ({
	row,
	kind,
	name,
	parent,
	touchedAt,
	attention,
	summary,
	marks,
}: SelectionRow): SessionRowOf => ({
	kind: "workspace",
	workspace: row as WorkspaceId,
	workspaceKind: kind,
	name,
	path: [parent, row as WorkspaceId],
	presence: { kind: "present", touchedAt, attention, summary, marks },
	access: undefined,
});

type EndProps = { readonly place: WorkspaceId; readonly name: string; readonly acts: SessionActs };

/** After a project's name: what its copies both changed, and a new session. */
function ProjectEnd(props: EndProps) {
	return (
		<span className={styles.end}>
			<span className={styles.add}>
				<ProjectQuickButtons buttonClass={styles.button} place={props.place} />
				<NewIn {...props} />
			</span>
			<SharedIn place={props.place} />
		</span>
	);
}

function NewIn({ place, name, acts }: EndProps) {
	const { t } = useMessages(messages);
	const label = t("newSessionIn", name);
	return (
		<a aria-label={label} className={styles.button} data-gd-new-in="" href={acts.startAt(place)} title={label}>
			<AddIcon />
		</a>
	);
}

function SharedIn({ place }: { readonly place: WorkspaceId }) {
	return <SharedFiles copies={checkoutsAt.use().get(place) ?? []} />;
}

/** The name of a project that has a lead, as the way to the lead's page: Pi Roam's own row, for its link and its menu. */
function LeadHead({
	row,
	model,
	open,
	acts,
	children,
}: Pick<Shared, "acts" | "model"> & {
	readonly row: SessionRowOf;
	readonly open: boolean;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const place = row.workspace;
	const lead = useLead(place);
	const { head, own, preview } = useProjectLink(model, place, lead);
	return (
		<div
			className={`${styles.head} ${styles.led}`}
			data-gd-lead-unread={lead?.unread ? "" : undefined}
			data-coding-item={place}
			data-coding-item-of="place"
			data-gd-slides={`place ${place}`}
			ref={head}
		>
			<ProjectRow model={own} row={row} />
			{preview}
			{children}
			<SharedIn place={place} />
			<span className={styles.leadActs}>
				<ProjectQuickButtons buttonClass={styles.button} place={place} />
				<NewIn acts={acts} name={row.name} place={place} />
				<RowButton
					aria-expanded={open}
					className={`${styles.button} ${styles.leadFold}`}
					data-gd-lead-fold=""
					label={t(open ? "hideSessions" : "showSessions", row.name)}
					onClick={() => fold(place, !open)}
				>
					<KeyboardArrowDownIcon />
				</RowButton>
			</span>
		</div>
	);
}

/** The lead's threads, clones, documents, ordinary sessions and nested places, in that order. */
function Level({ row, children, ...shared }: Shared & { readonly row: SessionRowOf; readonly children: ReactNode }) {
	const { model } = shared;
	const answer = model.source.useLevel(row.workspace, row.path);
	if (answer.kind !== "ready")
		return (
			<>
				{children}
				{answer.kind === "failed" ? <ErrorLine text={answer.error} /> : null}
			</>
		);
	const { sessions, places } = model.level(answer.value);
	return (
		<>
			<Rows {...shared} place={row.workspace} rows={sessions as readonly SessionRowOf[]}>
				{children}
				{answer.value.present && model.thingsShown === "content" ? (
					<Content held={answer.value} model={model} />
				) : null}
			</Rows>
			{places.length === 0 ? null : (
				<div className={styles.nested}>
					<Places {...shared} places={places} />
				</div>
			)}
		</>
	);
}

function Content({ held, model }: { readonly held: HeldLevel; readonly model: RailModel }) {
	const place = held.path.at(-1)!;
	const things = model.things(place, held.path, model.source.useThings(place), model.source.useGrouping());
	const target = useLead(place)?.target;
	if (things.kind !== "ready") return null;
	const content =
		target?.kind === "thing" && target.workspace === place
			? things.content.filter((row) => row.thing !== target.thing)
			: things.content;
	if (content.length === 0) return null;
	return (
		<ul className={styles.rows}>
			{content.map((row) => (
				<li data-coding-item={row.thing} data-coding-item-of="thing" data-gd-slides={row.thing} key={row.thing}>
					<RailRowView model={model} row={row} />
				</li>
			))}
		</ul>
	);
}

/** Where a session is in its part of the list: by what it needs, then the newest first. */
type Place = { readonly rank: number; readonly at: number };

const isPinned = ({ presence }: SessionRowOf) => presence.kind === "present" && presence.marks[PINNED] === true;

/** The sessions of one part of the list, `from`, by what they need; those on their way out left out. */
function useSorted(rows: readonly SessionRowOf[], from: string) {
	const shown = useShown();
	const standing = useStandingOf();
	const gone = leaving.use();
	const { snoozes } = snoozing.use();
	// The session shown keeps its place while it is: opening one reads it, and it would jump from under the pointer.
	const kept = useRef<Place & { readonly id: string }>(undefined);
	const last = useRef<ReadonlyMap<string, Place>>(new Map());
	useLayoutEffect(() => {
		const here = new Set<string>(rows.map(({ workspace }) => workspace));
		const now = Date.now();
		settle(
			[...leaving.now()].filter(
				(id) => leftFrom.get(id) === from && (!here.has(id) || (snoozes[id]?.until ?? 0) > now),
			),
		);
	}, [rows, from, snoozes]);

	const sessions: Session[] = rows.flatMap((row) => {
		const { workspace: id, name, path, presence: facts } = row;
		if (facts.kind !== "present" || gone.has(id)) return [];
		return [{ id, name, place: path.at(-2)!, from, row, facts, standing: standing(id, facts) }];
	});
	const placeOf = ({ id, facts, standing: stands }: Session): Place => {
		// One that is back from a snooze came back at its end.
		const own = { rank: RANK[stands], at: stands === "woke" ? (snoozes[id]?.until ?? 0) : facts.touchedAt };
		if (id !== shown || stands === "snoozed" || stands === "working" || stands === "waiting") {
			if (id === shown && kept.current?.id === id) kept.current = undefined;
			return own;
		}
		const before = kept.current?.id === id ? kept.current : (last.current.get(id) ?? own);
		kept.current = {
			id,
			rank: Math.min(before.rank, own.rank, RANK.recent),
			at: before.rank <= own.rank ? Math.max(before.at, own.at) : own.at,
		};
		return kept.current;
	};
	const placed = sessions.map((session) => ({ session, ...placeOf(session) }));
	useLayoutEffect(() => {
		last.current = new Map(placed.map(({ session, rank, at }) => [session.id, { rank, at }]));
	});
	const part = (first: Standing, end: Standing) =>
		placed
			.filter(({ rank }) => rank >= RANK[first] && rank <= RANK[end])
			.sort((a, b) => a.rank - b.rank || b.at - a.at)
			.map(({ session }) => session);
	return {
		sessions,
		busy: part("asks", "working"),
		quiet: part("quiet", "quiet"),
		snoozed: part("snoozed", "snoozed").sort((a, b) => (snoozes[a.id]?.until ?? 0) - (snoozes[b.id]?.until ?? 0)),
	};
}

/** The line that holds the sessions out of the way, and `children`, which it opens. */
function Shelf({
	of,
	words,
	act,
	children,
}: {
	readonly of: string;
	readonly words: readonly string[];
	readonly act?: ReactNode;
	readonly children: (open: boolean) => ReactNode;
}) {
	const open = shelves.use().has(of);
	const setOpen = (to: boolean) => put(shelves, of, to || undefined);
	return (
		<>
			{words.length === 0 ? null : (
				<li className={styles.shelf} data-gd-shelf={of} data-gd-slides={`shelf ${of}`}>
					<button aria-expanded={open} className={styles.shelfFold} onClick={() => setOpen(!open)} type="button">
						{words.join(", ")}
						<KeyboardArrowDownIcon />
					</button>
					{act === undefined ? null : <span className={styles.acts}>{act}</span>}
				</li>
			)}
			{children(open)}
		</>
	);
}

const PINS = "pinned";

/** The pinned sessions, from every project. A pin keeps a session in sight, so only a snooze folds it away. */
function Pinned({
	pinned,
	more,
	acts,
	drawn,
}: Shared & {
	readonly pinned: readonly SelectionRow[];
	readonly more: ((ctx: Context) => Promise<unknown>) | undefined;
}) {
	const { t } = useMessages(messages);
	const open = !folded.use().has(PINS);
	const rows = useMemo(() => pinned.map(rowOf), [pinned]);
	const { sessions, busy, quiet, snoozed } = useSorted(rows, PINS);
	const signs = open ? [] : busy.filter(({ standing }) => hasSign(standing));
	if (sessions.length === 0) return null;
	const items = (of: readonly Session[], list: "here" | "snoozed") =>
		of.map((session) => <PinnedItem acts={acts} key={session.id} list={list} model={drawn} session={session} />);
	return (
		<section aria-label={t("pinned")} className={styles.pinned} data-gd-pinned="">
			<div className={styles.head} data-gd-slides={`place ${PINS}`}>
				<button aria-expanded={open} className={styles.label} onClick={() => fold(PINS, !open)} type="button">
					{t("pinned")}
					<KeyboardArrowDownIcon />
				</button>
				<Signs of={signs} />
			</div>
			{open ? (
				<ul className={styles.rows}>
					<FoldersFeed sessions={sessions} />
					{items([...busy, ...quiet], "here")}
					<Shelf of={PINS} words={snoozed.length === 0 ? [] : [t("snoozedCount", snoozed.length)]}>
						{(shelf) => (shelf ? items(snoozed, "snoozed") : null)}
					</Shelf>
					{more === undefined ? null : (
						<li className={styles.shelf} data-gd-slides={`more ${PINS}`}>
							<button className={styles.shelfFold} onClick={() => void acts.overlap(more)} type="button">
								{t("more")}
							</button>
						</li>
					)}
				</ul>
			) : null}
		</section>
	);
}

const INFO = ["info"] as const;

/** A pinned session, with what its own project lets the person do and the project's name, which no heading tells here. */
function PinnedItem({
	session,
	...item
}: Pick<Parameters<typeof SessionItem>[0], "acts" | "list" | "model" | "session">) {
	const names = useNames();
	const held = useWorkspace(session.place, INFO);
	const info = held.kind === "ready" ? held.held.data.info : undefined;
	const move = held.kind === "ready" ? held.held.can.move : undefined;
	const place = info === undefined || info.kind === Pi.name ? undefined : names.place(info.kind, info.name);
	return <SessionItem {...item} move={move} place={place} session={session} />;
}

/** What the sessions of a folded part need. */
function Signs({
	of,
	clones = NOTHING,
}: {
	readonly of: readonly Pick<Session, "id" | "row" | "standing">[];
	/** A folded project's clones to follow or to answer. */
	readonly clones?: readonly Clone[];
}) {
	return of.length + clones.length === 0 ? null : (
		<span className={styles.signs}>
			{clones.map((clone) => (
				<CloneSign clone={clone} key={clone.id} />
			))}
			{of.map(({ id, row, standing }) => (
				<StandingSign key={id} row={row} standing={standing} />
			))}
		</span>
	);
}

/** One place's sessions but the pinned ones, the quiet and the snoozed folded into the last line. */
function Rows({
	place,
	rows,
	acts,
	drawn,
	children,
}: Shared & { readonly place: WorkspaceId; readonly rows: readonly SessionRowOf[]; readonly children?: ReactNode }) {
	const { t } = useMessages(messages);
	const unlisted = useUnlisted([place]);
	const own = useMemo(
		() => rows.filter((row) => !isPinned(row) && !unlisted(row.workspace, place)),
		[rows, unlisted, place],
	);
	const { sessions, busy, quiet, snoozed } = useSorted(own, place);
	const held = useWorkspace(place, NOTHING);
	const move = held.kind === "ready" ? held.held.can.move : undefined;
	const items = (of: readonly Session[], list: "here" | "quiet" | "snoozed") =>
		of.map((session) => (
			<SessionItem acts={acts} key={session.id} list={list} model={drawn} move={move} session={session} />
		));
	return (
		<>
			<Threads acts={acts} model={drawn} move={move} place={place} rows={rows} />
			{children}
			<ul className={styles.rows}>
				<FoldersFeed place={place} sessions={sessions} />
				{items(busy, "here")}
				<Shelf
					act={
						quiet.length === 0 || move === undefined ? undefined : (
							<RowButton
								data-gd-archive-quiet=""
								label={t("archiveQuiet", quiet.length)}
								onClick={(event) => acts.archive(quiet, move, false, howOf(event))}
							>
								<ArchiveIcon />
							</RowButton>
						)
					}
					of={place}
					words={[
						...(quiet.length === 0 ? [] : [t("quiet", quiet.length)]),
						...(snoozed.length === 0 ? [] : [t("snoozedCount", snoozed.length)]),
					]}
				>
					{(open) => (open ? [...items(quiet, "quiet"), ...items(snoozed, "snoozed")] : null)}
				</Shelf>
			</ul>
		</>
	);
}

/** The lead's threads, newest first, outside the ordinary session lists. */
function Threads({
	place,
	rows,
	...item
}: Pick<Parameters<typeof SessionItem>[0], "acts" | "model" | "move"> & {
	readonly place: WorkspaceId;
	readonly rows: readonly SessionRowOf[];
}) {
	const lead = useLead(place);
	const { sessions } = useSorted(
		rows.filter(
			({ workspace }) => lead?.threads.has(workspace as SessionId) && !lead.hidden.has(workspace as SessionId),
		),
		`threads ${place}`,
	);
	const touch = useTouch();
	const Machine = useCallback(
		({ session }: { readonly session: SessionId }) => <SessionBadge place={place} session={session} />,
		[place],
	);
	const branch = (session: Session, waits = false) => (
		<SessionItem {...item} key={session.id} list="here" session={session} thread waits={waits} />
	);
	const Outline = lead?.Outline;
	if (touch && Outline) {
		const threads = new Map(
			sessions.map((session) => [session.id as SessionId, (waits: boolean) => branch(session, waits)]),
		);
		return <Outline project={place} Machine={Machine} threads={threads} />;
	}
	return sessions.length === 0 ? null : (
		<ul className={styles.threads}>{sessions.map((session) => branch(session))}</ul>
	);
}
