// The sidebar's sessions by activity: what waits for you, the pinned ones, then every project with its busiest sessions
// and one line for the quiet and the snoozed ones. Archive stays Pi Roam's own, after it; so does the whole list while it
// shows all things.
import { type Context, Pi, type SelectionRow, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ArchiveIcon,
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
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cell } from "./cell.ts";
import { PINNED, PinnedSessions, RecentSessions } from "./contract.ts";
import type { PlaceSessionTree } from "./contract.web.ts";
import { CloneSign, needsSight } from "./folders/clone-body.tsx";
import { CloneRows } from "./folders/clone-row.tsx";
import type { Clone } from "./folders/contract.ts";
import { useFolders as useProjectFolders } from "./folders/use-folders.tsx";
import { ArrowForwardIcon } from "./icons.tsx";
import { snoozing } from "./look.tsx";
import { SharedFiles } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";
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
import { type Kin, PlaceTree, withTree } from "./tree-hooks.tsx";

type SectionProps = { readonly root: WorkspaceId; readonly model: RailModel };

const useDrawn = (model: RailModel) => model.thingsShown !== "all";

const FOLDED = "gdezan.gd-ui.folded";
/** The screen of the sidebar's lists. By default each navigation would read them anew, and they would blink. */
const PAGE = "pi.page";
const folded = cell<ReadonlySet<string>>(rememberedFolds());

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
	folded.set(next);
	try {
		localStorage.setItem(FOLDED, JSON.stringify([...next]));
	} catch {
		// Storage refused: the folds last as long as the page.
	}
}

/** How a session stands now, as everything the page knows of it tells. */
function useStandingOf(): (id: string, facts: Facts) => Standing {
	const open = asks.use();
	const { snoozes } = snoozing.use();
	const waits = useLimitWaits();
	const now = useNow();
	return useMemo(
		() => (id, facts) => standingOf(facts, open.get(id), snoozes[id], now, waits[id]),
		[open, snoozes, waits, now],
	);
}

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
	const narrow = useNarrowViewport();
	const sessions = useSelection(RecentSessions, { workspace: root, screen: PAGE });
	const rows = sessions.kind === "ready" ? sessions.rows : [];
	const waiting = rows.filter((row) => !gone.has(row.row) && calls(standing(row.row, row)));
	const others = waiting.filter(({ row }) => row !== shown);
	const next = () => {
		const at = waiting.findIndex(({ row }) => row === shown);
		acts.show(waiting[(at + 1) % waiting.length]!.row as WorkspaceId);
	};
	return (
		<>
			<AsksFeed />
			{narrow && others.length > 0 ? (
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
			{waiting.length === 0 ? null : (
				<button className={styles.needYou} data-gd-need-you={waiting.length} onClick={next} type="button">
					{t("needYou", waiting.length)}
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

function Projects({ root, model }: SectionProps) {
	const { t } = useMessages(messages);
	const list = useRef<HTMLElement>(null);
	const acts = useSessionActs(list);
	const answer = model.source.useLevel(root, model.rootPath);
	const level = answer.kind === "ready" ? answer.value : undefined;
	const { sessions, places } = level === undefined ? { sessions: NO_ROWS, places: NO_ROWS } : model.level(level);
	const recent = useSelection(RecentSessions, { workspace: root, screen: PAGE });
	const rows = recent.kind === "ready" ? recent.rows : NONE;
	const pins = useSelection(PinnedSessions, { workspace: root, screen: PAGE });
	const pinned = pins.kind === "ready" ? pins.rows : NONE;
	const drawn = useMemo(() => sessionModel(model), [model]);
	useWakeOnUse(rows, pinned, acts);
	useLayoutEffect(() => {
		listed.set(true);
		return () => listed.set(false);
	}, []);
	useSlides(list);
	const shared = { acts, drawn, model, recent: rows };
	return (
		<nav aria-label={t("sessions")} className={styles.list} data-gd-sessions="" ref={list}>
			<MachinesFeed root={root} />
			<ErrorLine text={acts.error} />
			{pins.kind !== "ready" || pinned.length === 0 ? null : (
				<Pinned {...shared} more={pins.moreAfter ? pins.more : undefined} pinned={pinned} />
			)}
			{level === undefined || sessions.length === 0 ? null : (
				<Rows {...shared} place={root} rows={sessions as readonly SessionRowOf[]} />
			)}
			<Places {...shared} places={places} />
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
function Places({ places, ...shared }: Shared & { readonly places: readonly RailRow[] }) {
	if (places.length === 0) return null;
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

function Project({ row, ...shared }: Shared & { readonly row: SessionRowOf }) {
	const { model, acts, recent } = shared;
	const place = row.workspace;
	const present = row.presence.kind === "present";
	const open = !folded.use().has(place) || !present;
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
	return (
		<li className={styles.project} data-gd-project={place}>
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
				<RailRowView model={head} row={row} />
				<Signs clones={open ? NOTHING : clones} of={signs} />
				{present ? <ProjectEnd acts={acts} name={row.name} place={place} /> : null}
			</div>
			{open && folders !== undefined ? <CloneRows folders={folders} /> : null}
			{open ? <Level {...shared} row={row} /> : null}
		</li>
	);
}

const rowOf = ({ row, kind, name, parent, touchedAt, attention, summary, marks }: SelectionRow): SessionRowOf => ({
	kind: "workspace",
	workspace: row as WorkspaceId,
	workspaceKind: kind,
	name,
	path: [parent, row as WorkspaceId],
	presence: { kind: "present", touchedAt, attention, summary, marks },
	access: undefined,
});

/** After a project's name: what its copies both changed, and a new session. */
function ProjectEnd({
	place,
	name,
	acts,
}: {
	readonly place: WorkspaceId;
	readonly name: string;
	readonly acts: SessionActs;
}) {
	const { t } = useMessages(messages);
	const copies = checkoutsAt.use().get(place) ?? [];
	const label = t("newSessionIn", name);
	return (
		<span className={styles.end}>
			<span className={styles.add}>
				<a aria-label={label} className={styles.button} data-gd-new-in="" href={acts.startAt(place)} title={label}>
					<AddIcon />
				</a>
			</span>
			<SharedFiles copies={copies} />
		</span>
	);
}

/** What is in an open place: its content where the sidebar shows it, its sessions, then the places in it. */
function Level({ row, ...shared }: Shared & { readonly row: SessionRowOf }) {
	const { model } = shared;
	const answer = model.source.useLevel(row.workspace, row.path);
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	if (answer.kind !== "ready") return null;
	const { sessions, places } = model.level(answer.value);
	return (
		<>
			{answer.value.present && model.thingsShown === "content" ? (
				<Content held={answer.value} model={model} />
			) : null}
			<Rows {...shared} place={row.workspace} rows={sessions as readonly SessionRowOf[]} />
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
	if (things.kind !== "ready" || things.content.length === 0) return null;
	return (
		<ul className={styles.rows}>
			{things.content.map((row) => (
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
	const [open, setOpen] = useState(false);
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

const treeKey = (session: string) => `tree:${session}`;
const foldTree = (session: string, open: boolean) => fold(treeKey(session), open);

type RowsProps = Shared & { readonly place: WorkspaceId; readonly rows: readonly SessionRowOf[] };

function Rows(props: RowsProps) {
	return <PlaceTree place={props.place}>{(tree) => <PlaceRows {...props} tree={tree} />}</PlaceTree>;
}

/**
 * One place's sessions but the pinned ones, the quiet and the snoozed folded into the last line, and those a plugin
 * puts under another below it.
 */
function PlaceRows({ place, rows, acts, drawn, tree }: RowsProps & { readonly tree: PlaceSessionTree }) {
	const { t } = useMessages(messages);
	const own = useMemo(() => rows.filter((row) => !isPinned(row)), [rows]);
	const { sessions, ...parts } = useSorted(own, place);
	const { kin, busy, quiet, snoozed } = withTree(parts, tree);
	const folds = folded.use();
	const held = useWorkspace(place, NOTHING);
	const move = held.kind === "ready" ? held.held.can.move : undefined;
	const items = (of: readonly Session[], list: "here" | "quiet" | "snoozed") =>
		of.map((session) => {
			const kids = kin.get(session.id);
			const open = kids === undefined ? undefined : !folds.has(treeKey(session.id));
			const shared = { acts, model: drawn, move };
			return (
				<Fragment key={session.id}>
					<SessionItem
						{...shared}
						list={list}
						onFold={foldTree}
						open={open}
						parent={tree.parents.get(session.id as SessionId)}
						session={session}
					/>
					{kids === undefined ? null : (
						<TreeChildren {...shared} kids={kids} list={list} open={open === true} parent={session} tree={tree} />
					)}
				</Fragment>
			);
		});
	const archivable = quiet.filter(
		({ id }) => !kin.has(id) && tree.parents.get(id as SessionId)?.blockArchive === undefined,
	);
	return (
		<ul className={styles.rows}>
			<FoldersFeed place={place} sessions={sessions} />
			{items(busy, "here")}
			<Shelf
				act={
					archivable.length === 0 || move === undefined ? undefined : (
						<RowButton
							data-gd-archive-quiet=""
							label={t("archiveQuiet", archivable.length)}
							onClick={(event) => acts.archive(archivable, move, false, howOf(event))}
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
	);
}

/** The sessions under `parent`. The one shown stays in sight whatever is folded. */
function TreeChildren({
	parent,
	kids: { live, resolved, snoozed },
	tree,
	open,
	list,
	...item
}: Pick<Parameters<typeof SessionItem>[0], "acts" | "list" | "model" | "move"> & {
	readonly parent: Session;
	readonly kids: Kin;
	readonly tree: PlaceSessionTree;
	readonly open: boolean;
}) {
	const { t } = useMessages(messages);
	const shown = useShown();
	const items = (of: readonly Session[], within: typeof list) =>
		of.map((session) => (
			<SessionItem
				{...item}
				child={tree.children.get(session.id as SessionId)}
				key={session.id}
				list={list === "here" ? within : list}
				session={session}
			/>
		));
	const only = (of: readonly Session[]) => of.filter(({ id }) => id === shown);
	const away = [...resolved, ...snoozed];
	if (!open && only([...live, ...away]).length === 0) return null;
	return (
		<li className={styles.tree}>
			<ul aria-label={t("treeOf", parent.name)} className={styles.treeChildren} data-gd-tree-children={parent.id}>
				{open ? (
					<>
						{items(live, "here")}
						<Shelf
							of={treeKey(parent.id)}
							words={[
								...(resolved.length === 0 ? [] : [t("resolvedCount", resolved.length)]),
								...(snoozed.length === 0 ? [] : [t("snoozedCount", snoozed.length)]),
							]}
						>
							{(all) =>
								all ? [...items(resolved, "quiet"), ...items(snoozed, "snoozed")] : items(only(away), "here")
							}
						</Shelf>
					</>
				) : (
					items(only([...live, ...away]), "here")
				)}
			</ul>
		</li>
	);
}
