// Follows the conversations of a session's subagents while the session's worker runs.
import { type Context, reportError, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationView,
	InboxDoc,
	type InboxState,
	LiveDoc,
	type LiveState,
} from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Activity, End, Line } from "./contract.ts";
import { emptyHistory, followHistory, readReport } from "./history.ts";
import { activityIn, type History, type Input, linesOf, queuedIn, withReports } from "./lines.ts";

/** Output streams many commits a second; a line needs few. */
const TELL_MS = 150;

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
	history: History;
	queued: Input[];
	live: Readonly<LiveState> | undefined;
	activity: Activity | null;
	/** Its earlier entries are read. */
	read: boolean;
	detach: () => void;
};

type Main = { readonly key: ConversationKey; history: History; read: boolean; detach: () => void };

export class Follower {
	readonly #tell: (told: Told) => void;
	readonly #context: Context;
	#checks: Readonly<Record<string, number>> = {};
	readonly #subagents = new Map<ConversationKey, Subagent>();
	#main: Main | undefined;
	#harness: OpenHarness | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#opening = Promise.resolve();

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
			...withReports(lines.flat(), this.#main?.history.reports ?? []),
			starting: all.filter(([, { archived }], at) => !archived && lines[at]!.length === 0).map(([key]) => key),
		};
	}

	/** When each subagent is looked at next, by conversation. */
	checks(at: Readonly<Record<string, number>>): void {
		this.#checks = at;
		this.#changed();
	}

	async report(conversation: ConversationKey, at: number, context: Context) {
		const entry = this.#subagents.get(conversation)?.history.drafts[at]?.answer?.entry;
		return entry && this.#harness ? readReport(this.#harness, conversation, entry, context) : "";
	}

	async reported(entry: number, context: Context) {
		const main = this.#main;
		return this.#harness && main?.history.reports.some((r) => r.entry === entry)
			? readReport(this.#harness, main.key, entry, context)
			: "";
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
		const main: Main = { key, history: emptyHistory(), read: false, detach: () => {} };
		this.#main = main;
		main.detach = this.#read(
			harness,
			key,
			true,
			(history) => {
				main.history = history;
				main.read = true;
				this.#changed();
			},
			() => {
				if (this.#main === main) this.#main = undefined;
			},
		);
	}

	#follow(harness: OpenHarness, key: ConversationKey, name: string, archived: boolean): void {
		const subagent: Subagent = {
			name,
			archived,
			model: null,
			history: emptyHistory(),
			queued: [],
			live: undefined,
			activity: null,
			read: false,
			detach: () => {},
		};
		this.#subagents.set(key, subagent);
		subagent.detach = this.#read(
			harness,
			key,
			false,
			(history, view) => {
				subagent.history = history;
				subagent.model = modelIn(view);
				subagent.queued = queuedIn(view.docs[InboxDoc.definition.kind] as Readonly<InboxState> | undefined);
				subagent.live = view.docs[LiveDoc.definition.kind] as Readonly<LiveState> | undefined;
				subagent.activity =
					activityIn(subagent.live, history.calls) ?? (subagent.live?.run ? subagent.activity : null);
				subagent.read = true;
				this.#changed();
			},
			() => {
				this.#subagents.delete(key);
				this.#changed();
			},
		);
	}

	#read(
		harness: OpenHarness,
		key: ConversationKey,
		main: boolean,
		receive: (history: History, view: ConversationView) => void,
		failed: () => void,
	): () => void {
		const stop = new AbortController();
		const context = withAbortSignal(
			this.#context.abortSignal ? AbortSignal.any([this.#context.abortSignal, stop.signal]) : stop.signal,
			this.#context,
		);
		// A session can have hundreds of subagents. Only one backfill may hold a page of old tool outputs at a time.
		this.#opening = this.#opening
			.then(async () => {
				if (stop.signal.aborted) return;
				await followHistory(harness, key, main, context, receive);
			})
			.catch((error: unknown) => {
				if (harness.closing || context.abortSignal?.aborted) return;
				reportError(`subagent-threads: conversation ${key}`, error, this.#context);
				failed();
			});
		return () => stop.abort();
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
