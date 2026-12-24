// A session's row: Pi Roam's own, so its link, its menu, its rename and its drag are the ones people know, with a sign
// of what the session needs before its name, and below it where it works and when it last did something.
import { Button } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { ArchiveIcon, CloudOffIcon, Menu, SheetFrame, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RailModel, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, createContext, memo, type ReactNode, useContext, useState } from "react";
import { AlarmIcon, AlarmOffIcon, HelpIcon, SnoozeIcon } from "./icons.tsx";
import { snoozing } from "./look.tsx";
import { Where } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { Tip } from "./rail-controls.tsx";
import { howOf, type Listed, type Move, type SessionActs } from "./session-acts.ts";
import { asks, LocationFeed, locations, machines, useNow } from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { DAY, type Facts, presets, type Standing, subagentsAtWork, whenOf } from "./standing.ts";

export type SessionRowOf = RailRow & { readonly kind: "workspace" };
export type Session = Listed & { readonly row: SessionRowOf; readonly facts: Facts; readonly standing: Standing };

export function RowButton({ label, ...props }: ComponentProps<"button"> & { readonly label: string }) {
	return (
		<Tip side="top" text={label}>
			<button aria-label={label} className={styles.button} type="button" {...props} />
		</Tip>
	);
}

const Stands = createContext<Standing>("recent");

/** What a session needs, as a sign; nothing for one that needs nothing, whose time shows instead. */
export function StandingSign({ row, standing }: { readonly row: SessionRowOf; readonly standing: Standing }) {
	const { t } = useMessages(messages);
	const machine = machines.use().get(locations.use().get(row.workspace)?.machine ?? "");
	const sign = (label: string, name: string, children: ReactNode) => (
		<span aria-label={label} className={styles.sign} data-gd-sign={name} role="img" title={label}>
			{children}
		</span>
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
		case "working":
			return machine?.off === true
				? sign(t("paused", machine.name), "off", <CloudOffIcon />)
				: sign(t("working"), standing, <WorkingMark working />);
		case "unread":
			return sign(t("unread"), standing, <span className={styles.dot} />);
		default:
			return null;
	}
}

function RowSign({ row }: { readonly row: RailRow }) {
	const standing = useContext(Stands);
	return row.kind === "workspace" ? <StandingSign row={row} standing={standing} /> : null;
}

/** `model` with a session's row led by its sign, and nothing after its name. */
export const sessionModel = (model: RailModel): RailModel => ({
	...model,
	look: () => ({ lead: "icon", icon: { kind: "row", component: RowSign }, mark: undefined, line: undefined }),
});

export const SessionItem = memo(function SessionItem({
	session,
	model,
	acts,
	move,
	list,
	place,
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
}) {
	const { t, locale } = useMessages(messages);
	const { id, row, standing } = session;
	const ask = asks.use().get(id);
	const { edit, snoozes } = snoozing.use();
	const now = useNow();
	const until = standing === "snoozed" ? snoozes[id]?.until : undefined;
	const reason = row.presence.kind === "present" ? reasonOf(row.presence) : undefined;
	const helpers = subagentsAtWork(session.facts);
	const call = standing === "asks" ? ask?.text : standing === "failed" ? reason : undefined;
	return (
		<li
			className={styles.item}
			data-coding-item={id}
			data-coding-item-of="session"
			data-gd-session={id}
			data-gd-shelved={list === "here" ? undefined : list}
			data-gd-slides={id}
			data-gd-standing={standing}
		>
			<Stands value={standing}>
				<RailRowView model={model} row={row} />
			</Stands>
			<a className={styles.facts} href={model.linkOf(row)} tabIndex={-1}>
				{place === undefined ? null : (
					<span className={`${styles.fact} ${styles.cut} ${styles.from}`} data-gd-place-of="" title={place}>
						{place}
					</span>
				)}
				<Where brief={call !== undefined} session={id} />
				{call === undefined ? null : (
					<span className={`${styles.fact} ${styles.cut}`} data-gd-call="" title={call}>
						{call}
					</span>
				)}
				{helpers > 0 && call === undefined ? (
					<span className={`${styles.fact} ${styles.cut}`} data-gd-subagents={helpers}>
						{t("subagents", helpers)}
					</span>
				) : null}
				<span className={styles.gap} />
				{until === undefined ? (
					<TimeAgo at={session.facts.touchedAt} className={styles.time} data-coding-session-time="" />
				) : (
					<span className={styles.time} data-coding-session-time="">
						{whenOf(until, now, locale)}
					</span>
				)}
			</a>
			<span className={styles.acts}>
				{edit === undefined ? null : standing === "snoozed" ? (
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
			<LocationFeed session={id as SessionId} />
		</li>
	);
});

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
