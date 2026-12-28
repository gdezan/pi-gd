// Threads that compete for a machine's resources, each through its own agent on a real server, and `heavy` beside them.
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { scripted } from "../../../test/limited/contract.ts";
import type { Limits, Reservation } from "../contract.ts";
import { HEAVY_SKIP, type World, world } from "./world.ts";

type Mine = {
	machine: string;
	state: "waiting" | "checking" | "held";
	ahead: number | null;
	until: string | null;
	next: string;
};
type Status = {
	name: string;
	limits: Limits;
	heavy: string | null;
	reservations: { resources: string[]; state: string; ahead: number | null; yours: boolean; session: string }[];
};

let w: World;
beforeEach(async () => {
	w = await world();
});
afterEach(async () => {
	await w?.close();
});

const reserve = (session: SessionId, resources: readonly string[], more = "") =>
	w.run<Mine>(
		session,
		`return t.reserve({ resources: ${JSON.stringify(resources)}, minutes: 5, why: "Tests"${more} });`,
	);
const release = (session: SessionId) => w.run<{ released: boolean }>(session, "return t.release({});");
const TURN = "It is your turn: ";
const isTurn = (line: string) => line.startsWith("user:") && line.includes(TURN);
const turns = async (session: SessionId) => (await w.lines(session, "its messages", () => true)).filter(isTurn).length;
/** Waits until the thread was woken for its turn, and answered. */
const woken = (session: SessionId) =>
	w.lines(session, "its turn", (all) => {
		const at = all.findIndex(isTurn);
		return at >= 0 && all.slice(at).some((line) => line.startsWith("assistant:"));
	});
const statesOf = (list: readonly Reservation[]) => list.map(({ session, state }) => [session, state]);

it("lets threads share a limited browser pool in turn, wakes the next on release and lets one cancel", async () => {
	const [first, second, third, fourth] = await Promise.all(["A", "B", "C", "D"].map((name) => w.thread(name)));
	const limited = await w.run<Status>(first!, "return t.set_limits({ browser: 2 });");
	assert.deepEqual([limited.limits.browser, limited.limits.gpu, limited.reservations], [2, 1, []]);
	const held = await reserve(first!, ["browser"]);
	assert.equal(held.state, "held");
	assert.ok(Date.parse(held.until!) > Date.now() + 4 * 60_000);
	const renewed = await w.run<Mine>(first!, "return t.renew({ minutes: 60 });");
	assert.ok(Date.parse(renewed.until!) > Date.now() + 59 * 60_000);
	assert.match(await w.run<string>(third!, "return failed(t.renew({ minutes: 5 }));"), /hold nothing to renew/);
	assert.equal((await reserve(second!, ["browser"])).state, "held");
	const waiting = await reserve(third!, ["browser"]);
	assert.deepEqual([waiting.state, waiting.ahead, waiting.until], ["waiting", 2, null]);
	assert.match(waiting.next, /a message wakes you/);
	assert.equal((await reserve(third!, ["browser"])).ahead, 2, "asked again, it keeps its one place");
	assert.equal((await reserve(fourth!, ["browser", "gpu"])).ahead, 3);

	const status = await w.run<Status>(first!, "return t.status({});");
	assert.deepEqual(
		status.reservations.map(({ session, state, yours }) => [session, state, yours]),
		[
			[first, "held", true],
			[second, "held", false],
			[third, "waiting", false],
			[fourth, "waiting", false],
		],
	);
	const refused = await w.run<string>(
		second!,
		'return failed(t.reserve({ resources: ["gpu"], minutes: 5, why: "Model" }));',
	);
	assert.match(refused, /already hold browser/);

	assert.deepEqual(await release(third!), { released: true }, "one that waits can leave the queue");
	assert.deepEqual(await release(third!), { released: false });
	assert.equal(await turns(fourth!), 0);
	assert.deepEqual(await release(first!), { released: true });
	await woken(fourth!);
	assert.equal(await turns(third!), 0, "a cancelled one is never woken");
	const now = await w.queue("the last two", (list) => list.every(({ tell }) => !tell));
	assert.deepEqual(statesOf(now), [
		[second, "held"],
		[fourth, "held"],
	]);
	assert.deepEqual(w.errors(), []);
});

it("lets nobody pass one that waits, while other resources and machines stay free", async () => {
	const [first, second, third, fourth] = await Promise.all(["A", "B", "C", "D"].map((name) => w.thread(name)));
	await w.run(first!, "return t.set_limits({ browser: 1 });");
	assert.equal((await reserve(first!, ["gpu"])).state, "held");
	assert.equal((await reserve(second!, ["gpu", "browser"])).state, "waiting");
	const behind = await reserve(third!, ["browser"]);
	assert.deepEqual([behind.state, behind.ahead], ["waiting", 1], "it asked after one that needs the browser too");
	const elsewhere = await reserve(fourth!, ["gpu", "browser"], ', machine: "Second"');
	assert.deepEqual([elsewhere.machine, elsewhere.state], ["Second", "held"]);
	await release(first!);
	await woken(second!);
	assert.equal(await turns(third!), 0);
	await release(second!);
	await woken(third!);
});

it("takes one emulator slot with heavy, in turn with whoever holds it outside Pi", { skip: HEAVY_SKIP }, async () => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	assert.equal(w.outside("hold").status, 0);
	assert.equal((await reserve(first!, ["emulator"])).state, "waiting");
	assert.deepEqual(await release(first!), { released: true }, "one that waits for heavy can leave too");
	const blocked = await reserve(first!, ["emulator"]);
	assert.deepEqual([blocked.state, blocked.ahead], ["waiting", 0]);
	assert.match(blocked.next, /outside Pi/);
	assert.equal((await reserve(second!, ["build"])).state, "held", "heavy's slot is for Android alone");
	await release(second!);
	assert.equal((await reserve(second!, ["emulator"])).ahead, 1);
	assert.equal((await reserve(third!, ["emulator"], ', machine: "Second"')).state, "held", "that is another heavy");
	assert.match((await w.run<Status>(third!, "return t.status({});")).heavy!, /slot: busy/);

	w.outside("release");
	await woken(first!);
	const refused = w.outside("run", "true");
	assert.equal(refused.status, 75, refused.said);
	assert.equal(w.outside("release").status, 2, "nobody else can end it");
	const queued = w.outsideWaiting("sleep", "1");
	await release(first!);
	const [code] = await once(queued, "exit");
	assert.equal(code, 0, "one that waits outside Pi gets the slot too");
	await woken(second!);
	assert.match(w.outside("status").said, /slot: busy/);
	await release(second!);
	await w.queue("the empty queue here", (list) => list.length === 1);
	assert.deepEqual(w.heavyProcesses(), []);
	assert.equal(w.outside("run", "--wait", "true").status, 0);
	assert.deepEqual(w.errors(), []);
});

it("gives on what an archived thread or one past its minutes left, never what is still in use", async (test) => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["gpu"])).state, "held");
	assert.equal((await reserve(second!, ["gpu"])).state, "waiting");
	await w.archive(first!);
	const { now } = Date;
	const later = (minutes: number) => test.mock.method(Date, "now", () => now() + minutes * 60_000);
	/** Any change makes the server look at once. */
	let limit = 1;
	const nudge = () => w.run(third!, `return t.set_limits({ emulator: ${++limit} });`);
	await nudge();
	await woken(second!);

	const done = join(w.places.home, "done");
	const work = `until [ -e ${done} ]; do sleep 0.1; done`;
	await w.say(second!, scripted({ code: `await tools.bash({ command: "${work}" }); return "Built.";` }));
	assert.equal((await reserve(third!, ["gpu"])).state, "waiting");
	later(6);
	await nudge();
	const kept = await w.queue("the warning", (list) => list.some(({ warned }) => warned));
	assert.deepEqual(statesOf(kept), [
		[second, "held"],
		[third, "waiting"],
	]);
	writeFileSync(done, "");
	while ((await turns(third!)) === 0) await nudge();
	assert.deepEqual(statesOf(await w.queue("the last one", (list) => list.length === 1)), [[third, "held"]]);
});

it(
	"keeps the queue and heavy's slot over a restart, and says when the slot is lost",
	{ skip: HEAVY_SKIP },
	async () => {
		const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
		assert.equal((await reserve(first!, ["emulator"])).state, "held");
		assert.equal((await reserve(second!, ["emulator"])).state, "waiting");
		await w.restart(() => w.loseSlot());
		const queued = await w.queue("the queue after a restart", (list) => list.some(({ state }) => state === "held"));
		assert.deepEqual(statesOf(queued), [
			[first, "held"],
			[second, "waiting"],
		]);
		while (!/busy/.test(w.outside("status").said)) await new Promise((resolve) => setTimeout(resolve, 100));

		await w.restart(() => {
			w.loseSlot();
			assert.equal(w.outside("hold").status, 0);
		});
		await w.lines(first!, "the loss", (all) => all.some((line) => line.includes("You no longer have emulator")));
		assert.deepEqual(statesOf(await w.queue("the one that waits", (list) => list.length === 1)), [
			[second, "waiting"],
		]);
		w.outside("release");
		await woken(second!);
	},
);

it("queues a subagent beside its lead, and wakes that subagent", async () => {
	const lead = await w.thread("A");
	assert.equal((await reserve(lead, ["gpu"])).state, "held");
	const task = scripted({
		code: 'return tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Its part" });',
	});
	await w.run(
		lead,
		`return tools.pi__subagents__tools__spawn({ name: "worker-model", task: ${JSON.stringify(task)}, wait: true });`,
	);
	const [mine, its] = await w.queue("both", (list) => list.length === 2);
	assert.deepEqual([mine!.state, its!.state, mine!.session === its!.session], ["held", "waiting", true]);
	await release(lead);
	await w.lines(lead, "the subagent's turn", (all) => all.some(isTurn), its!.conversation);
	assert.equal(await turns(lead), 0);
});

it("shows no grant as held after a restart before heavy confirms it", { skip: HEAVY_SKIP }, async () => {
	const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	const retry = () => reserve(first!, ["emulator"]);
	await w.restart(() => {
		w.loseSlot();
		w.point("gate", true);
	});
	const asked = await retry();
	assert.equal(asked.state, "checking");
	assert.match(asked.next, /a message tells you/);
	assert.match(await w.run<string>(first!, "return failed(t.renew({ minutes: 60 }));"), /still checking/);
	const { reservations } = await w.run<Status>(second!, "return t.status({});");
	assert.deepEqual(
		reservations.map(({ state }) => state),
		["checking"],
	);
	assert.equal(await turns(first!), 0, "a grant that is still to be told waits too");
	w.point("gate", false);
	await woken(first!);
	assert.equal((await retry()).state, "held");

	assert.equal((await reserve(second!, ["gpu"])).state, "held");
	await w.restart(() => {
		w.loseSlot();
		assert.equal(w.outside("hold").status, 0);
		w.point("gate", true);
	});
	assert.equal((await retry()).state, "checking");
	w.point("gate", false);
	const lost = await w.queue("the loss", (list) => !list.some(({ state }) => state === "checking"));
	assert.deepEqual(statesOf(lost.filter(({ state }) => state !== "ended")), [[second, "held"]]);
	await w.lines(first!, "the loss", (all) => all.some((line) => line.includes("You no longer have emulator")));
	assert.equal(await turns(first!), 1);
	assert.equal((await retry()).state, "waiting");
	w.outside("release");
	await w.lines(first!, "the second turn", (all) => all.filter(isTurn).length === 2);
});

it("tells the result of a check to an agent that only tried to renew", { skip: HEAVY_SKIP }, async () => {
	const first = await w.thread("A");
	assert.equal((await reserve(first, ["emulator"])).state, "held");
	const before = (await w.queue("the grant", (list) => list.length === 1))[0]!;
	assert.equal(before.tell, false);
	await w.restart(() => {
		w.loseSlot();
		w.point("gate", true);
	});
	const renew = "return failed(t.renew({ minutes: 60 }));";
	assert.match(await w.run<string>(first, renew), /a message tells you the result/);
	w.point("gate", false);
	await woken(first);
	assert.equal(await w.run<string>(first, renew), "done");

	await w.restart(() => {
		w.loseSlot();
		assert.equal(w.outside("hold").status, 0);
		w.point("gate", true);
	});
	assert.match(await w.run<string>(first, renew), /a message tells you the result/);
	w.point("gate", false);
	await w.lines(first, "the loss", (all) => all.some((line) => line.includes("You no longer have emulator")));
	assert.equal(await turns(first), 1);
});

const OVER = "is no longer yours: its time was over";
const overs = (all: readonly string[]) => all.filter((line) => line.startsWith("user:") && line.includes(OVER)).length;

for (const [when, isSeenFirst] of [
	["during the check", true],
	["right before the check confirms it", false],
] as const)
	it(
		`tells an idle agent that only tried to renew when its minutes end ${when}`,
		{ skip: HEAVY_SKIP },
		async (test) => {
			const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
			assert.equal((await reserve(first!, ["emulator"])).state, "held");
			await w.restart(() => {
				w.loseSlot();
				w.point("gate", true);
			});
			const renew = "return failed(t.renew({ minutes: 60 }));";
			assert.match(await w.run<string>(first!, renew), /a message tells you the result/);
			assert.equal((await reserve(second!, ["emulator"])).state, "waiting");
			assert.ok(existsSync(join(w.places.here, "gated")));
			const [asked] = await w.queue("the promise", (list) => list.length === 2);
			assert.deepEqual([asked!.session, asked!.state, asked!.tell], [first, "checking", true]);

			const { now } = Date;
			test.mock.method(Date, "now", () => now() + 6 * 60_000);
			const seen: string[] = [];
			const stopWatching = await w.watchQueue((list) => {
				for (const { id, state } of list) if (id === asked!.id && seen.at(-1) !== state) seen.push(state);
			});
			if (isSeenFirst) {
				await w.setLimits({ gpu: 2 });
				await w.lines(first!, "the end of its minutes", (all) => overs(all) === 1);
			} else {
				const [still] = await w.queue("the check", () => true);
				assert.deepEqual([still!.id, still!.state, seen], [asked!.id, "checking", []], "only the check is left");
			}
			w.point("gate", false);
			await w.lines(first!, "the end of its minutes", (all) => overs(all) === 1);
			await woken(second!);
			await stopWatching();
			assert.ok(!seen.includes("held"), `never usable again: ${seen}`);
			assert.match(await w.run<string>(first!, renew), /you hold nothing to renew/);

			assert.equal((await reserve(first!, ["emulator"])).state, "waiting");
			await release(second!);
			await woken(first!);
			assert.deepEqual(statesOf(await w.queue("the new grant", (list) => list.length === 1)), [[first, "held"]]);
			assert.equal(overs(await w.lines(first!, "its messages", () => true)), 1, "told once");
			assert.equal(await turns(first!), 1, "only for the new one");
		},
	);

it("confirms a grant past its minutes to an agent that still works", { skip: HEAVY_SKIP }, async (test) => {
	const first = await w.thread("A");
	assert.equal((await reserve(first, ["emulator"])).state, "held");
	await w.restart(() => {
		w.loseSlot();
		w.point("gate", true);
	});
	const done = join(w.places.home, "done");
	const work = w.run<string>(
		first,
		`const asked = await failed(t.renew({ minutes: 60 }));
		await tools.bash({ command: "until [ -e ${done} ]; do sleep 0.02; done" });
		return asked + (await failed(t.renew({ minutes: 60 })));`,
	);
	await w.queue("the promise", (list) => list.some(({ state, tell }) => state === "checking" && tell));
	const { now } = Date;
	test.mock.method(Date, "now", () => now() + 6 * 60_000);
	w.point("gate", false);
	const [held] = await w.queue("the confirmed grant", (list) => list[0]?.state !== "checking");
	assert.equal(held?.state, "held");
	writeFileSync(done, "");
	assert.match(await work, /a message tells you the result.*done$/s);
	assert.equal((await w.queue("the same grant", () => true))[0]?.id, held.id);
});

it("never wakes a stopped or archived agent for a grant that ended", { skip: HEAVY_SKIP }, async (test) => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	const stay = 'await tools.bash({ command: "tail -f /dev/null" });';
	const messages = async (session: SessionId) =>
		(await w.lines(session, "its messages", () => true)).filter((line) => line.startsWith("user:")).length;

	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	await w.restart(() => {
		w.loseSlot();
		w.point("gate", true);
	});
	const machines = "tools.gdezan.resources.machines";
	await w.say(first!, scripted({ code: `await ${machines}.renew({ minutes: 60 }).catch(() => {}); ${stay}` }));
	await w.queue("the promise", (list) => list.some(({ state, tell }) => state === "checking" && tell));
	const before = await messages(first!);
	const { now } = Date;
	const late = test.mock.method(Date, "now", () => now() + 6 * 60_000);
	await w.stopAgent(first!);
	await w.setLimits({ gpu: 2 });
	w.point("gate", false);
	await w.queue("the end of the first", (list) => list.length === 0);
	late.mock.restore();

	const emulator = `${machines}.reserve({ resources: ["emulator"], minutes: 5, why: "Tests" })`;
	await w.say(second!, scripted({ code: `await ${emulator}; ${stay}` }));
	await w.queue("the second", (list) => list.some(({ state }) => state === "held"));
	const had = await messages(second!);
	await w.stopAgent(second!);
	w.loseSlot();
	assert.equal(w.outside("hold").status, 0);
	await w.checkSlots();
	await w.queue("the loss", (list) => list.length === 0);
	w.outside("release");

	assert.equal((await reserve(third!, ["emulator"])).state, "held");
	await w.restart(() => {
		w.loseSlot();
		w.point("gate", true);
	});
	assert.match(await w.run<string>(third!, "return failed(t.renew({ minutes: 60 }));"), /a message tells you/);
	const last = await messages(third!);
	await w.archive(third!);
	await w.setLimits({ gpu: 3 });
	w.point("gate", false);
	await w.queue("the end of the third", (list) => list.length === 0);
	await w.archive(third!, false);
	assert.deepEqual(await Promise.all([first!, second!, third!].map(messages)), [before, had, last]);
});

it("ends a grant whose slot was lost, also when it is renewed during the check", { skip: HEAVY_SKIP }, async () => {
	const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	const [old] = await w.queue("the grant", (list) => list.length === 1);
	w.loseSlot();
	assert.equal(w.outside("hold").status, 0);
	w.point("gate", true);
	await w.checkSlots();
	while (!existsSync(join(w.places.here, "gated"))) await sleep(20);
	assert.equal(await w.run<string>(first!, "return failed(t.renew({ minutes: 60 }));"), "done");
	const [renewed] = await w.queue("the renewal", (list) => list[0]!.until !== old!.until);
	assert.deepEqual([renewed!.id, renewed!.state], [old!.id, "held"]);
	// This one check has to be enough: another one would wait at the gate.
	w.point("once", true);
	w.point("gate", false);
	const after = await w.queue("the end of the grant", (list) => !list.some(({ state }) => state === "held"));
	assert.ok(!after.some(({ state }) => state === "checking"), "the failed check itself ended it");
	w.point("gate", false);
	await w.lines(first!, "the loss", (all) => all.some((line) => line.includes("You no longer have emulator")));

	assert.equal((await reserve(second!, ["emulator"])).state, "waiting");
	assert.equal((await reserve(first!, ["emulator"])).ahead, 1);
	w.outside("release");
	await woken(second!);
	await release(second!);
	await woken(first!);
});

it("gives heavy's slot back when a limit fell while it was waited for", { skip: HEAVY_SKIP }, async () => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	await w.setLimits({ browser: 2 });
	assert.equal((await reserve(first!, ["browser"])).state, "held");
	assert.equal(w.outside("hold").status, 0);
	assert.equal((await reserve(second!, ["emulator", "browser"])).state, "waiting");
	assert.equal((await reserve(third!, ["emulator"])).state, "waiting");
	let most = 0;
	const stopWatching = await w.watchQueue((list) => {
		most = Math.max(
			most,
			list.filter(({ state, resources }) => state === "held" && resources.includes("browser")).length,
		);
	});
	await w.setLimits({ browser: 1 });
	w.outside("release");
	const isBack = () => w.heavyEvents().filter((event) => event === "released").length === 2;
	while (!isBack()) await sleep(20);
	assert.equal(w.heavyEvents().filter((event) => event === "held").length, 2, "it had the slot, and gave it back");
	assert.equal(w.outside("run", "true").status, 0);
	assert.deepEqual(w.heavyProcesses(), []);
	assert.deepEqual(statesOf(await w.queue("the same queue", () => true)), [
		[first, "held"],
		[second, "waiting"],
		[third, "waiting"],
	]);
	await release(first!);
	await woken(second!);
	assert.equal(await turns(third!), 0, "it kept its place");
	assert.equal(most, 1);
	await stopWatching();
	await release(second!);
	await woken(third!);
});

it("takes a lost grant back also while its agent can't be told", { skip: HEAVY_SKIP }, async () => {
	const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	assert.equal((await reserve(second!, ["emulator"])).state, "waiting");
	await w.workersLeft(0);
	w.startWorkers("fail");
	await w.archive(first!);
	const isPending = (list: readonly Reservation[]) =>
		list.some(({ session, state, tell }) => session === second && state === "held" && tell);
	await w.setLimits({ gpu: 2 });
	await w.queue("a grant that can't be told", isPending);
	await w.restart(() => {
		w.loseSlot();
		assert.equal(w.outside("hold").status, 0);
	});
	const [lost] = await w.queue("the loss", (list) => list.every(({ state }) => state === "ended"));
	assert.deepEqual([lost!.session, lost!.notice], [second, "lost"]);
	w.startWorkers("normal");
	await w.setLimits({ gpu: 3 });
	await w.lines(second!, "the loss", (all) => all.some((line) => line.includes("You no longer have emulator")));
	assert.equal(await turns(second!), 0, "a grant from before is never told once it is lost");
});

it("leaves no slot behind when a wait is cancelled as heavy hands it over", { skip: HEAVY_SKIP }, async () => {
	const [first, second] = await Promise.all(["A", "B"].map((name) => w.thread(name)));
	assert.equal(w.outside("hold").status, 0);
	w.point("slow", true);
	const [waits, publishing] = [join(w.places.home, "waits"), join(w.places.here, "publishing")];
	const cancelled = w.run<{ released: boolean }>(
		first!,
		`await t.reserve({ resources: ["emulator"], minutes: 5, why: "Tests" });
		await tools.bash({ command: "touch ${waits}; until [ -e ${publishing} ]; do sleep 0.02; done" });
		return t.release({});`,
	);
	while (!existsSync(waits)) await sleep(50);
	w.outside("release");
	assert.deepEqual(await cancelled, { released: true });
	w.point("slow", false);
	await w.queue("the slot given back", (list) => list.length === 0);
	assert.deepEqual(w.heavyProcesses(), []);

	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	w.point("broken", true);
	await release(first!);
	assert.equal((await reserve(second!, ["emulator"])).state, "waiting", "the slot is not free before heavy says so");
	assert.match(w.outside("status").said, /slot: busy/);
	w.point("broken", false);
	await woken(second!);
});

it("never releases heavy's slot for someone else", { skip: HEAVY_SKIP }, async () => {
	const first = await w.thread("A");
	assert.equal((await reserve(first, ["emulator"])).state, "held");
	w.loseSlot();
	assert.equal(w.outside("hold").status, 0);
	await release(first);
	await w.queue("the empty queue", (list) => list.length === 0);
	assert.equal(w.outside("renew").status, 0);
});

it("passes over agents that were stopped or archived right before a release, not idle ones", async () => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["gpu"])).state, "held");
	const mine = 'tools.gdezan.resources.machines.reserve({ resources: ["gpu"], minutes: 5, why: "Its part" })';
	const task = scripted({ code: `return ${mine};` });
	await w.run(
		first!,
		`return tools.pi__subagents__tools__spawn({ name: "worker-model", task: ${JSON.stringify(task)}, wait: true });`,
	);
	await w.say(second!, scripted({ code: `await ${mine}; await tools.bash({ command: "tail -f /dev/null" });` }));
	await w.queue("two that wait", (list) => list.length === 3);
	assert.equal((await reserve(third!, ["gpu"])).ahead, 3);
	const granted = new Set<string>();
	const stopWatching = await w.watchQueue((list) => {
		for (const { state, id } of list) if (state === "held") granted.add(id);
	});
	await w.stopAgent(second!);
	await w.run(
		first!,
		'await tools.pi__subagents__tools__stop({ name: "worker-model", archive: true }); return t.release({});',
	);
	await woken(third!);
	const left = await w.queue("the one that is left", (list) => list.length === 1);
	assert.deepEqual(statesOf(left), [[third, "held"]]);
	await stopWatching();
	assert.deepEqual([...granted], [left[0]!.id], "none but the idle one got it");
	assert.equal(await turns(second!), 0);
});

it("wakes whoever a release lets in while another agent is still being told", async () => {
	const [first, second, third, fourth] = await Promise.all(["A", "B", "C", "D"].map((name) => w.thread(name)));
	await w.run(first!, "return t.set_limits({ browser: 2 });");
	const file = (name: string) => join(w.places.home, name);
	const holdUntil = (session: SessionId, name: string) =>
		w.run<{ released: boolean }>(
			session,
			`await t.reserve({ resources: ["browser"], minutes: 1, why: "Tests" });
			await tools.bash({ command: "until [ -e ${file(name)} ]; do sleep 0.02; done" });
			return t.release({});`,
		);
	const released = [holdUntil(first!, "first"), holdUntil(second!, "second")];
	await w.queue("two that hold", (list) => list.length === 2);
	assert.equal((await reserve(third!, ["browser"])).state, "waiting");
	assert.equal((await reserve(fourth!, ["browser"])).state, "waiting");
	await w.workersLeft(2);

	w.startWorkers("hang");
	writeFileSync(file("first"), "");
	await w.queue("the first turn", (list) => list.some(({ state, session }) => state === "held" && session === third));
	while ((await w.startingWorkers()) === 0) await sleep(20);
	w.startWorkers("normal-from-now");
	writeFileSync(file("second"), "");
	const told = await w.queue("the second turn", (list) => list.some((each) => each.session === fourth && !each.tell));
	assert.equal(told.find(({ session }) => session === third)!.tell, true, "the first is still being told");
	w.startWorkers("normal");
	await Promise.all([...released, woken(third!), woken(fourth!)]);
});

it("does nothing more on a machine that a session may no longer use", { skip: HEAVY_SKIP }, async () => {
	const [first, second, third] = await Promise.all(["A", "B", "C"].map((name) => w.thread(name)));
	assert.equal((await reserve(first!, ["emulator"])).state, "held");
	assert.equal((await reserve(second!, ["emulator"])).state, "waiting");
	assert.equal((await reserve(third!, ["emulator"])).state, "waiting");
	await Promise.all([w.revoke(first!), w.revoke(second!)]);
	assert.match(
		await w.run<string>(first!, "return failed(t.renew({ minutes: 60 }));"),
		/no longer work|not available/,
	);
	await woken(third!);
	await w.lines(second!, "the refusal", (all) => all.some((line) => line.includes("may no longer work")));
	assert.equal(await turns(second!), 0);
	assert.deepEqual(statesOf(await w.queue("the last one", (list) => list.length === 1)), [[third, "held"]]);
	await release(third!);
	await w.queue("the empty queue", (list) => list.length === 0);
	assert.deepEqual(w.heavyProcesses(), []);

	assert.equal(w.outside("hold").status, 0);
	assert.equal((await reserve(third!, ["emulator"])).state, "waiting");
	const states = new Set<string>();
	const stopWatching = await w.watchQueue((list) => {
		for (const { state } of list) states.add(state);
	});
	await w.revoke(third!);
	w.outside("release");
	await w.queue("the end of its wait", (list) => list.length === 0);
	await stopWatching();
	assert.equal(states.has("held"), false, "its wait began before, and gives it nothing now");
	assert.deepEqual(w.heavyProcesses(), []);
});
