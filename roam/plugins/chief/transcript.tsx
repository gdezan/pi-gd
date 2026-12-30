// What Chief leaves in its conversation: the threads it started, and what happened while the person was away with what
// waits for them now, which stays true because it draws the board.
import { Marker } from "@earendil-works/elanor-react";
import { type EpochMs, formatTime, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import styles from "./chief.module.css";
import { type ClosedTicket, hasDetails, type PageTicket } from "./contract.ts";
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

/** A transcript needs only the tickets named in a dispatch or in the latest digest. */
function Mentioned({
	held,
	ids,
	children,
}: {
	readonly held: HeldChief;
	readonly ids: readonly string[] | undefined;
	readonly children: (tickets: PageTicket[]) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const { tasks, chief } = held.data.overview;
	const { read } = held.can;
	const { overlap } = useAction(held);
	const [now] = useState(Date.now);
	const missing = ids?.filter((id) => !tasks[id]);
	const query = missing === undefined ? { since: ((chief.lastWakeAt ?? now) - DAY_MS) as EpochMs } : { ids: missing };
	const key = JSON.stringify(query);
	const [result, setResult] = useState<{
		key: string;
		read: typeof read;
		rows?: Record<string, ClosedTicket>;
		error?: string;
	}>();
	const ready = result?.key === key && result.read === read ? result : undefined;
	if (result && !ready) setResult(undefined);
	const needsRows = missing === undefined || missing.length > 0;
	const load = useEffectEvent(async (signal: AbortSignal) => {
		if (!read) return;
		const answer = await overlap((ctx) => read.mentioned(query, withAbortSignal(signal, ctx)));
		if (!signal.aborted)
			setResult(answer.kind === "done" ? { key, read, rows: answer.value } : { key, read, error: answer.error });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new read handle or set of missing tickets replaces the request.
	useEffect(() => {
		if (!needsRows || ready || !read) return;
		const abort = new AbortController();
		void load(abort.signal);
		return () => abort.abort();
	}, [needsRows, ready, read, key]);
	if (needsRows && !read) return <ErrorLine text={t("receiptFailed")} />;
	if (needsRows && ready?.error !== undefined)
		return (
			<>
				<ErrorLine text={ready.error || t("receiptFailed")} />
				<Act onClick={() => setResult(undefined)}>{t("searchAgain")}</Act>
			</>
		);
	const rows = ready?.rows ?? {};
	const tickets = ids === undefined ? Object.values(rows) : ids.flatMap((id) => tasks[id] ?? rows[id] ?? []);
	return (
		<>
			{tickets.length || !needsRows || ready ? children(tickets) : null}
			{needsRows && !ready ? <output>{t("loading")}</output> : null}
		</>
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
						<Mentioned held={held} ids={taskIds}>
							{(tickets) => tickets.map((ticket) => <TicketChip held={held} key={ticket.id} ticket={ticket} />)}
						</Mentioned>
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
	const { needs, ready } = groupsOf(project, lead);
	const asks = [...needs.filter(({ workState }) => workState === "needs_you"), ...ready];
	return (
		<>
			<HoldLine held={held} />
			<Mentioned held={held} ids={outcomes}>
				{(tickets) => {
					const shipped = tickets
						.filter((ticket) => !hasDetails(ticket))
						.sort((a, b) => b.updatedAt - a.updatedAt);
					return shipped.length === 0 ? (
						asks.length === 0 ? (
							<Told words={summary} />
						) : null
					) : (
						<div className={styles.chips}>
							{shipped.slice(0, all ? undefined : FEW).map((ticket) => (
								<TicketChip held={held} key={ticket.id} ticket={ticket} />
							))}
							<MoreButton all={all} count={shipped.length} setAll={setAll} />
						</div>
					);
				}}
			</Mentioned>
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
