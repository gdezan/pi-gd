// The agents' tools: reserving, renewing and releasing a machine's resources, who uses them, and their limits.
import {
	arr,
	bool,
	type Context,
	type Ctx,
	described,
	forbidden,
	int,
	invalid,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	sessionOf,
	str,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MachineId, Machines } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey, conversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	type KindToolsDeclaration,
	ROLE_FIX,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { LIMITS_CHANGE, Limits, Minutes, RESOURCES, type Reservation, Resource, ResourcesKind } from "./contract.ts";
import { aheadOf, limitsOf } from "./queue.ts";
import { checkingWords, grantedWords, waitingWords } from "./words.ts";

type Here = SessionObjects["here"];
type Scope = Ctx<PiRoamPrincipal>;
type LocationOf = (conversation: ConversationId, context: Context) => Promise<Location | undefined>;
/** What a call names a machine by, and where its conversation works. */
type Asked = { readonly named: string | undefined; readonly works: Location | undefined };

const SHOWN = {
	resources: arr(Resource),
	state: described(
		oneOf("waiting", "checking", "held"),
		"`held`: reserved and in use. `waiting`: in the queue. `checking`: held before Pi was away, not confirmed yet",
	),
	ahead: described(union([int(), nul()]), "While it waits: how many stand before it, holders included"),
	until: described(union([str(), nul()]), "When its minutes are over (ISO 8601); while it waits, `null`"),
	why: str(),
	session: SessionId,
	conversation: ConversationKey,
	yours: bool(),
};
const Shown = obj(SHOWN);

const Mine = obj({ machine: str(), ...SHOWN, next: described(str(), "What to do now") });

const Status = obj({
	machine: MachineId,
	name: str(),
	limits: described(Limits, "How many reservations of each may be held at once"),
	heavy: described(
		union([str(), nul()]),
		"What the machine's `heavy` says of its one slot, for an Android build or a device session, also outside Pi; " +
			"`null`: the machine has no `heavy`",
	),
	reservations: described(arr(Shown), "In the order they were asked for"),
});

const MACHINE = "`machine`: the name or id of the machine the work runs on; left out, the one you work on.";
const MachineArg = { machine: opt(str()) };

export const resourcesTools = (locationOf: LocationOf): KindToolsDeclaration => ({
	description:
		"Machine resources: reserve a build, browser, GPU or emulator slot on a machine that other sessions use too, wait " +
		"in its queue, renew and release; who uses what, and the limits.",
	tools: ({ here }) => [
		reserve(here, locationOf),
		renew(here),
		release(here),
		status(here, locationOf),
		setLimits(here, locationOf),
	],
});

function reserve(here: Here, locationOf: LocationOf) {
	return defineTool({
		name: "reserve",
		description:
			`Reserves resources of a machine for your own commands: ${RESOURCES.join(", ")}. Ask in one call for all you ` +
			"need at the same time: a conversation has one reservation at a time. Answers at once. `held`: start. " +
			"`waiting`: you are in the queue, first come first served, and a message wakes you at your turn, so do other work " +
			"or end your turn, and never ask again to check. `minutes`: your honest estimate, 1 to 120. When they are over, " +
			"you keep it as long as your run goes on; after that it goes to the next. `why`: a few words that every session " +
			`can read. ${MACHINE}`,
		parameters: obj({
			resources: arr(Resource),
			minutes: Minutes,
			why: str({ min: 1, max: 200 }),
			...MachineArg,
		}),
		structuredOutputSchema: Mine,
		replay: "safe",
		execute: async ({ machine: named, ...args }, api, context) => {
			const works = await locationOf(api.conversationId, context);
			const conversation = conversationKey(api.conversationId);
			return answered(
				await chord(async (ctx) => {
					const { machine } = await machineAt(here, { named, works }, ctx);
					const thing = await thingWith(here, "use", ctx);
					return mineOf(thing, await thing.reserve({ ...args, machine, conversation }, ctx));
				}, context),
			);
		},
	});
}

function renew(here: Here) {
	return defineTool({
		name: "renew",
		description: "Gives the reservation you hold `minutes` more, from now. Refused when you hold none.",
		parameters: obj({ minutes: Minutes }),
		structuredOutputSchema: Mine,
		execute: async ({ minutes }, api, context) =>
			answered(
				await chord(async (ctx) => {
					const thing = await thingWith(here, "use", ctx);
					return mineOf(
						thing,
						await thing.renew({ minutes, conversation: conversationKey(api.conversationId) }, ctx),
					);
				}, context),
			),
	});
}

function release(here: Here) {
	return defineTool({
		name: "release",
		description:
			"Ends your conversation's reservation, or takes it out of the queue. The next in the queue is woken at once, so " +
			"first stop what you started. Answers whether you had one.",
		parameters: obj({}),
		structuredOutputSchema: obj({ released: bool() }),
		replay: "safe",
		execute: async (_args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const thing = await thingWith(here, "use", ctx);
					return { released: await thing.giveBack({ conversation: conversationKey(api.conversationId) }, ctx) };
				}, context),
			),
	});
}

function status(here: Here, locationOf: LocationOf) {
	return defineTool({
		name: "status",
		description: `Reads who uses and who waits for a machine's resources, in every session, and its limits. Not for waiting: a message wakes you. ${MACHINE}`,
		parameters: obj(MachineArg),
		structuredOutputSchema: Status,
		replay: "safe",
		execute: async ({ machine: named }, api, context) => {
			const works = await locationOf(api.conversationId, context);
			const conversation = conversationKey(api.conversationId);
			return answered(await chord((ctx) => read(here, { named, works }, conversation, ctx), context));
		},
	});
}

function setLimits(here: Here, locationOf: LocationOf) {
	return defineTool({
		name: "set-limits",
		description:
			"Changes how many reservations of each resource may be held at once on a machine, 1 to 32, and answers the " +
			`status. Only when the person asks. Where the machine has \`heavy\`, its one slot stays the limit of \`emulator\`. ${MACHINE}`,
		parameters: obj({ ...LIMITS_CHANGE, ...MachineArg }),
		structuredOutputSchema: Status,
		replay: "safe",
		execute: async ({ machine: named, ...change }, api, context) => {
			const works = await locationOf(api.conversationId, context);
			const conversation = conversationKey(api.conversationId);
			return answered(
				await chord(async (ctx) => {
					if (Object.keys(change).length === 0) throw invalid("args", "resources: give at least one limit");
					const { machine } = await machineAt(here, { named, works }, ctx);
					await (await thingWith(here, "edit", ctx)).setLimits({ machine, change }, ctx);
					return read(here, { named, works }, conversation, ctx);
				}, context),
			);
		},
	});
}

async function thingWith<const T extends "read" | "use" | "edit">(here: Here, tick: T, ctx: Scope) {
	const thing = await inEffectAt(here, undefined, ResourcesKind, ctx);
	const given = thing === undefined ? undefined : withTicks(thing, tick);
	if (given === undefined) throw forbidden(`resources: you may not ${tick} machine resources (${ROLE_FIX})`);
	return given;
}

async function machineAt(here: Here, { named, works }: Asked, ctx: Scope) {
	const machines = await ctx.get(Machines, { workspace: here.info.value.workspace });
	const { rows } = await until(machines.machines, () => true, ctx);
	const wanted = named ?? works?.machine;
	if (wanted === undefined) throw invalid("args", "resources: you work on no machine; name one as `machine`");
	const found = rows.filter(({ machine, name }) => machine === wanted || name === wanted);
	if (found.length !== 1)
		throw invalid(
			"args",
			`resources: ${found.length === 0 ? "there is no" : "there is more than one"} machine ${wanted} here; there are ` +
				rows.map(({ machine, name }) => `${name} (${machine})`).join(", "),
		);
	return found[0]!;
}

type Read = Awaited<ReturnType<typeof thingWith<"read">>>;

const shownOf = (list: readonly Reservation[], each: Reservation, yours: boolean): Static<typeof Shown> => ({
	resources: each.resources,
	// An ended one is never shown or answered.
	state: each.state === "ended" ? "waiting" : each.state,
	ahead: each.state === "waiting" ? aheadOf(list, each) : null,
	until: each.until === null ? null : new Date(each.until).toISOString(),
	why: each.why,
	session: each.session,
	conversation: each.conversation,
	yours,
});

function mineOf(thing: Read, mine: Reservation): Static<typeof Mine> {
	const now = thing.reservations.value;
	const list = now.some(({ id }) => id === mine.id)
		? now.map((each) => (each.id === mine.id ? mine : each))
		: [...now, mine];
	return {
		machine: mine.machineName,
		...shownOf(list, mine, true),
		next:
			mine.state === "held"
				? grantedWords(mine)
				: mine.state === "checking"
					? checkingWords(mine)
					: waitingWords(mine, aheadOf(list, mine)),
	};
}

async function read(
	here: Here,
	asked: Asked,
	conversation: ConversationKey,
	ctx: Scope,
): Promise<Static<typeof Status>> {
	const { machine, name } = await machineAt(here, asked, ctx);
	const thing = await thingWith(here, "use", ctx);
	// First: it answers once Pi no longer shows grants from before a restart as held.
	const heavy = await thing.heavyStatus({ machine }, ctx);
	const [all, limits] = await Promise.all([
		until(thing.reservations, () => true, ctx),
		until(thing.limits, () => true, ctx),
	]);
	const session = sessionOf(here.info.value.workspace);
	const list = all.filter((each) => each.machine === machine && each.state !== "ended");
	return {
		machine,
		name,
		limits: limitsOf(limits, machine),
		heavy,
		reservations: list.map((each) =>
			shownOf(list, each, each.session === session && each.conversation === conversation),
		),
	};
}
