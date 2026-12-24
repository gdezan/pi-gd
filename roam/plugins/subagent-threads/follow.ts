// Follows the conversations of a session's subagents while the session's worker runs.
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationView,
	type EntryRecord,
	InboxDoc,
	type InboxState,
	LiveDoc,
	type LiveState,
	type WatchCall,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Activity, End, Line } from "./contract.ts";
import {
	activityIn,
	linesOf,
	type Mark,
	markOf,
	queuedIn,
	type Report,
	reportIn,
	reportOf,
	withReports,
} from "./lines.ts";

/** Output streams many commits a second; a line needs few. */
const TELL_MS = 150;
const PAGE = 200;

/** What the page follows. */
export type Told = { readonly lines: Line[]; readonly ends: End[] };

export type Now = Told & {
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

type Reader = {
	readonly view: (view: ConversationView) => void;
	readonly entry: (entry: EntryRecord) => void;
	/** Every entry was given. */
	readonly read: () => void;
	readonly failed: () => void;
};

/** The main conversation, read for the reports in it. */
type Main = { readonly key: ConversationKey; readonly reports: Map<number, Report>; read: boolean; detach: () => void };

export class Follower {
	readonly #tell: (told: Told) => void;
	readonly #context: Context;
	#checks: Readonly<Record<string, number>> = {};
	readonly #subagents = new Map<ConversationKey, Subagent>();
	#main: Main | undefined;
	#harness: OpenHarness | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(tell: (told: Told) => void, context: Context) {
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
		if (this.#subagents.size > 0 && this.#main?.key !== settings.main) this.#followMain(harness, settings.main);
		this.#changed();
	}

	/** The lines as they are at this moment; `undefined` while a conversation is still read. */
	now(): Now | undefined {
		const all = [...this.#subagents];
		if (this.#harness === undefined || all.some(([, { read }]) => !read) || this.#main?.read === false)
			return undefined;
		const lines = all.map(([conversation, subagent]) =>
			linesOf({ conversation, ...subagent, checkAt: this.#checks[conversation] ?? 0 }),
		);
		return {
			...withReports(
				lines.flat(),
				[...(this.#main?.reports.values() ?? [])].sort((a, b) => a.entry - b.entry),
			),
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

	/** The whole report of an entry of the main conversation. */
	reported(entry: number): string {
		return this.#main?.reports.get(entry)?.text ?? "";
	}

	close(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		for (const { detach } of this.#subagents.values()) detach();
		this.#subagents.clear();
		this.#main?.detach();
		this.#main = undefined;
	}

	#followMain(harness: OpenHarness, key: ConversationKey): void {
		this.#main?.detach();
		const main: Main = { key, reports: new Map(), read: false, detach: () => {} };
		this.#main = main;
		const record = (entry: EntryRecord) => {
			const report = main.reports.has(entry.id) ? undefined : reportIn(entry);
			if (report !== undefined) main.reports.set(entry.id, report);
			return report !== undefined;
		};
		main.detach = this.#read(harness, key, {
			view: (view) => {
				if (view.entries.filter(record).length > 0) this.#changed();
			},
			entry: record,
			read: () => {
				main.read = true;
				this.#changed();
			},
			failed: () => {
				if (this.#main === main) this.#main = undefined;
			},
		});
	}

	#follow(harness: OpenHarness, key: ConversationKey, name: string, archived: boolean): void {
		const id = conversationId(key);
		const subagent: Subagent = {
			name,
			archived,
			model: null,
			marks: new Map(),
			queued: [],
			live: undefined,
			activity: null,
			read: false,
			detach: () => {},
		};
		this.#subagents.set(key, subagent);
		// A fork's view starts with the entries of the conversation it came from.
		const record = (entry: EntryRecord) => {
			if (entry.conversationId !== id || subagent.marks.has(entry.id)) return;
			const mark = markOf(entry);
			if (mark !== undefined) subagent.marks.set(entry.id, mark);
		};
		subagent.detach = this.#read(harness, key, {
			view: (view) => {
				view.entries.forEach(record);
				subagent.model = modelIn(view);
				subagent.queued = queuedIn(view.docs[InboxDoc.definition.kind] as Readonly<InboxState> | undefined);
				subagent.live = view.docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
				subagent.activity =
					activityIn(subagent.live, subagent.marks) ?? (subagent.live?.run ? subagent.activity : null);
				this.#changed();
			},
			entry: record,
			read: () => {
				subagent.marks = new Map([...subagent.marks].sort(([a], [b]) => a - b));
				subagent.read = true;
				this.#changed();
			},
			// The next change of the settings follows it again.
			failed: () => {
				this.#subagents.delete(key);
				this.#changed();
			},
		});
	}

	/** Reads conversation `key` as it is and goes, then every entry it had before; answers what ends that. */
	#read(harness: OpenHarness, key: ConversationKey, to: Reader): () => void {
		const id = conversationId(key);
		let attached = true;
		let detachView = () => {};
		const read = async () => {
			let advanced = false;
			const watched = await harness.durable.observeConversation(
				id,
				{
					advance: (call: WatchCall<ConversationView>) => {
						if (call.kind !== "value" || !attached) return;
						advanced = true;
						to.view(call.value);
					},
					end: () => {},
				},
				this.#context,
				{ min: 20, max: 60 },
			);
			if (!attached) return watched.detach();
			detachView = watched.detach;
			if (!advanced) to.view(watched.value);
			const conversation = await harness.durable.conversation(id, this.#context);
			let cursor: Parameters<NonNullable<typeof conversation>["entries"]>[2];
			do {
				const page = await conversation!.entries({ order: "ascending" }, PAGE, cursor, this.#context);
				page.items.forEach(to.entry);
				cursor = page.next;
			} while (cursor !== undefined && attached);
			if (attached) to.read();
		};
		const detach = () => {
			attached = false;
			detachView();
		};
		read().catch((error: unknown) => {
			if (harness.closing || !attached) return;
			detach();
			reportError(`subagent-threads: conversation ${key}`, error, this.#context);
			to.failed();
		});
		return detach;
	}

	#changed(): void {
		this.#timer ??= setTimeout(() => {
			this.#timer = undefined;
			const now = this.now();
			if (now !== undefined) this.#tell({ lines: now.lines, ends: now.ends });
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
