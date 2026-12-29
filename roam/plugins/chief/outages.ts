// What a board does while a machine that its tickets need is out: the tickets say so and wait, each thread at work there
// is told once, and Chief once. When the machine is back, the threads that were told are told so, once.
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { resumingIn } from "./claims.ts";
import { BOARD_NAME, type Board, CHECK_NAME, type Outage, type Ticket } from "./contract.ts";
import { ChiefCheckpoint } from "./entry.ts";
import { tellChief } from "./home.ts";
import { hasReady } from "./launch.ts";
import { MachineHealth } from "./machines.ts";
import { machineOf } from "./places.ts";
import { chiefPlugin } from "./plugin.ts";
import { type BoardSide, type Call, log, plain, projectOf, touch } from "./project-board.ts";
import { dropUnsent, tell } from "./questions.ts";
import { isAtWork, startableIn } from "./queue.ts";
import { awaitsMergeCheck, isBlocked } from "./standing.ts";

/** Whether a started ticket has a step on its machine before it. */
const needsItsMachine = (ticket: Ticket) =>
	ticket.workState === "launching" ||
	ticket.workState === "working" ||
	ticket.workState === "shipping" ||
	awaitsMergeCheck(ticket) ||
	isBlocked(ticket);

/** A look is due before its time when this changes: a ticket came to need its machine, or its thread went to work. */
export const machinesKey = (tickets: readonly Ticket[]): string =>
	tickets
		.flatMap((ticket) => (needsItsMachine(ticket) ? [`${ticket.id}:${ticket.workState}:${isAtWork(ticket)}`] : []))
		.join();

/** Whether a thread that was told of an outage still has to hear of its end. */
const goesOn = ({ workState, execution }: Ticket) =>
	(workState === "working" || workState === "needs_you") && execution !== "stopped" && execution !== "archived";

/** The start of the id of a letter that tells of a machine. */
const OUTAGE_MAIL = "chief-outage:";

type Out = Readonly<Record<string, Pick<Outage, "name" | "since" | "said">>>;

/** Puts what is known of the machines on the board, and tells its threads what is new of it. */
function keepOutages(
	board: Board,
	out: Out,
	needed: ReadonlyMap<string, MachineId | undefined>,
	starts: string | undefined,
) {
	const { outages: before = {}, tasks } = board;
	const outages: Record<string, Outage> = {};
	for (const [machine, { name, since, said }] of Object.entries(out)) {
		const kept = before[machine];
		const waiting = Object.values(tasks).filter(
			(ticket) => needsItsMachine(ticket) && needed.get(ticket.id) === machine,
		);
		const told = (kept?.told ?? []).filter((id) => tasks[id] !== undefined && goesOn(tasks[id]));
		for (const ticket of waiting) {
			if (ticket.workState !== "working" || told.includes(ticket.id)) continue;
			// It still thinks that the machine is out, since the word that it is back was held.
			if (dropUnsent(ticket, OUTAGE_MAIL)) {
				told.push(ticket.id);
				continue;
			}
			if (!isAtWork(ticket)) continue;
			tell(ticket, lostText(name), OUTAGE_MAIL);
			log(ticket, "told", `${name} can't be reached. ${said}`, BOARD_NAME);
			told.push(ticket.id);
		}
		if (starts === machine) {
			const resuming = resumingIn(board).filter((ticket) => !isAtWork(ticket) && !waiting.includes(ticket));
			waiting.push(...startableIn(board), ...resuming);
		}
		if (waiting.length === 0 && told.length === 0) continue;
		outages[machine] = { ...(kept ?? { name, since, said }), waiting: waiting.map(({ id }) => id), told };
	}
	for (const [machine, { name, waiting, told }] of Object.entries(before)) {
		if (out[machine] !== undefined) continue;
		for (const id of new Set([...waiting, ...told])) {
			const ticket = tasks[id];
			if (ticket === undefined || !goesOn(ticket)) continue;
			// It has the usual time to go on before a reminder.
			touch(ticket);
			// Where it never heard of the outage, it needs no word of its end.
			if (!told.includes(id) || dropUnsent(ticket, OUTAGE_MAIL)) continue;
			tell(ticket, backText(name), OUTAGE_MAIL);
			log(ticket, "told", `${name} is back.`, BOARD_NAME);
		}
	}
	if (Object.keys(outages).length > 0) board.outages = outages;
	else delete board.outages;
}

/**
 * Asks for the machines that the board's next steps need, and keeps what it finds. Answers when one that is out is asked
 * again; `undefined`: all can be reached.
 */
export async function lookAtMachines(
	side: BoardSide,
	providers: Parameters<typeof hasReady>[2],
	root: Call,
): Promise<number | undefined> {
	const { board } = side;
	const { tasks, outages = {} } = board.value.value;
	const started = Object.values(tasks).filter(needsItsMachine);
	const starts = (await hasReady(side, root, providers)) ? await machineOf(side, undefined, root) : undefined;
	const needed = new Map(
		await Promise.all(started.map(async (ticket) => [ticket.id, await machineOf(side, ticket, root)] as const)),
	);
	const asked = new Set([starts, ...needed.values(), ...(Object.keys(outages) as MachineId[])]);
	asked.delete(undefined);
	if (asked.size === 0) return undefined;
	const workspace = await projectOf(side, root);
	const health = await root.get(MachineHealth, {});
	const machines = [...asked] as MachineId[];
	await Promise.all(machines.map((machine) => health.check({ workspace, machine }, root)));
	const known = health.out.value;
	const out = Object.fromEntries(machines.flatMap((machine) => (known[machine] ? [[machine, known[machine]]] : [])));
	const edit = (draft: Board) => keepOutages(draft, out, needed, starts);
	const now = plain(board.value.value);
	const before = JSON.stringify([now.outages, now.tasks]);
	edit(now);
	if (JSON.stringify([now.outages, now.tasks]) !== before)
		await board.change((draft) => {
			edit(draft);
			return null;
		}, root);
	const next = Object.values(out).map(({ nextAt }) => nextAt);
	return next.length === 0 ? undefined : Math.min(...next);
}

/** The outages Chief was not told of. A hold and a Chief that is not there yet keep them back. */
export const untoldOutages = ({ chief: { session, holdUntil }, outages = {} }: Board): string[] =>
	session === null || (holdUntil !== null && holdUntil > Date.now())
		? []
		: Object.keys(outages).filter((machine) => outages[machine]!.chiefTold !== true);

export async function tellOfOutages(side: BoardSide, root: Call): Promise<void> {
	const board = side.board.value.value;
	for (const machine of untoldOutages(board)) {
		const outage = board.outages![machine]!;
		const titles = outage.waiting.flatMap((id) => board.tasks[id]?.title ?? []);
		// The same outage has the same id, so one told just before a restart is not told again.
		const requestId = `chief-outage:${machine}:${outage.since}`;
		await tellChief(
			side,
			{
				text: chiefText(outage, titles),
				author: { kind: "plugin", plugin: chiefPlugin.name, name: CHECK_NAME },
				entry: { kind: ChiefCheckpoint.kind, data: { title: outage.name } },
				requestId,
			},
			root,
		);
		await side.board.change(({ outages }) => {
			const now = outages?.[machine];
			if (now?.since === outage.since) now.chiefTold = true;
			return null;
		}, root);
	}
}

const chiefText = ({ name, said, since }: Outage, titles: readonly string[]) =>
	`The machine ${name} can't be reached since ${new Date(since).toISOString()}: ${said}
Waiting for it: ${titles.map((title) => `"${title}"`).join(", ") || "nothing now"}.

Pi asks for it once in a while for all of them together, and goes on by itself when it is back: what was queued starts, reported work is checked and ships, and the threads at work are told. Don't try the machine yourself, and don't start, move or repeat this work elsewhere on your own. \`overview\` says in \`outages\` what still waits. You hear of this outage once. If the person has to act, such as to turn the machine on, end the turn with one answer that says so. Otherwise call all_well last and write no text.`;

const lostText = (name: string) =>
	`${name}, the machine you work on, can't be reached now. Don't try it again yourself: Pi asks for it, once for every thread, and tells you when it is back. If something is left that doesn't need it, do that. Otherwise end your turn without a report. A command that was cut off may have done its work all the same, so don't run it again before you have looked.`;

const backText = (name: string) =>
	`${name}, the machine you work on, is back. Go on where you stopped. First look at what a command that was cut off left behind, such as a commit, a push or a file, and repeat only what is missing. A question you asked still waits for its answer.`;
