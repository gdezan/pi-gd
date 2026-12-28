// What happens between two steps of a pause's end or of a call: the steps in between are held open here, which no run of
// real workers can do.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import type { HookApi } from "@earendil-works/pi-roam/v1/worker";
import type { Paused } from "../contract.ts";
import { SPAWN } from "../helpers.ts";
import { providerPauses } from "../pauses.ts";

const PROVIDER = "claude";
const NAME = "worker-a";
const KEY = "7" as ConversationKey;
const model = { provider: PROVIDER, model: "m", thinking: "off" } as never;

/** A value that `until` can follow, without a host. */
function writable<T>(value: T) {
	const sinks = new Set<(call: { kind: "value"; value: T }) => unknown>();
	const source = {
		value,
		set: (next: T) => {
			source.value = next;
			for (const sink of [...sinks]) void sink({ kind: "value", value: next });
		},
		watch: async (context: Context) => {
			const { promise: closed, resolve } = Promise.withResolvers<{ kind: string }>();
			let own: ((call: { kind: "value"; value: T }) => unknown) | undefined;
			const stop = async () => {
				if (own !== undefined) sinks.delete(own);
				resolve({ kind: "stopped" });
			};
			context.abortSignal?.addEventListener("abort", stop, { once: true });
			const start = (sink: NonNullable<typeof own>) => {
				own = sink;
				sinks.add(sink);
			};
			return { value: source.value, closed, start, stop };
		},
	};
	return source;
}

function setUp() {
	const cooldowns = writable<Record<string, { resetAt: number }>>({});
	const coolUntil = (resetAt: number) => cooldowns.set({ [PROVIDER]: { resetAt } });
	/** Each count of those at work, open until the test answers it. */
	const counts: { free: (isFree: boolean) => void }[] = [];
	const conversations = new Map<ConversationKey, { name: string; model: never; archived?: boolean }>([
		[KEY, { name: NAME, model }],
	]);
	const usage = {
		granted: new Set(["read"]),
		state: writable({ kind: "live" }),
		cooldowns,
		usage: writable({ accounts: [{ provider: PROVIDER, name: "Claude" }] }),
	};
	type Entry = { part?: (held: unknown[]) => unknown };
	const self = {
		writable,
		contribute: (_registry: unknown, entry: Entry | Entry[]) => {
			for (const { part } of [entry].flat()) part?.([{ ref: usage }]);
		},
	};
	const pauses = providerPauses(self as never, {
		settings: () => ({ known: true, main: "main", conversations }) as never,
		takePlace: async (goOn) => {
			const { promise, resolve } = Promise.withResolvers<boolean>();
			counts.push({ free: resolve });
			return (await promise) && goOn();
		},
	});
	const running: { at?: string } = {};
	/** `waited`: its request was held before, so the last reset it knew is over. */
	const api = (taskId: string, waited = false, of = KEY) =>
		({
			taskId,
			conversationId: conversationId(of),
			agent: async () => ({ model }),
			memo: async (_key: string, ...rest: unknown[]) => (rest.length === 1 ? waited || undefined : rest[0]),
			snapshot: async (_doc: unknown, of: unknown) => (String(of) === running.at ? { run: {} } : undefined),
		}) as unknown as HookApi;
	return { pauses, coolUntil, counts, conversations, running, api };
}
async function eventually(done: () => boolean) {
	for (let turn = 0; !done(); turn++) {
		assert.ok(turn < 1_000);
		await new Promise((resolve) => setImmediate(resolve));
	}
}

it("waits on when its provider gets a new cooldown while the others are counted", async () => {
	const { pauses, coolUntil, counts, api } = setUp();
	const abort = new AbortController();
	const context = withAbortSignal(abort.signal, BACKGROUND_CONTEXT);
	let isAsked = false;
	const held = pauses.hold(true, api("run", true), context).then(() => {
		isAsked = true;
	});
	const ends = assert.rejects(held);
	await eventually(() => counts.length === 1);
	const resetAt = Date.now() + 3_600_000;
	coolUntil(resetAt);
	counts[0]!.free(true);
	await eventually(() => pauses.paused.value[0]?.resetAt === resetAt || isAsked);
	assert.equal(isAsked, false);
	assert.equal(pauses.paused.value.length, 1);
	abort.abort();
	await ends;
	pauses.ended(KEY);
	assert.deepEqual(pauses.paused.value, []);
});

it("goes on once a place is free and no new cooldown came", async () => {
	const { pauses, counts, api } = setUp();
	const held = pauses.hold(true, api("run", true), BACKGROUND_CONTEXT);
	await eventually(() => counts.length === 1);
	counts[0]!.free(false);
	await eventually(() => pauses.paused.value[0]?.resetAt === null);
	pauses.changed();
	await eventually(() => counts.length === 2);
	counts[1]!.free(true);
	await held;
	assert.deepEqual(pauses.paused.value, []);
});

it("neither goes on nor shows a pause when it is stopped while the others are counted", async () => {
	for (const isFree of [true, false]) {
		const { pauses, counts, api } = setUp();
		const abort = new AbortController();
		const held = pauses.hold(true, api("run", true), withAbortSignal(abort.signal, BACKGROUND_CONTEXT));
		const ends = assert.rejects(held);
		await eventually(() => counts.length === 1);
		abort.abort();
		pauses.ended(KEY);
		counts[0]!.free(isFree);
		await ends;
		assert.deepEqual(pauses.paused.value, []);
	}
});

it("lets a second start of a name neither hide the first nor end its pause", async () => {
	const { pauses, coolUntil, conversations, api } = setUp();
	const start = { name: SPAWN, arguments: { name: NAME } } as never;
	const mark = (id: string) => pauses.mark(start, model, api(id), BACKGROUND_CONTEXT);
	const refuse = (id: string) => pauses.settle(start, { isError: true }, api(id), BACKGROUND_CONTEXT);
	conversations.clear();
	assert.equal(await mark("healthy"), undefined);
	coolUntil(Date.now() + 3_600_000);
	assert.match((await mark("second"))!.block, /Another call starts/);
	await refuse("second");
	assert.equal(pauses.paused.value.length, 0);
	await refuse("healthy");

	assert.equal(await mark("paused"), undefined);
	assert.match((await mark("third"))!.block, /Another call starts/);
	await refuse("third");
	assert.equal(pauses.paused.value.length, 1);
	await refuse("paused");
	assert.equal(pauses.paused.value.length, 0);
});

it("keeps the pause of a new subagent apart from the archived one that had its name", async () => {
	const { pauses, coolUntil, conversations, running, api } = setUp();
	const NEW = "8" as ConversationKey;
	const start = (more = {}) => ({ name: SPAWN, arguments: { name: NAME, ...more } }) as never;
	// The archived one is at work still, and asked its provider before the limit.
	await pauses.hold(true, api("old"), BACKGROUND_CONTEXT);
	conversations.set(KEY, { name: NAME, model, archived: true });
	running.at = KEY;
	const resetAt = Date.now() + 3_600_000;
	coolUntil(resetAt);
	for (const waits of [{ wait: true }, { once: true }]) {
		const refused = await pauses.mark(start(waits), model, api("waits"), BACKGROUND_CONTEXT);
		assert.match(refused!.block, /was not started.*Claude/);
		await pauses.settle(start(waits), { isError: true }, api("waits"), BACKGROUND_CONTEXT);
	}
	assert.deepEqual(pauses.paused.value, []);

	assert.equal(await pauses.mark(start(), model, api("start"), BACKGROUND_CONTEXT), undefined);
	assert.equal(pauses.isForPaused(api("start").taskId), true);
	conversations.set(NEW, { name: NAME, model });
	assert.deepEqual([pauses.waits(KEY), pauses.waits(NEW)], [false, true]);
	pauses.ended(KEY);
	assert.deepEqual([pauses.waits(NEW), pauses.paused.value.map((each: Paused) => each.resetAt)], [true, [resetAt]]);

	const abort = new AbortController();
	const held = pauses.hold(true, api("new", false, NEW), withAbortSignal(abort.signal, BACKGROUND_CONTEXT));
	const ends = assert.rejects(held);
	running.at = NEW;
	const made = { details: { conversation: NEW } };
	await pauses.settle(start(), made, api("start"), BACKGROUND_CONTEXT);
	pauses.ended(KEY);
	assert.equal(pauses.waits(NEW), true);
	abort.abort();
	await ends;
	pauses.ended(NEW);
	assert.deepEqual(pauses.paused.value, []);
});
