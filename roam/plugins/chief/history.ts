// The project's earlier work: a search of its tickets and messages, and a read of one conversation. Who may see a
// conversation is asked of Pi Roam at each call, for the caller, and never taken from the board.
import { randomBytes } from "node:crypto";
import {
	ArchivedPlace,
	type Caller,
	callerKeyOf,
	eq,
	type FacetHost,
	foldName,
	isChordError,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	type Static,
	str,
	ThingId,
	union,
	until,
	type WorkspaceId,
	withTicks,
	wordsOf,
} from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { SessionSearch } from "@earendil-works/pi-roam/v1/search";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Board, Ticket } from "./contract.ts";
import {
	ALONE_MAX,
	MESSAGES_MAX,
	type MessageHit,
	type PageRead,
	type Reach,
	type ReadArgs,
	type ReadPage,
	type SearchArgs,
	type SearchPage,
	type Source,
	TEXT_MAX,
	type TicketHit,
} from "./history-contract.ts";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, infoOf, projectOf, refused } from "./project-board.ts";
import { agentOf, presenceOf } from "./thread.ts";

type EntryId = Source["entry"];
type Said = Omit<ReadPage["messages"][number], "message" | "cut">;
type Entry = Pick<EntryRecord, "id" | "kind" | "data" | "model">;

const SNIPPET_BEFORE = 60;
const SNIPPET_MAX = 220;
/** Entries a page of a transcript has at most, and how many pages one read looks through for its messages. */
const PAGE = 100;
const PAGES = 10;

/** Whether `caller` may read the session's transcript now. An archived or removed one nobody may. */
async function mayRead(session: SessionId, caller: Caller, root: Call): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf(caller) });
	try {
		return access.state.value.kind === "live" && access.answer.value?.ticks.includes("read") === true;
	} finally {
		access.release();
	}
}

/** Who asks, and the call they made, which asks Pi Roam as them. */
type Reader = { readonly caller: Caller; readonly ctx: Call };

/** A session can move to another project, where it is no longer this one's to show. */
async function isWithin(place: WorkspaceId, project: WorkspaceId, root: Call): Promise<boolean> {
	for (let at: WorkspaceId | null = place; at !== null; at = (await infoOf(at, root)).parent)
		if (at === project) return true;
	return false;
}

/** Where an archived session would come back. Pi Roam tells only those who would see it there, and never the server. */
async function archivedIn(session: SessionId, ctx: Call): Promise<WorkspaceId | undefined> {
	try {
		const place = await ctx.get(ArchivedPlace, { workspace: session });
		try {
			return place.parent.value;
		} finally {
			place.release();
		}
	} catch (error) {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	}
}

async function reachOf(
	session: SessionId | null,
	{ caller, ctx }: Reader,
	project: WorkspaceId,
	root: Call,
): Promise<Reach> {
	if (session === null) return "none";
	if (await mayRead(session, caller, root)) return (await isWithin(session, project, root)) ? "open" : "unavailable";
	if ((await presenceOf(session, root)) !== "archived") return "unavailable";
	const parent = await archivedIn(session, ctx);
	return parent !== undefined && (await isWithin(parent, project, root)) ? "archived" : "unavailable";
}

/** All that the board shows of a ticket in words, its title apart. What its thread was not told yet is left out. */
function textsOf(ticket: Ticket): readonly string[] {
	const { goal, context, constraints, done, proof, latestReport: report, review, questions, resolvedReason } = ticket;
	const { designWishes = [] } = ticket;
	return [
		goal,
		context,
		constraints,
		done,
		proof,
		report?.briefing,
		report?.outcome,
		report?.evidence,
		report?.notVerified,
		...questions.flatMap(({ question, questionDetail, options = [], reason, holdsUp, answer }) => [
			question,
			questionDetail,
			...options.flatMap(({ label, detail }) => [label, detail]),
			reason,
			holdsUp,
			answer?.choice,
			answer?.customText,
		]),
		...designWishes.map(({ words }) => words),
		review?.note,
		resolvedReason,
	].filter((text) => text !== undefined && text.trim() !== "") as string[];
}

const startsIn = (text: string, words: readonly string[]) => {
	const own = wordsOf(text);
	return words.filter((word) => own.some((each) => each.startsWith(word)));
};

/** The part of `text` around the first of `words`. */
function snippetOf(text: string, words: readonly string[]): string {
	const token = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)].find(([each]) =>
		words.some((word) => foldName(each).startsWith(word)),
	);
	const start = Math.max(0, (token?.index ?? 0) - SNIPPET_BEFORE);
	const from = start === 0 ? 0 : text.indexOf(" ", start) + 1 || start;
	const part = text.slice(from, from + SNIPPET_MAX);
	return `${from > 0 ? "…" : ""}${part}${from + SNIPPET_MAX < text.length ? "…" : ""}`.replace(/\s+/g, " ");
}

/** The tickets that have every word, each with the text that has the most of them. */
function ticketsWith({ tasks }: Board, words: readonly string[]) {
	const found = Object.values(tasks).flatMap((ticket) => {
		const inTitle = startsIn(ticket.title, words);
		const texts = textsOf(ticket).map((text) => ({ text, has: startsIn(text, words) }));
		const has = new Set([...inTitle, ...texts.flatMap((each) => each.has)]);
		if (!words.every((word) => has.has(word))) return [];
		const best = texts.reduce<(typeof texts)[number] | undefined>(
			(most, each) => (each.has.length > (most?.has.length ?? 0) ? each : most),
			undefined,
		);
		const whole = inTitle.length === new Set(words).size;
		return [{ ticket, whole, snippet: best === undefined ? "" : snippetOf(best.text, words) }];
	});
	return found.sort(
		(a, b) =>
			Number(b.whole) - Number(a.whole) ||
			// Not by its last change, which would move a ticket past the page being read.
			b.ticket.createdAt - a.ticket.createdAt ||
			(a.ticket.id < b.ticket.id ? 1 : -1),
	);
}

/** The project's messages that Pi Roam finds for the person who asks, by what they may read now. */
async function messagesWith(
	side: BoardSide,
	caller: Caller,
	query: string,
	ctx: Call,
): Promise<{ readonly hits: readonly MessageHit[]; readonly messages: SearchPage["messages"] }> {
	if (caller.kind !== "person") return { hits: [], messages: "people" };
	try {
		const [search, project] = await Promise.all([
			ctx.get(SessionSearch, {}),
			side.host.root((root) => projectOf(side, root), ctx),
		]);
		const found = await search.search({ query, limit: MESSAGES_MAX }, ctx);
		const byThread = new Map(
			Object.values(side.board.value.value.tasks).map(({ id, childSession }) => [childSession, id]),
		);
		const hits = found
			.filter(({ place }) => place.path.some(({ workspace }) => workspace === project))
			.map(({ place, ...match }): MessageHit => {
				const taskId = byThread.get(match.session);
				return { kind: "message", ...match, title: place.title, ...(taskId === undefined ? {} : { taskId }) };
			});
		return { hits, messages: found.length < MESSAGES_MAX ? "searched" : "first" };
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		reportError("chief: searching the messages", error, ctx);
		return { hits: [], messages: "failed" };
	}
}

const SEARCH_LIMIT = 20;

export async function searchHistory(
	side: BoardSide,
	caller: Caller,
	{ query, limit = SEARCH_LIMIT, cursor }: SearchArgs,
	ctx: Call,
): Promise<SearchPage> {
	const words = wordsOf(query);
	if (words.length === 0 || side.isPis.value) return { hits: [], next: null, messages: "searched" };
	const { hits: said, messages } = await messagesWith(side, caller, query, ctx);
	const all = [...ticketsWith(side.board.value.value, words), ...said];
	const keyOf = (hit: (typeof all)[number]) =>
		"ticket" in hit ? hit.ticket.id : `${hit.session}/${hit.conversation}/${hit.entry}`;
	const start = cursor === undefined ? 0 : afterCursor(cursor, all.map(keyOf));
	const page = all.slice(start, start + limit);
	const hits = await side.host.root(async (root) => {
		const project = await projectOf(side, root);
		return Promise.all(
			page.map(async (hit): Promise<TicketHit | MessageHit> => {
				if (!("ticket" in hit)) return hit;
				const { id: taskId, title, childSession } = hit.ticket;
				const reach = await reachOf(childSession, { caller, ctx }, project, root);
				const session = reach === "open" ? childSession : null;
				return { kind: "ticket", taskId, title, snippet: hit.snippet, reach, session };
			}),
		);
	}, ctx);
	const end = start + page.length;
	return { hits, next: end < all.length ? `${end} ${keyOf(page.at(-1)!)}` : null, messages };
}

/** Behind the last hit of the page before, or where that stood if it is gone. */
function afterCursor(cursor: string, keys: readonly string[]): number {
	const [, end, key] = /^(\d+) (.+)$/.exec(cursor) ?? [];
	if (key === undefined) throw refused("`cursor` is `next` of the page before", "errorCursor");
	const at = keys.indexOf(key);
	return at === -1 ? Math.max(0, Number(end) - 1) : at + 1;
}

/** What a person or an agent said in an entry; tool calls, results and what Pi adds to a message are left out. */
function saidIn(entry: Entry): Said | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "user" && message?.role !== "assistant") return undefined;
	const isInput = entry.kind === INPUT_ENTRY;
	if (message.role === "user" ? !isInput && entry.kind !== "pi.user" : entry.kind !== "pi.assistant") return undefined;
	const { content } = message;
	const parts = typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
	const text = (isInput ? saidParts<(typeof parts)[number]>(parts, entry) : parts)
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n\n");
	if (text.trim() === "") return undefined;
	return { role: message.role, at: message.timestamp as Said["at"], text };
}

/** What a page names: which messages, never what they say. */
type Kept = {
	readonly session: SessionId;
	readonly conversation: Source["conversation"];
	readonly entries: readonly EntryId[];
	readonly query?: string;
	readonly forward: boolean;
	/** Read alone, so nearly whole. */
	readonly alone: boolean;
	/** The next entry to look at; `null`: none is left. */
	readonly next: number | null;
};

const Pages = chiefPlugin.table("conversation-pages", {
	version: 1,
	/** `kept`: a `Kept`, as JSON. */
	columns: { thing: str<ThingId>(), page: str(), kept: str() },
	key: ["thing", "page"],
});

/** Server code of this plugin only: it checks no caller. */
export const PageStore = chiefPlugin.local("page-store", {
	version: 1,
	params: {},
	members: {
		keep: method(obj({ thing: ThingId, page: str(), kept: str() })),
		find: method(obj({ thing: ThingId, page: str() }), union([str(), nul()])),
		clear: method(obj({ thing: ThingId })),
	},
});

export function servePages(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PageStore, (_params, self) => {
		const pages = self.table(Pages);
		return {
			keep: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(pages, row);
					return null;
				}, ctx),
			find: (key, ctx) => self.tx(async (tx) => (await tx.get(pages, key))?.kept ?? null, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(pages, (row) => eq(row.thing, thing));
					return null;
				}, ctx),
		};
	});
}

async function keptOf({ thing }: BoardSide, page: string, root: Call): Promise<Kept | undefined> {
	const kept = await (await root.get(PageStore, {})).find({ thing, page }, root);
	return kept === null ? undefined : (JSON.parse(kept) as Kept);
}

/** The page a message is named after, and the message's place in it. */
const placeIn = (message: string) => {
	const [page, at] = message.split("/") as [string, string];
	return { page, at: Number(at) - 1 };
};

/** What the caller can do with a conversation of the project's Chief or of one of its tickets; no other counts. */
async function reachIn(side: BoardSide, session: SessionId, reader: Reader, root: Call): Promise<Reach> {
	const { chief, tasks } = side.board.value.value;
	const ours =
		chief.session === session ||
		chief.past.some((each) => each.session === session) ||
		Object.values(tasks).some(({ childSession }) => childSession === session);
	return ours ? reachOf(session, reader, await projectOf(side, root), root) : "unavailable";
}

const conversationIn = async ({ session, conversation }: Pick<Kept, "session" | "conversation">, root: Call) =>
	withTicks(await root.get(AgentConversation, { session, conversation }), "read")!;

const noConversation = () => refused("that conversation is not available to you", "errorNoConversation");

/** Where a read begins, and what it looks for. */
async function startOf(
	side: BoardSide,
	{ session, conversation, more, from, query }: ReadArgs,
	root: Call,
): Promise<Omit<Kept, "entries" | "alone" | "conversation"> & { readonly conversation?: Kept["conversation"] }> {
	if ([session, more, from].filter((each) => each !== undefined).length !== 1)
		throw refused("give one of `session`, `more` and `from`", "errorReadFrom");
	const asked = query === undefined ? {} : { query };
	if (session !== undefined)
		return { session, ...(conversation === undefined ? {} : { conversation }), ...asked, forward: false, next: null };
	if (more !== undefined) {
		const kept = await keptOf(side, more, root);
		if (kept === undefined) throw noConversation();
		return kept;
	}
	const { page, at } = placeIn(from!);
	const kept = await keptOf(side, page, root);
	const entry = kept?.entries[at];
	if (kept === undefined || entry === undefined) throw noConversation();
	return { session: kept.session, conversation: kept.conversation, ...asked, forward: true, next: entry };
}

/** Finds messages the caller may read, and answers a name for them. */
export async function readConversation(
	side: BoardSide,
	reader: Reader,
	args: ReadArgs,
	root: Call,
): Promise<{ readonly page: string }> {
	const { limit = 20, more: goesOn } = args;
	const start = await startOf(side, args, root);
	const { session, query, forward } = start;
	/** A session of elsewhere, a removed one and one the caller may not read all answer the same. */
	const check = async () => {
		const reach = await reachIn(side, session, reader, root);
		if (reach === "archived") throw refused("that conversation is archived; restore it to read it", "errorArchived");
		if (reach !== "open") throw noConversation();
	};
	await check();
	const agent = await agentOf(session, root);
	const conversation = start.conversation ?? (await until(agent.main, (main) => main !== null, root))!;
	const held = await conversationIn({ session, conversation }, root);
	const words = wordsOf(query ?? "");
	const entries: EntryId[] = [];
	let at: number | null = start.next;
	let more = goesOn === undefined || at !== null;
	for (let looked = 0; more && looked < PAGES && entries.length < limit; looked++) {
		const bound = at === null ? {} : { [forward ? "minEntry" : "maxEntry"]: at as EntryId };
		const order = forward ? "ascending" : "descending";
		const { items, more: beyond } = await held.entries({ ...bound, order, limit: PAGE }, root);
		more = beyond;
		// A page has its newest entry last, whichever way it was asked for.
		const walked = forward ? (items as readonly Entry[]) : (items as readonly Entry[]).toReversed();
		for (const [place, entry] of walked.entries()) {
			at = entry.id + (forward ? 1 : -1);
			const said = saidIn(entry);
			if (said === undefined || startsIn(said.text, words).length < words.length) continue;
			entries.push(entry.id);
			if (entries.length < limit) continue;
			more ||= place < items.length - 1;
			break;
		}
	}
	// It may have been taken away while its worker started.
	await check();
	if (!forward) entries.reverse();
	const kept: Kept = {
		session,
		conversation,
		entries,
		...(query === undefined ? {} : { query }),
		forward,
		alone: limit === 1,
		next: more && at !== null && at > 0 ? at : null,
	};
	const page = `chief-page-${randomBytes(10).toString("hex")}`;
	await (await root.get(PageStore, {})).keep({ thing: side.thing, page, kept: JSON.stringify(kept) }, root);
	return { page };
}

async function saidAt(
	{ entries, ...place }: Pick<Kept, "session" | "conversation" | "entries">,
	root: Call,
): Promise<readonly (Said | undefined)[]> {
	const held = await conversationIn(place, root);
	return Promise.all(
		entries.map(async (entry) => {
			const { items } = await held.entries({ minEntry: entry, maxEntry: entry, order: "ascending", limit: 1 }, root);
			const [found] = items as readonly Entry[];
			return found && saidIn(found);
		}),
	);
}

/** What is behind a page, for a caller who may read its conversation now. */
export async function pageFor(
	side: BoardSide,
	reader: Reader,
	{ page, known = false }: { readonly page: string; readonly known?: boolean },
	root: Call,
): Promise<Static<typeof PageRead>> {
	const kept = await keptOf(side, page, root);
	if (kept === undefined) return { reach: "unavailable" };
	const before = await reachIn(side, kept.session, reader, root);
	if (known || before !== "open") return { reach: before };
	const [said, { name: title }] = await Promise.all([saidAt(kept, root), infoOf(kept.session, root)]);
	const reach = await reachIn(side, kept.session, reader, root);
	if (reach !== "open") return { reach };
	const max = kept.alone ? ALONE_MAX : TEXT_MAX;
	const messages = said.flatMap((each, at) =>
		each === undefined
			? []
			: [{ message: `${page}/${at + 1}`, ...each, text: each.text.slice(0, max), cut: each.text.length > max }],
	);
	return { reach, page: { title, messages, more: kept.next !== null } };
}

/** The messages by name, each only for a caller who may read it now. */
export async function sourcesFor(
	side: BoardSide,
	reader: Reader,
	messages: readonly string[],
	root: Call,
): Promise<(Source | null)[]> {
	return Promise.all(
		messages.map(async (message) => {
			const { page, at } = placeIn(message);
			const kept = await keptOf(side, page, root);
			const entry = kept?.entries[at];
			if (kept === undefined || entry === undefined) return null;
			const { session, conversation } = kept;
			if ((await reachIn(side, session, reader, root)) !== "open") return null;
			const [[said], { name: title }] = await Promise.all([
				saidAt({ session, conversation, entries: [entry] }, root),
				infoOf(session, root),
			]);
			if (said === undefined || (await reachIn(side, session, reader, root)) !== "open") return null;
			return { session, conversation, entry, title, text: snippetOf(said.text, []) };
		}),
	);
}
