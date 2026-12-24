// The sidebar's sessions by activity: what waits for you, then every project with its busiest sessions and one line for
// the quiet and the snoozed ones. Pinned and Archive stay Pi Roam's own, before and after it; so does the whole tree on
// a phone and while the sidebar shows all things.
import type { SelectionRow, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArchiveIcon,
	ErrorLine,
	KeyboardArrowDownIcon,
	useMessages,
	useNarrowViewport,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type HeldLevel, type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cell, put } from "./cell.ts";
import { RecentSessions } from "./contract.ts";
import { ArrowForwardIcon } from "./icons.tsx";
import { snoozing } from "./look.tsx";
import { CopyMenu, SharedFiles } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { howOf, leaving, leftFrom, type SessionActs, settle, useSessionActs, useShown } from "./session-acts.ts";
import { AsksFeed, asks, CheckoutFeed, checkoutsAt, keyOf, locations, MachinesFeed, useNow } from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { RowButton, type Session, SessionItem, type SessionRowOf, StandingSign, sessionModel } from "./session-row.tsx";
import { useSlides } from "./slides.ts";
import { calls, type Facts, RANK, type Standing, standingOf } from "./standing.ts";

type SectionProps = { readonly root: WorkspaceId; readonly model: RailModel };

const useDrawn = (model: RailModel) => !useNarrowViewport() && model.thingsShown !== "all";

const FOLDED = "gdezan.gd-ui.folded";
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
	const now = useNow();
	return useMemo(() => (id, facts) => standingOf(facts, open.get(id), snoozes[id], now), [open, snoozes, now]);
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
	const sessions = useSelection(RecentSessions, { workspace: root });
	const rows = sessions.kind === "ready" ? sessions.rows : [];
	const waiting = rows.filter((row) => !gone.has(row.row) && calls(standing(row.row, row)));
	return (
		<>
			<AsksFeed />
			{waiting.length === 0 ? null : (
				<button
					className={styles.needYou}
					data-gd-need-you={waiting.length}
					onClick={() => {
						const at = waiting.findIndex(({ row }) => row === shown);
						acts.show(waiting[(at + 1) % waiting.length]!.row as WorkspaceId);
					}}
					type="button"
				>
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
	const recent = useSelection(RecentSessions, { workspace: root });
	const rows = recent.kind === "ready" ? recent.rows : NONE;
	const drawn = useMemo(() => sessionModel(model), [model]);
	useWakeOnUse(rows, acts);
	useSlides(list);
	const shared = { acts, drawn, model, recent: rows };
	return (
		<nav aria-label={t("sessions")} className={styles.list} data-gd-sessions="" ref={list}>
			<MachinesFeed root={root} />
			<ErrorLine text={acts.error} />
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

/** Places, the one with the newest session first; those with none lately by name, as they come. */
function Places({ places, ...shared }: Shared & { readonly places: readonly RailRow[] }) {
	const order = [...new Set(shared.recent.map(({ parent }) => parent as string))];
	const at = (row: RailRow) => (order.indexOf(row.workspace) + order.length + 1) % (order.length + 1);
	const sorted = places.toSorted((a, b) => at(a) - at(b));
	if (sorted.length === 0) return null;
	return (
		<ul className={styles.places}>
			{sorted.map((row) =>
				row.kind === "workspace" ? <Project {...shared} key={row.workspace} row={row} /> : null,
			)}
		</ul>
	);
}

/** A person who goes on with a snoozed session, or has seen one that came back, is done with its snooze. */
function useWakeOnUse(rows: readonly SelectionRow[], acts: SessionActs): void {
	const shown = useShown();
	const { snoozes } = snoozing.use();
	const now = useNow();
	const facts = rows.find(({ row }) => row === shown);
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
					return RANK[stands] < RANK.recent ? [{ id: each.row, stands, row: rowOf(each) }] : [];
				});
	return (
		<li className={styles.project} data-gd-project={place}>
			<div
				className={styles.head}
				data-coding-item={place}
				data-coding-item-of="place"
				data-gd-slides={`place ${place}`}
			>
				<RailRowView model={head} row={row} />
				{signs.length === 0 ? null : (
					<span className={styles.signs}>
						{signs.map((each) => (
							<StandingSign key={each.id} row={each.row} standing={each.stands} />
						))}
					</span>
				)}
				{present ? <ProjectEnd acts={acts} name={row.name} place={place} /> : null}
			</div>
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
	const held = useWorkspace(place, NOTHING);
	const make = held.kind === "ready" ? held.held.can.make : undefined;
	const several = copies.length > 1;
	const label = t("newSessionIn", name);
	const start = (at: Location) =>
		void acts.overlap(async (ctx) => {
			const made = await make?.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					name: t("newSession"),
					input: { location: { kind: "folder", location: at }, nameFromFirstMessage: true },
				},
				ctx,
			);
			if (made !== undefined) acts.show(made.workspace);
		});
	return (
		<span className={styles.end}>
			<span className={styles.add}>
				{several && make !== undefined ? (
					<CopyMenu
						copies={copies}
						label="newOn"
						onPick={start}
						trigger={
							<button aria-label={label} className={styles.button} data-gd-new-in="" title={label} type="button">
								<AddIcon />
							</button>
						}
					/>
				) : (
					<a
						aria-label={label}
						className={styles.button}
						data-gd-new-in=""
						href={acts.startAt(place)}
						title={label}
					>
						<AddIcon />
					</a>
				)}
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

const PINNED = "pi.coding.pinned";

/** Where a session is among its project's: by what it needs, then the newest first. */
type Place = { readonly rank: number; readonly at: number };

/** One place's sessions by what they need, the quiet and the snoozed ones folded into the last line. */
function Rows({
	place,
	rows,
	...shared
}: Shared & { readonly place: WorkspaceId; readonly rows: readonly SessionRowOf[] }) {
	const { acts, drawn } = shared;
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const shown = useShown();
	const standing = useStandingOf();
	const gone = leaving.use();
	const where = locations.use();
	const held = useWorkspace(place, NOTHING);
	const move = held.kind === "ready" ? held.held.can.move : undefined;
	// The session shown keeps its place while it is: opening one reads it, and it would jump from under the pointer.
	const kept = useRef<Place & { readonly id: string }>(undefined);
	const last = useRef<ReadonlyMap<string, Place>>(new Map());
	const { snoozes } = snoozing.use();
	useLayoutEffect(() => {
		const here = new Set<string>(rows.map(({ workspace }) => workspace));
		const now = Date.now();
		settle(
			[...leaving.now()].filter(
				(id) => leftFrom.get(id) === place && (!here.has(id) || (snoozes[id]?.until ?? 0) > now),
			),
		);
	}, [rows, place, snoozes]);

	const sessions: Session[] = rows.flatMap((row) => {
		if (row.presence.kind !== "present") return [];
		if (row.presence.marks[PINNED] === true || gone.has(row.workspace)) return [];
		const facts = row.presence;
		return [{ id: row.workspace, name: row.name, place, row, facts, standing: standing(row.workspace, facts) }];
	});
	const placeOf = ({ id, facts, standing: stands }: Session): Place => {
		// One that is back from a snooze came back at its end.
		const own = { rank: RANK[stands], at: stands === "woke" ? (snoozes[id]?.until ?? 0) : facts.touchedAt };
		if (id !== shown || stands === "snoozed") return own;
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
	const part = (from: number, to: number) =>
		placed
			.filter(({ rank }) => rank >= from && rank <= to)
			.sort((a, b) => a.rank - b.rank || b.at - a.at)
			.map(({ session }) => session);
	const busy = part(RANK.asks, RANK.recent);
	const quiet = part(RANK.quiet, RANK.quiet);
	const snoozed = part(RANK.snoozed, RANK.snoozed).sort(
		(a, b) => (snoozes[a.id]?.until ?? 0) - (snoozes[b.id]?.until ?? 0),
	);

	const seen = open ? sessions : busy;
	const copies = [
		...new Map(
			seen.flatMap(({ id }) => {
				const at = where.get(id);
				return at === undefined ? [] : [[keyOf(at), { at, session: id }] as const];
			}),
		).values(),
	];
	const key = copies.map(({ at }) => keyOf(at)).join("\n\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when the copies differ.
	useEffect(() => {
		put(
			checkoutsAt,
			place,
			copies.map(({ at }) => at),
		);
	}, [place, key]);
	const items = (of: readonly Session[], list: "here" | "quiet" | "snoozed"): ReactNode =>
		of.map((session) => (
			<SessionItem acts={acts} key={session.id} list={list} model={drawn} move={move} session={session} />
		));
	const words = [
		...(quiet.length === 0 ? [] : [t("quiet", quiet.length)]),
		...(snoozed.length === 0 ? [] : [t("snoozedCount", snoozed.length)]),
	];
	return (
		<ul className={styles.rows}>
			{copies.map(({ at, session }) => (
				<CheckoutFeed at={at} key={keyOf(at)} session={session as SessionId} turn={turnOf(sessions, where, at)} />
			))}
			{items(busy, "here")}
			{words.length === 0 ? null : (
				<li className={styles.shelf} data-gd-shelf={place} data-gd-slides={`shelf ${place}`}>
					<button aria-expanded={open} className={styles.shelfFold} onClick={() => setOpen(!open)} type="button">
						{words.join(", ")}
						<KeyboardArrowDownIcon />
					</button>
					{quiet.length === 0 || move === undefined ? null : (
						<span className={styles.acts}>
							<RowButton
								data-gd-archive-quiet=""
								label={t("archiveQuiet", quiet.length)}
								onClick={(event) => acts.archive(quiet, move, false, howOf(event))}
							>
								<ArchiveIcon />
							</RowButton>
						</span>
					)}
				</li>
			)}
			{open ? items(quiet, "quiet") : null}
			{open ? items(snoozed, "snoozed") : null}
		</ul>
	);
}

/** Changes whenever a run at `at` starts or ends, which is when its files may differ. */
const turnOf = (sessions: readonly Session[], where: ReadonlyMap<string, Location>, at: Location) =>
	sessions
		.filter(({ id }) => {
			const own = where.get(id);
			return own !== undefined && keyOf(own) === keyOf(at);
		})
		.map(({ id, facts }) => `${id}:${facts.attention === "working"}`)
		.sort()
		.join();
