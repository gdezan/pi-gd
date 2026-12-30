// What Chief leaves in its conversation: the threads it started, and what happened while the person was away with what
// waits for them now, which stays true because it draws the board.
import { Marker } from "@earendil-works/elanor-react";
import { formatTime } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import styles from "./chief.module.css";
import { hasDetails, type PageTicket } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { Rift } from "./page.tsx";
import { groupOf, groupsOf, type HeldChief, openThreadOf, useChief } from "./page-state.ts";
import { Act, Sign, StateSign, useOpenThread } from "./parts.tsx";
import { quietTurns } from "./quiet.ts";
import { BoardOf, IfReadable } from "./readable.tsx";
import { waitsForYou } from "./standing.ts";
import { Ask } from "./ticket.tsx";
import { FEW, MoreButton, ReceiptPop } from "./tickets.tsx";

const DAY_MS = 86_400_000;

/** A checkpoint's news is for the agent: its row is hidden, and its turn while nothing is wrong. */
export const ChiefCheckpointRenderer = () => (
	<span data-chief-hidden="check" data-chief-routine="" hidden ref={quietTurns} />
);

/** `all_well`'s row: the turn it ended is found by it where the checkpoint's own row is not drawn. */
export const Well = () => <span hidden ref={quietTurns} />;

/** Written when Chief was a mode of a session. */
export function ChiefSwitchedRenderer({ entry }: EntryRendererProps<{ readonly on: boolean }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-chief-marker={entry.data.on ? "on" : "off"} placement="center">
			<Marker.Label>
				<ChiefIcon />
				{t(entry.data.on ? "switchedOn" : "switchedOff")}
			</Marker.Label>
		</Marker.Root>
	);
}

/** A ticket that was spoken of, with where it stands now; it opens its thread, or its receipt once closed. */
function TicketChip({ ticket, held }: { readonly ticket: PageTicket; readonly held: HeldChief }) {
	const open = useOpenThread();
	const session = hasDetails(ticket) ? openThreadOf(ticket) : null;
	const group = groupOf(ticket, held.data.lead);
	const words = (
		<>
			<StateSign group={group} ticket={ticket} />
			<span>{ticket.title}</span>
		</>
	);
	if (group === "closed")
		return (
			<ReceiptPop className={styles.ticketChip} held={held} ticket={ticket}>
				{words}
			</ReceiptPop>
		);
	return (
		<IfReadable session={session}>
			{(readable) => (
				<button
					className={styles.ticketChip}
					data-chief-go={ticket.id}
					disabled={readable !== "yes"}
					onClick={() => open(session!)}
					type="button"
				>
					{words}
				</button>
			)}
		</IfReadable>
	);
}

export function ChiefDispatchRenderer({
	entry,
	session,
}: EntryRendererProps<{ readonly taskIds: string[]; readonly note?: string }>) {
	const { t } = useMessages(messages);
	const held = useChief(session);
	const { taskIds, note } = entry.data;
	return (
		<section className={styles.news} data-chief-dispatch="">
			<p className={styles.quiet}>{note ?? t("started", taskIds.length)}</p>
			{held === undefined ? null : (
				<BoardOf session={session}>
					<div className={styles.chips}>
						{taskIds.map((id) => {
							const ticket = held.data.overview.tasks[id];
							return ticket === undefined ? null : <TicketChip held={held} key={id} ticket={ticket} />;
						})}
					</div>
				</BoardOf>
			)}
		</section>
	);
}

export function ChiefDigestRenderer({
	entry,
	session,
}: EntryRendererProps<{ readonly batchId: string; readonly summary?: string; readonly outcomes?: string[] }>) {
	const { t } = useMessages(messages);
	const { batchId, summary, outcomes } = entry.data;
	const held = useChief(session);
	const chief = held?.data.overview.chief;
	const live = chief?.session === session && chief.lastDigestBatchId === batchId;
	const routine = outcomes?.length === 0;
	const mark = routine ? <span data-chief-routine="" hidden ref={quietTurns} /> : null;
	if (
		routine &&
		!(
			live &&
			held !== undefined &&
			Object.values(held.data.overview.tasks).some((ticket) => hasDetails(ticket) && waitsForYou(ticket))
		)
	)
		return <span data-chief-hidden="news">{mark}</span>;
	return (
		<section className={styles.news} data-chief-digest={live ? "live" : "past"}>
			{mark}
			<Rift words={t("whileYouWereAway")}>
				{live && chief.lastWakeAt !== null ? <TimeAgo at={chief.lastWakeAt} className={styles.time} /> : null}
			</Rift>
			{held === undefined ? null : live ? (
				<BoardOf session={session}>
					<Now held={held} outcomes={outcomes} summary={summary} />
				</BoardOf>
			) : (
				<Told words={summary} />
			)}
		</section>
	);
}

const Told = ({ words }: { readonly words: string | undefined }) =>
	words ? <p className={styles.quiet}>{words}</p> : null;

/**
 * What came out of this news, and each thing that waits for the person; what was told, where neither is. An entry from
 * before kept no outcomes, and shows what was finished since the day before.
 */
function Now({
	held,
	outcomes,
	summary,
}: {
	readonly held: HeldChief;
	readonly outcomes: readonly string[] | undefined;
	readonly summary: string | undefined;
}) {
	const [all, setAll] = useState(false);
	const { overview: project, lead } = held.data;
	const { needs, ready, closed } = groupsOf(project, lead);
	const since = (project.chief.lastWakeAt ?? Date.now()) - DAY_MS;
	const shipped = closed.filter(({ id, updatedAt }) => outcomes?.includes(id) ?? updatedAt > since);
	const asks = [...needs.filter(({ workState }) => workState === "needs_you"), ...ready];
	return (
		<>
			<HoldLine held={held} />
			{shipped.length === 0 ? null : (
				<div className={styles.chips}>
					{shipped.slice(0, all ? undefined : FEW).map((ticket) => (
						<TicketChip held={held} key={ticket.id} ticket={ticket} />
					))}
					<MoreButton all={all} count={shipped.length} setAll={setAll} />
				</div>
			)}
			{shipped.length + asks.length === 0 ? <Told words={summary} /> : null}
			{asks.map((ticket) => (
				<Ask held={held} key={ticket.id} ticket={ticket} />
			))}
		</>
	);
}

/** Says that Chief's threads report without waking it, and ends that. */
function HoldLine({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { use } = held.can;
	const { holdUntil: until, holdReason } = held.data.overview.chief;
	if (until === null || until <= Date.now()) return null;
	return (
		<div className={styles.hold} data-chief-hold="">
			<Sign name="paused" />
			<span>
				{until - Date.now() > DAY_MS ? t("onHold") : t("onHoldUntil", formatTime(until))}{" "}
				<span className={styles.fact}>{holdReason}</span>
			</span>
			{use === undefined ? null : (
				<Act
					data-chief-hold-end=""
					disabled={action.pending}
					look="line"
					onClick={() => void action.run((ctx) => use.hold({ until: null }, ctx))}
				>
					{t("endHold")}
				</Act>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
