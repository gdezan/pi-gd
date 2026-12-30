// The search above the tickets, and the sources an agent names in a conversation. What a conversation gives stays on the
// page only while the reader may read it.
import { foldName, type SessionId, type WorkspaceId, withAbortSignal, wordsOf } from "@earendil-works/pi-roam/v1";
import { ErrorLine, plugin, useAction, useMessages, usePageSlot, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ItemCall, type ToolCard, TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import styles from "./chief.module.css";
import type { PageTicket } from "./contract.ts";
import { MESSAGES_MAX, type MessageHit, type SearchPage, type Source, type TicketHit } from "./history-contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { type HeldChief, useChief } from "./page-state.ts";
import { Act, followsHere, useOpenThread, usePressThread } from "./parts.tsx";
import { BoardOf, WhileReadable } from "./readable.tsx";

const NOTHING = [] as const;
const TYPING_MS = 200;
const STEP = 20;

/** By project, so that the way back from a message leads to the list it was found in. */
const Query = plugin("gdezan.chief").pageSlot<string>("search", { initial: "" });
export const useSearchQuery = (project: WorkspaceId) => usePageSlot(Query, project);

type Found = { readonly query: string; readonly pages: readonly SearchPage[]; readonly error?: string };

/** Pages one after the other. Looking again reads all of those shown anew. */
function useSearch(held: HeldChief, query: string) {
	const { read } = held.can;
	const { overlap } = useAction(held);
	const [asked, setAsked] = useState({ query, count: 1, attempt: 0 });
	const [found, setFound] = useState<Found>();
	const { count, attempt } = asked.query === query ? asked : { count: 1, attempt: 0 };
	const search = read?.search;
	const last = useRef<Found & { readonly attempt: number }>(undefined);
	const load = useEffectEvent(async (query: string, signal: AbortSignal) => {
		const had = last.current;
		const pages = had?.query === query && had.attempt === attempt && had.error === undefined ? [...had.pages] : [];
		const show = (error?: string) => {
			last.current = { query, attempt, pages, ...(error === undefined ? {} : { error }) };
			setFound(last.current);
		};
		while (pages.length < count) {
			const cursor = pages.at(-1)?.next;
			if (cursor === null) break;
			const args = { query, limit: STEP, ...(cursor === undefined ? {} : { cursor }) };
			const answer = await overlap((ctx) => search!(args, withAbortSignal(signal, ctx)));
			if (signal.aborted) return;
			if (answer.kind !== "done") return show("error" in answer ? answer.error : "");
			pages.push(answer.value);
		}
		show();
	});
	useEffect(() => {
		if (search === undefined) return;
		const abort = new AbortController();
		const timer = setTimeout(() => void load(query, abort.signal), attempt === 0 && count === 1 ? TYPING_MS : 0);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	}, [search, query, count, attempt]);
	return {
		found: found?.query === query ? found : undefined,
		more: () => setAsked({ query, count: (found?.pages.length ?? 0) + 1, attempt }),
		again: () => setAsked({ query, count, attempt: attempt + 1 }),
	};
}

const keyOf = (hit: SearchPage["hits"][number]) =>
	hit.kind === "ticket" ? hit.taskId : `${hit.session}/${hit.conversation}/${hit.entry}`;

/** What the project has on `query`. */
export function SearchResults({
	held,
	tasks,
	workspace,
	query,
	rowOf,
}: {
	readonly held: HeldChief;
	readonly workspace: WorkspaceId;
	readonly query: string;
	/** A ticket as the board lists it. */
	readonly tasks: Readonly<Record<string, PageTicket>> | undefined;
	readonly rowOf: (ticket: PageTicket) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const { found, more, again } = useSearch(held, query);
	const words = wordsOf(query);
	if (found === undefined || tasks === undefined)
		return (
			<output className={styles.empty} data-chief-search="loading">
				{t("searching")}
			</output>
		);
	const { pages, error } = found;
	const failed =
		error === undefined ? null : (
			<div className={styles.searchNote} data-chief-search="failed">
				<ErrorLine text={error || t("searchFailed")} />
				<Act data-chief-search-again="" look="line" onClick={again}>
					{t("searchAgain")}
				</Act>
			</div>
		);
	const page = pages.at(-1);
	if (page === undefined) return failed;
	const hits = [...new Map(pages.flatMap((each) => each.hits).map((hit) => [keyOf(hit), hit])).values()];

	const tickets = hits.filter((hit) => hit.kind === "ticket").filter(({ taskId }) => tasks[taskId] !== undefined);
	const said = hits.filter((hit) => hit.kind === "message");
	return (
		<div data-chief-search="ready">
			{tickets.length === 0 ? null : (
				<section data-chief-section="found-tickets">
					<h3 data-chief-head="" tabIndex={-1}>
						{t("tickets")}
					</h3>
					{tickets.map((hit) => (
						<div data-chief-found={hit.taskId} key={hit.taskId}>
							{rowOf(tasks[hit.taskId]!)}
							<div className={styles.foundMore}>
								{hit.snippet === "" ? null : (
									<p>
										<Marked text={hit.snippet} words={words} />
									</p>
								)}
								<ToConversation again={again} hit={hit} ticket={tasks[hit.taskId]!} workspace={workspace} />
							</div>
						</div>
					))}
				</section>
			)}
			{said.length === 0 ? null : (
				<section data-chief-section="found-messages">
					<h3 data-chief-head="" tabIndex={-1}>
						{t("messagesFound")}
					</h3>
					{said.map((hit) => (
						<WhileReadable key={keyOf(hit)} onLost={again} session={hit.session}>
							<Message hit={hit} words={words} />
						</WhileReadable>
					))}
				</section>
			)}
			{tickets.length + said.length > 0 || page.messages === "failed" ? null : (
				<output className={styles.empty} data-chief-search-none="">
					{t("nothingFound")}
				</output>
			)}
			{failed}
			{page.next === null || failed !== null ? null : (
				<button className={styles.more} data-chief-search-more="" onClick={more} type="button">
					{t("searchMore")}
				</button>
			)}
			{page.messages === "first" && page.next === null ? (
				<p className={styles.empty}>{t("searchFirst", MESSAGES_MAX)}</p>
			) : null}
			{page.messages === "failed" ? (
				<div className={styles.searchNote} data-chief-search-messages="failed">
					<output className={styles.quiet}>{t("messagesFailed")}</output>
					<Act data-chief-search-again="" look="line" onClick={again}>
						{t("searchAgain")}
					</Act>
				</div>
			) : null}
		</div>
	);
}

/** From a ticket that was found to its conversation, or why there is no way. */
function ToConversation({
	hit: { reach, session },
	ticket,
	workspace,
	again,
}: {
	readonly hit: TicketHit;
	readonly ticket: PageTicket;
	readonly workspace: WorkspaceId;
	readonly again: () => void;
}) {
	const { t } = useMessages(messages);
	const open = useOpenThread();
	const unavailable = <p data-chief-reach="unavailable">{t("conversationUnavailable")}</p>;
	if (reach === "none") return null;
	if (reach === "archived" && ticket.childSession !== null)
		return <Archived again={again} session={ticket.childSession} workspace={workspace} />;
	if (session === null) return unavailable;
	return (
		<WhileReadable onLost={again} otherwise={unavailable} session={session}>
			<Act data-chief-found-open="" onClick={() => open(session)}>
				{t("openThread")}
			</Act>
		</WhileReadable>
	);
}

/** Nobody can read an archived session, so who may restore it does that first. */
function Archived({
	session,
	workspace,
	again,
}: {
	readonly session: SessionId;
	readonly workspace: WorkspaceId;
	readonly again: () => void;
}) {
	const { t } = useMessages(messages);
	const place = useWorkspace(workspace, NOTHING);
	const held = place.kind === "ready" ? place.held : undefined;
	const action = useAction(held);
	const move = held?.can.move;
	return (
		<div data-chief-reach="archived">
			<p>{t("conversationArchived")}</p>
			{move === undefined ? null : (
				<Act
					data-chief-restore=""
					disabled={action.pending}
					onClick={async () => {
						const result = await action.run((ctx) =>
							move.archiveWorkspace({ workspace: session, archived: false }, ctx),
						);
						if (result.kind === "done") again();
					}}
				>
					{t("restoreConversation")}
				</Act>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

type MessageLinkProps = {
	readonly to: Pick<Source, "session" | "conversation" | "entry" | "title">;
	readonly children: (title: string) => ReactNode;
} & Record<`data-${string}`, string>;

/** A link to one message, which asks for its conversation as it is pressed. */
function MessageLink({ to: { session, conversation, entry, title }, children, ...data }: MessageLinkProps) {
	const { t } = useMessages(messages);
	const press = usePressThread();
	const name = title || t("conversation");
	return (
		<TranscriptEntryLink conversation={conversation} entry={entry} session={session}>
			{(href) => (
				<a
					{...data}
					className={styles.foundMessage}
					href={href}
					onClick={(event) => followsHere(event) && press(session, { conversation, name })}
				>
					{children(name)}
				</a>
			)}
		</TranscriptEntryLink>
	);
}

function Message({ hit, words }: { readonly hit: MessageHit; readonly words: readonly string[] }) {
	return (
		<MessageLink data-chief-message={hit.entry} to={hit}>
			{(title) => (
				<>
					<strong>{title}</strong>
					<TimeAgo at={hit.messageAt} className={styles.time} />
					<span>
						<Marked text={hit.snippet} words={words} />
					</span>
				</>
			)}
		</MessageLink>
	);
}

/** `text` with the words that were searched for marked. */
function Marked({ text, words }: { readonly text: string; readonly words: readonly string[] }) {
	const parts: ReactNode[] = [];
	let end = 0;
	for (const { 0: token, index } of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)) {
		if (!words.some((word) => foldName(token).startsWith(word))) continue;
		parts.push(text.slice(end, index), <strong key={index}>{token}</strong>);
		end = index + token.length;
	}
	return [...parts, text.slice(end)];
}

/** The messages an agent's `cite` names, each a link for those who may read it. */
export const CITE_CARD: ToolCard = {
	describe: () => ({ kind: "tool", verb: messages.message("cited") }),
	running: () => ({ kind: "tool", verb: messages.message("citing") }),
	standalone: true,
	item: Cited,
};

function Cited({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const held = useChief(call.session);
	const given = call.subject ?? (call.args.kind === "object" ? call.args.value : undefined);
	// One that failed names nothing it may show.
	if (call.status !== "done" || !Array.isArray(given?.messages) || held === undefined) return null;
	return (
		<section className={styles.news} data-chief-sources="">
			<p className={styles.quiet}>
				<ChiefIcon /> {t("sources")}
			</p>
			<BoardOf session={call.session}>
				<SourceLinks held={held} names={(given.messages as string[]).join(" ")} />
			</BoardOf>
		</section>
	);
}

/** What each of `names` stands for is asked as the reader, so a transcript holds none of it. */
function SourceLinks({ held, names }: { readonly held: HeldChief; readonly names: string }) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const [found, setFound] = useState<{ readonly sources?: readonly (Source | null)[]; readonly error?: string }>();
	const resolve = held.can.read?.sources;
	const load = async (signal?: AbortSignal) => {
		const args = { messages: names.split(" ") };
		const answer = await overlap((ctx) => resolve!(args, signal ? withAbortSignal(signal, ctx) : ctx));
		if (signal?.aborted) return;
		setFound(answer.kind === "done" ? { sources: answer.value } : { error: "error" in answer ? answer.error : "" });
	};
	const first = useEffectEvent(load);
	useEffect(() => {
		if (resolve === undefined) return;
		const abort = new AbortController();
		void first(abort.signal);
		return () => abort.abort();
	}, [resolve]);
	const again = () => void load();
	if (found === undefined) return null;
	if (found.sources === undefined)
		return (
			<div data-chief-sources-failed="">
				<ErrorLine text={found.error || t("sourcesFailed")} />
				<Act data-chief-sources-again="" look="line" onClick={again}>
					{t("searchAgain")}
				</Act>
			</div>
		);
	const gone = (
		<p className={styles.quiet} data-chief-source-gone="">
			{t("sourceUnavailable")}
		</p>
	);
	return found.sources.map((source, at) => {
		const key = names.split(" ")[at];
		return source === null ? (
			<div key={key}>{gone}</div>
		) : (
			<WhileReadable key={key} onLost={again} otherwise={gone} session={source.session}>
				<MessageLink data-chief-source-message={source.entry} to={source}>
					{(title) => (
						<>
							<strong>{title}</strong>
							<span>{source.text}</span>
						</>
					)}
				</MessageLink>
			</WhileReadable>
		);
	});
}
