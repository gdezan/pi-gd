// The lines of a session's subagents: one for each time the main agent put one to work. Data only: every facet imports it.
import {
	agentTool,
	arr,
	bool,
	type EpochMs,
	int,
	lit,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { threadsPlugin } from "./plugin.ts";

// Only a namespace for the tool: the lines are read from the conversations.
export const ThreadsKind = threadsPlugin.thing("lines", { version: 1, ticks: {} });

/** The tool that ends a checkpoint's turn with nothing to show, by the name agents call it. */
export const ALL_WELL = agentTool(ThreadsKind.name, "all-well");

/** The longest time to a checkpoint, in minutes. */
export const CHECK_MAX = 240;

/** The most of a message's start a line keeps; the whole text is one `report` away. */
export const START_MAX = 240;

const Activity = union([
	obj({ kind: lit("thinking") }),
	obj({ kind: lit("compacting") }),
	/** `args`: the call's short plain arguments, enough for the tool's own words about it. */
	obj({ kind: lit("tool"), tool: str(), args: map(union([str(), num(), bool()])) }),
]);
export type Activity = Static<typeof Activity>;

export const Line = obj({
	conversation: ConversationKey,
	name: str(),
	model: union([ModelChoice, nul()]),
	/** Which of the subagent's lines: 0 for its start, then one for each message that put it back to work. */
	at: int({ min: 0 }),
	/** The start of the message that began it. */
	asked: str(),
	state: oneOf("working", "asks", "done", "failed", "stopped"),
	activity: union([Activity, nul()]),
	/** What it waits for a person to answer; `""` unless it asks. */
	question: str(),
	/** The first line of its answer, or why it failed; `""` until it ended. */
	said: str(),
	/** Its answer says more than `said`. */
	more: bool(),
	/** The messages that reached it while it worked, oldest first, by their first line. */
	notes: arr(obj({ by: str(), text: str() })),
	startedAt: int<EpochMs>({ min: 0 }),
	/** 0 until it ended. */
	endedAt: int<EpochMs>({ min: 0 }),
	/** When the main agent looks at it next; 0 when it set no time. */
	checkAt: int<EpochMs>({ min: 0 }),
});
export type Line = Static<typeof Line>;

/** The subagents of one session, served by the session's worker. */
export const SessionLines = threadsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** `null` until the worker has read the conversations. */
	state: { lines: union([arr(Line), nul()]) },
	methods: {
		/** What the subagent said at the end of a line, whole; `""` when it said nothing. */
		report: method(obj({ conversation: ConversationKey, at: int({ min: 0 }) }), str()),
		/** The lines as they are at this moment, a subagent started just now among them. */
		activity: method(obj({}), arr(Line)),
		/** Wakes the main agent in `minutes` if subagent `name` still works then; answers when. */
		checkIn: method(obj({ name: str({ max: 200 }), minutes: num({ min: 0, max: CHECK_MAX }) }), int<EpochMs>()),
	},
	ticks: { read: { gives: ["lines", "report", "activity"] }, send: { gives: ["read", "checkIn"] } },
});
