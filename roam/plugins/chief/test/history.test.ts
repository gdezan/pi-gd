// What a search of the project's earlier work finds for each who asks, and what it keeps from those who may not read it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	isChordError,
	type SessionId,
	sleep,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { person as newPerson, type PagePerson } from "@earendil-works/pi-roam/v1/testing";
import { ChiefKind, type Ticket } from "../contract.ts";
import type { MessageHit, ReadArgs, SearchArgs, SearchPage, TicketHit } from "../history-contract.ts";
import { within } from "../thread.ts";
import { type World, world } from "./board-world.ts";

let w: World;
let sam: PagePerson;
beforeEach(async () => {
	w = await world();
});
afterEach(() => w.close());

const SECRET = "Marigold";
const unavailable = (key: string) => (error: unknown) =>
	isChordError(error, "invalid") && JSON.stringify(error).includes(key) && !JSON.stringify(error).includes(SECRET);
const ticketsOf = ({ hits }: SearchPage) => hits.filter((hit): hit is TicketHit => hit.kind === "ticket");
const messagesOf = ({ hits }: SearchPage) => hits.filter((hit): hit is MessageHit => hit.kind === "message");

/** As Sam, who only looks at the project. */
const asSam = (args: SearchArgs) =>
	w.as(sam, async (ctx) => {
		const { list } = await ctx.get(ThingsList, { workspace: w.project, kind: ChiefKind.name, from: "" });
		const { rows } = await until(list, (now) => now.rows.length > 1, within(10_000, ctx));
		const thing = idOf(ChiefKind, rows.at(-1)!)!;
		return withTicks(await ctx.get(ChiefKind.contract, { workspace: w.project, thing }), "read")!.search(args, ctx);
	});
const asChief = (args: SearchArgs) => w.asChief((board, ctx) => board.search(args, ctx));
const names = (args: ReadArgs) => w.asChief((board, ctx) => board.readConversation(args, ctx));
const behind = (page: string) => w.asChief((board, ctx) => board.conversationPage({ page }, ctx));
const cited = (messages: string[]) => w.asChief((board, ctx) => board.sources({ messages }, ctx));
/** The name of a page, and what is behind it for Chief. */
const reads = async (args: ReadArgs) => {
	const answer = await names(args);
	assert.deepEqual(Object.keys(answer), ["page"], "what a transcript keeps says nothing of the conversation");
	return { ...answer, ...(await behind(answer.page)).page! };
};
const setPrivate = (session: SessionId, on: boolean) =>
	w.as(w.owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate({ private: on }, ctx),
	);
/** Lets Chief's agent look into the project's sessions, which Pi Roam gives no agent by itself, or ends that. */
const letChiefRead = async (on: boolean) => {
	const party = { kind: "agent", session: await w.chief() } as const;
	await w.as(w.owner, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: w.project }), "share")!;
		await (on ? share.setRole({ party, role: "viewer" }, ctx) : share.unsetRole({ party }, ctx));
	});
};
/** The index takes a message in a moment after it was said. */
const found = async (args: SearchArgs, count: number) => {
	for (const waits = within(20_000, context); ; await sleep(100, waits)) {
		const page = await asSam(args);
		if (messagesOf(page).length >= count) return page;
	}
};

/** Two tickets about watering, one about something else, and Chief itself. */
async function seeded(): Promise<Record<"water" | "tank" | "paint", Ticket>> {
	await w.person((board, ctx) => board.tell({ text: "Hello." }, ctx));
	const asked = [
		{ title: "Water the plants", goal: "Say how often the ferns need water." },
		{ title: "Measure the tank", goal: `Find how much water ${SECRET} uses.` },
		{ title: "Paint the fence", goal: "Choose a green." },
	];
	const made = await w.person((board, ctx) => board.add({ tickets: asked }, ctx));
	const [water, tank, paint] = await Promise.all(
		made.map(({ id }) => w.ticket(id, ({ workState }) => workState === "working")),
	);
	for (const { childSession } of [water!, tank!, paint!]) await w.heard(childSession!, "Fine.", "assistant");
	sam = await newPerson(w.server(), { name: "Sam", in: [w.project], role: "viewer" }, context);
	return { water: water!, tank: tank!, paint: paint! };
}

it("finds the related tickets and messages page by page, and reads a conversation at the message found", async () => {
	const { water, tank } = await seeded();
	await w.person((board, ctx) =>
		board.sendToChild({ taskId: water.id, text: "The water in the north room has too much lime." }, ctx),
	);
	await w.heard(water.childSession!, "too much lime");

	const whole = await found({ query: "wat" }, 0);
	assert.deepEqual(
		ticketsOf(whole).map(({ title, reach }) => [title, reach]),
		[
			["Water the plants", "open"],
			["Measure the tank", "open"],
		],
		"a title comes before a brief, and the fence is not there",
	);
	assert.match(ticketsOf(whole)[1]!.snippet, /how much water/);

	const said = await found({ query: "water" }, 3);
	const keys = said.hits.map((hit) => JSON.stringify(hit));
	const paged: string[] = [];
	for (let cursor: string | null | undefined; cursor !== null; ) {
		const page = await asSam({ query: "water", limit: 1, ...(cursor === undefined ? {} : { cursor }) });
		assert.equal(page.hits.length, 1);
		paged.push(...page.hits.map((hit) => JSON.stringify(hit)));
		cursor = page.next;
	}
	assert.deepEqual(paged, keys, "the pages have each hit once");
	const lime = messagesOf(await found({ query: "lime" }, 1));
	assert.partialDeepStrictEqual(lime, [{ session: water.childSession, taskId: water.id, role: "user" }]);

	assert.deepEqual(
		ticketsOf(await asChief({ query: "water" })).map(({ title, reach, session }) => [title, reach, session]),
		[
			["Water the plants", "unavailable", null],
			["Measure the tank", "unavailable", null],
		],
		"the board alone lets no agent into a conversation",
	);
	await assert.rejects(names({ session: water.childSession! }), unavailable("errorNoConversation"));
	await letChiefRead(true);
	const forChief = await asChief({ query: "water" });
	assert.equal(forChief.messages, "people");
	assert.deepEqual(
		forChief.hits.map((hit) => hit.session),
		[water.childSession, tank.childSession],
	);
	const session = water.childSession!;
	const { messages, title } = await reads({ session, query: "too much lime" });
	assert.deepEqual([messages.length, title], [1, "Water the plants"]);
	assert.equal(messages[0]!.text, "The water in the north room has too much lime.");
	const [source] = await cited([messages[0]!.message]);
	const { conversation, entry } = lime[0]!;
	assert.partialDeepStrictEqual(source, { session, conversation, entry }, "an agent reads what a person finds");

	const all = await reads({ session });
	const texts = all.messages.map(({ text }) => text);
	assert.ok(texts.length >= 4 && !all.more);
	const back: string[] = [];
	for (let args: ReadArgs | undefined = { session, limit: 2 }; args !== undefined; ) {
		const page = await reads(args);
		back.unshift(...page.messages.map(({ text }) => text));
		args = page.more ? { more: page.page, limit: 2 } : undefined;
	}
	assert.deepEqual(back, texts, "back to the first message");
	const forward = await reads({ from: all.messages[1]!.message, limit: 2 });
	assert.deepEqual(
		forward.messages.map(({ text }) => text),
		texts.slice(1, 3),
	);
	await assert.rejects(names({}), unavailable("errorReadFrom"));

	assert.deepEqual(await asSam({ query: "submarine" }), { hits: [], next: null, messages: "searched" });
	assert.deepEqual((await asSam({ query: " " })).hits, []);
});

it("shows nothing of a conversation once access to it is taken away, to people and agents alike", async () => {
	const { tank } = await seeded();
	const session = tank.childSession!;
	await letChiefRead(true);
	const [hit] = messagesOf(await found({ query: SECRET }, 1));
	assert.equal(hit!.session, session);
	const { page, messages } = await reads({ session, query: SECRET });
	assert.match(messages[0]!.text, /Marigold/);
	const { message } = messages[0]!;

	await setPrivate(session, true);
	assert.deepEqual(await behind(page), { reach: "unavailable" });
	assert.deepEqual(await cited([message]), [null]);
	const closed = await asSam({ query: SECRET });
	assert.deepEqual(messagesOf(closed), []);
	assert.partialDeepStrictEqual(ticketsOf(closed), [{ reach: "unavailable", session: null }]);
	assert.equal(JSON.stringify(closed).includes(session), false, "no link to it");
	assert.partialDeepStrictEqual((await asChief({ query: SECRET })).hits, [{ reach: "unavailable", session: null }]);
	await assert.rejects(names({ session }), unavailable("errorNoConversation"));
	await assert.rejects(names({ from: message, limit: 1 }), unavailable("errorNoConversation"));

	const elsewhere = await w.session("Not Chief's");
	await assert.rejects(names({ session: elsewhere }), unavailable("errorNoConversation"));

	await setPrivate(session, false);
	assert.match((await cited([message]))[0]!.text, /Marigold/);
	assert.equal(messagesOf(await found({ query: SECRET }, 1)).length, 1);
	assert.match((await reads({ session, query: SECRET })).messages[0]!.text, /Marigold/);
	await letChiefRead(false);
	assert.partialDeepStrictEqual((await asChief({ query: SECRET })).hits, [{ reach: "unavailable", session: null }]);
	await assert.rejects(names({ session }), unavailable("errorNoConversation"));
});

it("finds closed work, and reads its conversation once it is restored", async () => {
	const { tank } = await seeded();
	const session = tank.childSession!;
	await letChiefRead(true);
	await found({ query: SECRET }, 1);
	await w.person((board, ctx) => board.resolve({ taskId: tank.id, reason: "Eleven litres a day." }, ctx));
	await w.ticket(tank.id, ({ execution }) => execution === "archived");

	const [closed] = ticketsOf(await asSam({ query: "litres" }));
	assert.partialDeepStrictEqual(closed, { taskId: tank.id, reach: "archived", session: null });
	assert.deepEqual(messagesOf(await asSam({ query: SECRET })), []);
	await assert.rejects(names({ session }), unavailable("errorArchived"));

	await w.as(w.owner, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: w.project }), "move")!.archiveWorkspace(
			{ workspace: session, archived: false },
			ctx,
		),
	);
	assert.equal(messagesOf(await found({ query: SECRET }, 1))[0]!.taskId, tank.id);
	assert.match((await reads({ session, query: SECRET })).messages[0]!.text, /Marigold/);
	assert.equal(await w.isArchived(session), false, "Chief does not put it away again");

	await setPrivate(session, true);
	await w.as(w.owner, async (ctx) =>
		(await moveOf(w.project, ctx)).archiveWorkspace({ workspace: session, archived: true }, ctx),
	);
	const reachFor = (page: SearchPage) => ticketsOf(page)[0]!.reach;
	assert.equal(reachFor(await asSam({ query: "litres" })), "unavailable", "it would not come back for Sam");
	assert.equal(reachFor(await w.person((board, ctx) => board.search({ query: "litres" }, ctx))), "archived");
});

it("finds a thread's question and its answer", async () => {
	const { paint } = await seeded();
	const report = {
		taskId: paint.id,
		attemptId: paint.attempts.at(-1)!.id,
		status: "needs_decision",
		outcome: "Two greens fit.",
		question: "Which green?",
	} as const;
	const options = [{ label: "Moss" }, { label: "Olive" }];
	await w.agent(paint.childSession!, (board, ctx) => board.report({ ...report, options }, ctx));
	const { questions } = await w.ticket(paint.id, (ticket) => ticket.questions.length === 1);
	assert.equal(ticketsOf(await asSam({ query: "olive" }))[0]!.taskId, paint.id);
	const answer = { taskId: paint.id, questionId: questions[0]!.id, choice: "", customText: "Neither: use sage." };
	await w.person((board, ctx) => board.answerDecision(answer, ctx));
	assert.match(ticketsOf(await asSam({ query: "sage" }))[0]!.snippet, /use sage/);
});

type Call = Parameters<Parameters<typeof w.person>[0]>[1];
const moveOf = async (at: WorkspaceId, ctx: Call) => withTicks(await ctx.get(Workspace, { workspace: at }), "move")!;
type Move = Awaited<ReturnType<typeof moveOf>>;

it("counts a session no more once it moved to another project, nor when it is archived there", async () => {
	const { tank } = await seeded();
	const session = tank.childSession!;
	await letChiefRead(true);
	await found({ query: SECRET }, 1);
	const read = await reads({ session, query: SECRET });
	const elsewhere = await w.otherProject("orchard");
	const move = (at: WorkspaceId, run: (held: Move, ctx: Call) => Promise<unknown>) =>
		w.as(w.owner, async (ctx) => run(await moveOf(at, ctx), ctx));
	/** What its owner, who may read it wherever it is, finds on this project's board. */
	const shows = async () => {
		const page = await w.person((board, ctx) => board.search({ query: SECRET }, ctx));
		assert.deepEqual(messagesOf(page), []);
		assert.partialDeepStrictEqual(ticketsOf(page), [{ reach: "unavailable", session: null }]);
		const behind = await w.person(async (board, ctx) => [
			await board.conversationPage({ page: read.page }, ctx),
			await board.sources({ messages: [read.messages[0]!.message] }, ctx),
		]);
		assert.deepEqual(behind, [{ reach: "unavailable" }, [null]]);
	};
	await move(w.project, (held, ctx) => held.moveWorkspace({ workspace: session, to: elsewhere }, ctx));
	await shows();
	await move(elsewhere, (held, ctx) => held.archiveWorkspace({ workspace: session, archived: true }, ctx));
	assert.equal(await w.isArchived(session), true);
	await shows();
	await assert.rejects(names({ session }), unavailable("errorNoConversation"));
});

it("pages through more than 500 tickets, each once, also while they change", async () => {
	const COUNT = 520;
	const tickets = Array.from({ length: COUNT }, (_, at) => ({
		title: `Prune tree ${at + 1}`,
		goal: "Before spring.",
		holdQueue: true,
	}));
	const added = await w.person((board, ctx) => board.add({ tickets }, ctx));
	const seen: string[] = [];
	for (let cursor: string | null | undefined; cursor !== null; ) {
		const args = { query: "prune", limit: 100, ...(cursor === undefined ? {} : { cursor }) };
		const page = await w.person((board, ctx) => board.search(args, ctx));
		seen.push(...ticketsOf(page).map(({ taskId }) => taskId));
		cursor = page.next;
		// The next one to come, which must not jump ahead of the cursor.
		const next = added.find(({ id }) => !seen.includes(id));
		if (next) await w.person((board, ctx) => board.setTicket({ taskId: next.id, goal: "Before May." }, ctx));
	}
	assert.equal(seen.length, COUNT);
	assert.deepEqual(new Set(seen), new Set(added.map(({ id }) => id)));
});
