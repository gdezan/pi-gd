// What a search of the project's tickets and conversations takes and answers, and what a read of one conversation does.
import {
	arr,
	bool,
	described,
	EpochMs,
	int,
	nul,
	obj,
	oneOf,
	opt,
	QUERY_MAX,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { HistoryEntryId, MatchFields } from "@earendil-works/pi-roam/v1/search";

/** The most messages Pi Roam's own search answers, over every project the person can read. */
export const MESSAGES_MAX = 100;
/** The most of one message in a page of a read. */
export const TEXT_MAX = 4_000;
/** The most of a message that is read alone. */
export const ALONE_MAX = 40_000;

export const SearchArgs = obj({
	query: str({ max: QUERY_MAX }),
	limit: opt(int({ min: 1, max: 100 })),
	/** `next` of the page before. */
	cursor: opt(str({ max: 500 })),
});
export type SearchArgs = Static<typeof SearchArgs>;

/** Whether the caller can read a ticket's conversation. `unavailable` says neither why nor which session. */
export const Reach = oneOf("open", "archived", "unavailable", "none");
export type Reach = Static<typeof Reach>;

export const TicketHit = obj({
	kind: oneOf("ticket"),
	taskId: str(),
	title: str(),
	/** The words around the match; empty where only the title has it. */
	snippet: str(),
	reach: Reach,
	/** Only where `reach` is `open`. */
	session: union([SessionId, nul()]),
});
export type TicketHit = Static<typeof TicketHit>;

export const MessageHit = obj({
	kind: oneOf("message"),
	...MatchFields,
	/** The session's name. */
	title: str(),
	taskId: opt(str()),
});
export type MessageHit = Static<typeof MessageHit>;

export const SearchPage = obj({
	/** The tickets first, those with the words in the title before the others and the newest first, then the messages, the best first. */
	hits: arr(union([TicketHit, MessageHit])),
	next: union([str(), nul()]),
	/**
	 * `first`: only the best `MESSAGES_MAX` of the whole Pi were looked at. `people`: Pi Roam searches messages across
	 * sessions for people only.
	 */
	messages: oneOf("searched", "first", "people", "failed"),
});
export type SearchPage = Static<typeof SearchPage>;

/**
 * A page of a conversation, or a message in it, by a name that says nothing of either. An agent's calls and their results
 * stay in its transcript for everyone who may read that, now or later, so they hold these alone. What is behind one is
 * read by whoever may read the conversation, at the time.
 */
export const PageRef = str({ pattern: "^chief-page-[0-9a-f]{20}$" });
export const MessageRef = str({ pattern: "^chief-page-[0-9a-f]{20}/[0-9]{1,2}$" });

/** One of `session`, `more` and `from`. */
export const ReadArgs = obj({
	session: opt(
		described(SessionId, "A ticket's `childSession`, or one of Chief's conversations: its newest messages"),
	),
	conversation: opt(described(ConversationKey, "With `session`: one of its subagents'. Left out: the main one")),
	more: opt(described(PageRef, "A page that has `more`: goes on where it ended, with its `query`")),
	from: opt(described(MessageRef, "Reads forward from this message, itself included")),
	query: opt(described(str({ min: 1, max: QUERY_MAX }), "Only messages with all these words")),
	limit: opt(int({ min: 1, max: 50 })),
});
export type ReadArgs = Static<typeof ReadArgs>;

export const PageMade = obj({ page: PageRef });

export const ReadPage = obj({
	title: str(),
	/** Oldest first. */
	messages: arr(
		obj({
			message: MessageRef,
			role: oneOf("user", "assistant"),
			at: EpochMs,
			text: str(),
			/** `text` is only the start. */
			cut: bool(),
		}),
	),
	more: bool(),
});
export type ReadPage = Static<typeof ReadPage>;

/** `page` only where `reach` is `open` and the caller does not have it yet. */
export const PageRead = obj({ reach: Reach, page: opt(ReadPage) });

/** A message an agent cites, for a reader who may read it now. */
export const Source = obj({
	session: SessionId,
	conversation: ConversationKey,
	entry: HistoryEntryId,
	title: str(),
	text: str(),
});
export type Source = Static<typeof Source>;
