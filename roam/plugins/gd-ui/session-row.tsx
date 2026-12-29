// A session's row: Pi Roam's own, so its link, its menu, its rename and its drag are the ones people know, with its
// state and time in the top-right corner and below its name where it works.
import { Button } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	ChoiceRow,
	CloudOffIcon,
	ForumIcon,
	Menu,
	RowList,
	RowSheet,
	SheetFrame,
	useMessages,
	usePreHold,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComponentProps,
	createContext,
	memo,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AlarmIcon, AlarmOffIcon, ClockIcon, HelpIcon, SnoozeIcon } from "./icons.tsx";
import { useTouch } from "./layout.ts";
import { snoozing } from "./look.tsx";
import { SessionBadge } from "./machine-badge.tsx";
import { Where } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";
import { ThreadLine } from "./project-lead.tsx";
import { Tip } from "./rail-controls.tsx";
import { RowTouch } from "./row-touch.tsx";
import { howOf, type Listed, type Move, type SessionActs } from "./session-acts.ts";
import { asks, LocationFeed, locations, machines, useLimitWaits, useNow } from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { useSessionWords } from "./session-words.tsx";
import { DAY, type Facts, hasSign, presets, type Standing, subagentsAtWork, whenOf } from "./standing.ts";

export type SessionRowOf = RailRow & { readonly kind: "workspace" };
export type Session = Listed & { readonly row: SessionRowOf; readonly facts: Facts; readonly standing: Standing };

export function RowButton({ label, ...props }: ComponentProps<"button"> & { readonly label: string }) {
	return (
		<Tip side="top" text={label}>
			<button aria-label={label} className={styles.button} type="button" {...props} />
		</Tip>
	);
}

const Corner = createContext<
	{ readonly standing: Standing; readonly touchedAt: EpochMs; readonly when: string | undefined } | undefined
>(undefined);

const Sign = ({
	label,
	name,
	children,
}: {
	readonly label: string;
	readonly name: string;
	readonly children: ReactNode;
}) => (
	<span aria-label={label} className={styles.sign} data-gd-sign={name} role="img" title={label}>
		{children}
	</span>
);

export function WorkingSign() {
	const { t } = useMessages(messages);
	return (
		<Sign label={t("working")} name="working">
			<svg aria-hidden="true" className={styles.arc} viewBox="0 0 16 16">
				<circle className={styles.arcTrack} cx="8" cy="8" r="5.5" />
				<circle className={styles.arcSpin} cx="8" cy="8" r="5.5" />
			</svg>
		</Sign>
	);
}

export function UnreadSign() {
	const { t } = useMessages(messages);
	return (
		<Sign label={t("unread")} name="unread">
			<span className={styles.dot} />
		</Sign>
	);
}

/** What a session needs, as a micro-sign; nothing for one that needs nothing, whose time shows alone. */
export function StandingSign({ row, standing }: { readonly row: SessionRowOf; readonly standing: Standing }) {
	const { t } = useMessages(messages);
	const machine = machines.use().get(locations.use().get(row.workspace)?.machine ?? "");
	const limitWait = useLimitWaits()[row.workspace];
	const sign = (label: string, name: string, children: ReactNode) => (
		<Sign label={label} name={name}>
			{children}
		</Sign>
	);
	switch (standing) {
		case "asks":
			return sign(t("asks"), standing, <HelpIcon />);
		case "failed": {
			const reason = row.presence.kind === "present" ? reasonOf(row.presence) : undefined;
			return <SessionMark reason={reason} status="failed" />;
		}
		case "woke":
			return sign(t("woke"), standing, <AlarmIcon />);
		case "waiting": {
			const long = limitWait?.longWait === true;
			return sign(long ? t("longWait") : t("waitingReset"), long ? "long-wait" : "waiting", <ClockIcon />);
		}
		case "working":
			return machine?.off === true ? sign(t("paused", machine.name), "off", <CloudOffIcon />) : <WorkingSign />;
		case "unread":
			return <UnreadSign />;
		default:
			return null;
	}
}

/** For a finger, what a session needs in a word or a sign, in place of its time. */
function TouchStanding({
	row,
	standing,
	time,
}: {
	readonly row: SessionRowOf;
	readonly standing: Standing;
	readonly time: ReactNode;
}) {
	const { t } = useMessages(messages);
	if (standing === "asks" || standing === "failed")
		return (
			<span className={styles.word} data-gd-sign={standing}>
				{t(standing === "asks" ? "question" : "stopped")}
			</span>
		);
	return hasSign(standing) ? <StandingSign row={row} standing={standing} /> : time;
}

function RowCorner({ row }: { readonly row: RailRow }) {
	const corner = useContext(Corner);
	const touch = useTouch();
	if (row.kind !== "workspace") return null;
	const badge = <SessionBadge place={row.path.at(-2)} session={row.workspace} />;
	if (corner === undefined) return badge;
	const { standing, touchedAt, when } = corner;
	const time =
		when === undefined ? (
			<TimeAgo at={touchedAt} className={styles.time} data-coding-session-time="" />
		) : (
			<span className={styles.time} data-coding-session-time="">
				{when}
			</span>
		);
	return (
		<>
			{badge}
			<span className={styles.corner}>
				{touch ? (
					<TouchStanding row={row} standing={standing} time={time} />
				) : (
					<>
						<StandingSign row={row} standing={standing} />
						{time}
					</>
				)}
			</span>
		</>
	);
}

/** `model` with a session's row starting at its name, its state and time in the top-right corner. */
export const sessionModel = (model: RailModel, opening: string | undefined): RailModel => ({
	...model,
	state: {
		...model.state,
		useSelected(row) {
			const selected = model.state.useSelected(row);
			return opening === undefined ? selected : row.workspace === opening;
		},
	},
	look: () => ({ lead: "none", icon: { kind: "kind", component: ForumIcon }, mark: RowCorner, line: undefined }),
});

export const SessionItem = memo(function SessionItem({
	session,
	model,
	acts,
	move,
	list,
	place,
	thread = false,
	waits = false,
}: {
	readonly session: Session;
	readonly model: RailModel;
	readonly acts: SessionActs;
	/** With it, the session can be archived. */
	readonly move: Move | undefined;
	/** Which part of its project it is in; one that is folded away is no place for the next session to open. */
	readonly list: "here" | "quiet" | "snoozed";
	/** Its project's name, where the row stands away from it. */
	readonly place?: string | undefined;
	/** A compact row connected to its project heading. */
	readonly thread?: boolean;
	readonly waits?: boolean;
}) {
	const { t, locale } = useMessages(messages);
	const { id, row, standing } = session;
	const preHold = usePreHold();
	const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(hover.current), []);
	const ask = asks.use().get(id);
	const { edit, snoozes } = snoozing.use();
	const limitWait = useLimitWaits()[id];
	const now = useNow();
	const until = standing === "snoozed" ? snoozes[id]?.until : undefined;
	const when = until === undefined ? undefined : whenOf(until, now, locale);
	const corner = useMemo(
		() => ({ standing, touchedAt: session.facts.touchedAt, when }),
		[standing, session.facts.touchedAt, when],
	);
	const snoozable = edit !== undefined && !thread;
	const reason = row.presence.kind === "present" ? reasonOf(row.presence) : undefined;
	const helpers = subagentsAtWork(session.facts);
	const resumes =
		standing === "waiting" && limitWait !== undefined
			? t(limitWait.longWait ? "longWaitResumesAt" : "resumesAt", whenOf(limitWait.resetAt, now, locale))
			: undefined;
	const call = standing === "asks" ? ask?.text : standing === "failed" ? reason : resumes;
	const waitingWarm = standing === "waiting" && limitWait?.longWait === true;
	const touch = useTouch();
	const words = useSessionWords(touch && !thread ? (id as SessionId) : undefined);
	const said = call === undefined ? words : undefined;
	const [picksSnooze, setPicksSnooze] = useState(false);
	const snooze = () => {
		if (standing === "snoozed") acts.wake(id);
		// The menu closes with this call, and would take a sheet opened over it along.
		else setTimeout(() => setPicksSnooze(true));
	};
	const swipeLeft =
		standing === "snoozed"
			? { label: t("wakeNow"), Icon: AlarmOffIcon, stays: true, run: () => acts.wake(id) }
			: {
					label: t("tomorrow"),
					Icon: SnoozeIcon,
					run: () => {
						const { until } = presets(Date.now()).find(({ label }) => label === "tomorrow")!;
						acts.snooze(session, until, "pointer");
					},
				};
	const menu = useRowMenu(model, session, acts, move, touch && snoozable ? snooze : undefined);
	const item = (
		<li
			className={thread ? `${styles.item} ${styles.thread}` : styles.item}
			// The list's own swipe, which closes it, starts anywhere else.
			data-base-ui-swipe-ignore={touch && (snoozable || move) ? "" : undefined}
			data-coding-item={id}
			data-coding-item-of="session"
			data-gd-at={session.place}
			data-gd-session={id}
			data-gd-shelved={list === "here" ? undefined : list}
			data-gd-slides={id}
			data-gd-standing={standing}
			data-gd-thread={thread ? "" : undefined}
			data-gd-waits={waits ? "" : undefined}
			onPointerEnter={(event) => {
				if (event.pointerType === "mouse") hover.current = setTimeout(() => model.press(row, preHold), 150);
			}}
			onPointerLeave={() => clearTimeout(hover.current)}
			onPointerDownCapture={() => clearTimeout(hover.current)}
		>
			<Corner value={corner}>
				<RailRowView model={menu} row={row} />
			</Corner>
			{thread ? null : (
				<a
					className={styles.facts}
					href={model.linkOf(row)}
					tabIndex={-1}
					onPointerDown={(event) => {
						if (event.button === 0) model.press(row, preHold);
					}}
				>
					{place === undefined ? null : (
						<span className={`${styles.fact} ${styles.cut} ${styles.from}`} data-gd-place-of="" title={place}>
							{place}
						</span>
					)}
					<Where brief={call !== undefined || said !== undefined} session={id} />
					{call === undefined ? null : (
						<span
							className={`${styles.fact} ${styles.cut}`}
							data-gd-call=""
							data-gd-wait={standing === "waiting" && !waitingWarm ? "" : undefined}
							data-warm={waitingWarm ? "" : undefined}
							title={call}
						>
							{call}
						</span>
					)}
					{said === undefined ? null : (
						<span className={`${styles.fact} ${styles.cut}`} data-gd-said="">
							{said}
						</span>
					)}
					{helpers > 0 && call === undefined && said === undefined ? (
						<span className={`${styles.fact} ${styles.cut}`} data-gd-subagents={helpers}>
							{t("subagents", helpers)}
						</span>
					) : null}
				</a>
			)}
			{touch ? (
				<RowTouch
					left={snoozable ? swipeLeft : undefined}
					right={
						move && {
							label: t("archiveNow"),
							Icon: ArchiveIcon,
							run: () => acts.archive([session], move, standing === "working", "pointer"),
						}
					}
				/>
			) : null}
			{touch ? (
				picksSnooze && <SnoozeSheet acts={acts} onClose={() => setPicksSnooze(false)} session={session} />
			) : (
				<span className={styles.acts}>
					{!snoozable ? null : standing === "snoozed" ? (
						<RowButton data-gd-wake="" label={t("wakeNow")} onClick={() => acts.wake(id)}>
							<AlarmOffIcon />
						</RowButton>
					) : (
						<Snooze acts={acts} session={session} />
					)}
					{move === undefined ? null : (
						<RowButton
							data-gd-archive=""
							label={t("archiveNow")}
							onClick={(event) => acts.archive([session], move, standing === "working", howOf(event))}
						>
							<ArchiveIcon />
						</RowButton>
					)}
				</span>
			)}
			<LocationFeed session={id as SessionId} />
		</li>
	);
	return thread && !touch ? (
		<Tip side="inline-end" text={<ThreadLine place={session.place} session={id} />}>
			{item}
		</Tip>
	) : (
		item
	);
});

const ARCHIVE = "pi.coding.archive";

/**
 * Pi Roam's menu for a row that shows no Archive of its own, with one that can be undone. With `snooze`, that is first:
 * a phone's row has no button for it either.
 */
function useRowMenu(
	model: RailModel,
	session: Session,
	acts: SessionActs,
	move: Move | undefined,
	snooze: (() => void) | undefined,
): RailModel {
	const touch = useTouch();
	const [hovers] = useState(() => matchMedia("(hover: hover)").matches);
	const latest = useRef({ session, move, snooze });
	latest.current = { session, move, snooze };
	const snoozed = session.standing === "snoozed";
	const snoozes = snooze !== undefined;
	return useMemo<RailModel>(() => {
		if (hovers && !touch) return model;
		const first: MenuItem = {
			id: gdUiPlugin.id("snooze"),
			title: messages.message(snoozed ? "wakeNow" : "snoozeMenu"),
			icon: snoozed ? AlarmOffIcon : SnoozeIcon,
			danger: false,
			kind: "run",
			run: async () => latest.current.snooze?.(),
		};
		const archive = async () => {
			const { session: now, move: moves } = latest.current;
			if (moves !== undefined) acts.archive([now], moves, now.standing === "working", "pointer");
		};
		const { menus } = model;
		return {
			...model,
			menus: {
				...menus,
				menu: (row, levels) => {
					const menu = menus.menu(row, levels);
					if (menu.kind !== "ready") return menu;
					return {
						...menu,
						items: snoozes ? [first, ...menu.items] : menu.items,
						end: menu.end.map((item) =>
							item.id === ARCHIVE && item.kind === "run" ? { ...item, run: archive } : item,
						),
					};
				},
			},
		};
	}, [hovers, touch, model, acts, snoozed, snoozes]);
}

type MenuItem = Extract<ReturnType<RailModel["menus"]["menu"]>, { kind: "ready" }>["items"][number];

function SnoozeSheet({
	session,
	acts,
	onClose,
}: {
	readonly session: Session;
	readonly acts: SessionActs;
	readonly onClose: () => void;
}) {
	const { t, locale } = useMessages(messages);
	const [now] = useState(Date.now);
	const [picking, setPicking] = useState(false);
	const picked = useRef<EpochMs>(undefined);
	const goesOn = useRef(false);
	if (picking) return <PickTime acts={acts} onClose={onClose} session={session} />;
	return (
		<RowSheet
			data={{ "data-gd-snooze-sheet": "" }}
			Icon={SnoozeIcon}
			line={session.name}
			onClose={() => {
				// The sheet ends too as the one for a time takes its place.
				if (goesOn.current) return;
				onClose();
				if (picked.current !== undefined) acts.snooze(session, picked.current, "pointer");
			}}
			title={t("snooze")}
		>
			{({ close }) => (
				<RowList>
					{presets(now).map(({ label, until }) => (
						<ChoiceRow
							Icon={undefined}
							end={<span className={styles.when}>{whenOf(until, now, locale)}</span>}
							key={label}
							name={t(label)}
							onChoose={() => {
								picked.current = until;
								close();
							}}
						/>
					))}
					<ChoiceRow
						Icon={undefined}
						name={t("pickTime")}
						onChoose={() => {
							goesOn.current = true;
							setPicking(true);
						}}
					/>
				</RowList>
			)}
		</RowSheet>
	);
}

function Snooze({ session, acts }: { readonly session: Session; readonly acts: SessionActs }) {
	const { t, locale } = useMessages(messages);
	const [picking, setPicking] = useState(false);
	const now = Date.now();
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<button
							aria-label={t("snooze")}
							className={styles.button}
							data-gd-snooze=""
							title={t("snooze")}
							type="button"
						/>
					}
				>
					<SnoozeIcon />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="end" side="bottom" sideOffset={4}>
						<Menu.Popup className={styles.snoozeMenu}>
							{presets(now).map(({ label, until }) => (
								<Menu.Item key={label} onClick={(event) => acts.snooze(session, until, howOf(event))}>
									<span className={styles.preset}>
										{t(label)}
										<time>{whenOf(until, now, locale)}</time>
									</span>
								</Menu.Item>
							))}
							<Menu.Separator />
							<Menu.Item onClick={() => setPicking(true)}>{t("pickTime")}</Menu.Item>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{picking ? <PickTime acts={acts} onClose={() => setPicking(false)} session={session} /> : null}
		</>
	);
}

/** `at` as a date field's value, in local time. */
const fieldOf = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function PickTime({
	session,
	acts,
	onClose,
}: {
	readonly session: Session;
	readonly acts: SessionActs;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [value, setValue] = useState(() => fieldOf(new Date(Date.now() + 3 * DAY).setHours(9, 0, 0, 0)));
	const until = new Date(value).getTime();
	return (
		<SheetFrame onClose={onClose} title={t("snoozeUntil")}>
			<form
				className={styles.pick}
				onSubmit={(event) => {
					event.preventDefault();
					if (!(until > Date.now())) return;
					onClose();
					acts.snooze(session, until as EpochMs, "pointer");
				}}
			>
				<input
					aria-label={t("snoozeUntil")}
					min={fieldOf(Date.now())}
					onChange={(event) => setValue(event.target.value)}
					required
					type="datetime-local"
					value={value}
				/>
				<Button data-gd-solid="" type="submit">
					{t("snooze")}
				</Button>
			</form>
		</SheetFrame>
	);
}
