// Follows the conversations of a session's subagents while the session's worker runs.
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationView,
	InboxDoc,
	type InboxState,
	LiveDoc,
	type LiveState,
	type WatchCall,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Activity, Line } from "./contract.ts";
import { activityIn, linesOf, type Mark, markOf, queuedIn, reportOf } from "./lines.ts";

/** Output streams many commits a second; a line needs few. */
const TELL_MS = 150;
const PAGE = 200;

export type Now = {
	readonly lines: Line[];
	/** The subagents whose first message has not arrived yet. */
	readonly starting: readonly ConversationKey[];
};

type Subagent = {
	name: string;
	archived: boolean;
	model: ModelChoice | null;
	/** By entry id, in the conversation's order. */
	marks: Map<number, Mark>;
	queued: Mark[];
	live: Readonly<LiveState> | undefined;
	activity: Activity | null;
	/** Its earlier entries are read. */
	read: boolean;
	detach: () => void;
};

export class Follower {
	readonly #tell: (lines: Line[]) => void;
	readonly #context: Context;
	#checks: Readonly<Record<string, number>> = {};
	readonly #subagents = new Map<ConversationKey, Subagent>();
	#harness: OpenHarness | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(tell: (lines: Line[]) => void, context: Context) {
		this.#tell = tell;
		this.#context = context;
	}

	/** Follows every subagent the settings name; an archived one keeps its lines. */
	sync(harness: OpenHarness | undefined, settings: SessionSettings | undefined | null): void {
		if (harness !== this.#harness) {
			this.close();
			this.#harness = harness;
		}
		if (harness === undefined || harness.closing || settings?.known !== true) return;
		for (const [key, { name, archived = false }] of settings.conversations) {
			if (name === undefined || key === settings.main) continue;
			const known = this.#subagents.get(key);
			if (known === undefined) this.#follow(harness, key, name, archived);
			else Object.assign(known, { name, archived });
		}
		this.#changed();
	}

	/** The lines as they are at this moment; `undefined` while a conversation is still read. */
	now(): Now | undefined {
		const all = [...this.#subagents];
		if (this.#harness === undefined || all.some(([, { read }]) => !read)) return undefined;
		const lines = all.map(([conversation, subagent]) =>
			linesOf({ conversation, ...subagent, checkAt: this.#checks[conversation] ?? 0 }),
		);
		return {
			lines: lines.flat(),
			starting: all.filter(([, { archived }], at) => !archived && lines[at]!.length === 0).map(([key]) => key),
		};
	}

	/** When each subagent is looked at next, by conversation. */
	checks(at: Readonly<Record<string, number>>): void {
		this.#checks = at;
		this.#changed();
	}

	report(conversation: ConversationKey, at: number): string {
		const subagent = this.#subagents.get(conversation);
		return subagent === undefined ? "" : reportOf(subagent.marks, at);
	}

	close(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		for (const { detach } of this.#subagents.values()) detach();
		this.#subagents.clear();
	}

	#follow(harness: OpenHarness, key: ConversationKey, name: string, archived: boolean): void {
		const id = conversationId(key);
		let attached = true;
		let detachView = () => {};
		const subagent: Subagent = {
			name,
			archived,
			model: null,
			marks: new Map(),
			queued: [],
			live: undefined,
			activity: null,
			read: false,
			detach: () => {
				attached = false;
				detachView();
			},
		};
		this.#subagents.set(key, subagent);
		const record = (view: ConversationView) => {
			for (const entry of view.entries) {
				// A fork's view starts with the entries of the conversation it came from.
				if (entry.conversationId !== id || subagent.marks.has(entry.id)) continue;
				const mark = markOf(entry);
				if (mark !== undefined) subagent.marks.set(entry.id, mark);
			}
			subagent.model = modelIn(view);
			subagent.queued = queuedIn(view.docs[InboxDoc.definition.kind] as Readonly<InboxState> | undefined);
			subagent.live = view.docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
			subagent.activity =
				activityIn(subagent.live, subagent.marks) ?? (subagent.live?.run ? subagent.activity : null);
			this.#changed();
		};
		const read = async () => {
			let advanced = false;
			const watched = await harness.durable.observeConversation(
				id,
				{
					advance: (call: WatchCall<ConversationView>) => {
						if (call.kind !== "value" || !attached) return;
						advanced = true;
						record(call.value);
					},
					end: () => {},
				},
				this.#context,
				{ min: 20, max: 60 },
			);
			if (!attached) return watched.detach();
			detachView = watched.detach;
			if (!advanced) record(watched.value);
			const conversation = await harness.durable.conversation(id, this.#context);
			const earlier = new Map<number, Mark>();
			let cursor: Parameters<NonNullable<typeof conversation>["entries"]>[2];
			do {
				const page = await conversation!.entries({ order: "ascending" }, PAGE, cursor, this.#context);
				for (const entry of page.items) {
					const mark = entry.conversationId === id ? markOf(entry) : undefined;
					if (mark !== undefined) earlier.set(entry.id, mark);
				}
				cursor = page.next;
			} while (cursor !== undefined && attached);
			for (const [entry, mark] of subagent.marks) earlier.set(entry, mark);
			subagent.marks = new Map([...earlier].sort(([a], [b]) => a - b));
			subagent.read = true;
			this.#changed();
		};
		read().catch((error: unknown) => {
			if (harness.closing || !attached) return;
			// The next change of the settings follows it again.
			subagent.detach();
			this.#subagents.delete(key);
			reportError(`subagent-threads: conversation ${key}`, error, this.#context);
			this.#changed();
		});
	}

	#changed(): void {
		this.#timer ??= setTimeout(() => {
			this.#timer = undefined;
			const now = this.now();
			if (now !== undefined) this.#tell(now.lines);
		}, TELL_MS);
	}
}

/** The model a conversation's agent uses; `null` while it has none. */
function modelIn(view: ConversationView): ModelChoice | null {
	const agent = view.docs["pi.agent"] as
		| { readonly model?: { readonly provider: string; readonly modelId: string }; readonly thinkingLevel?: string }
		| undefined;
	if (agent?.model === undefined) return null;
	const { provider, modelId } = agent.model;
	return { provider, model: modelId, thinking: agent.thinkingLevel ?? "off" } as ModelChoice;
}
