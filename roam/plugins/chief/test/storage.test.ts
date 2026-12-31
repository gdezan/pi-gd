// What a large board writes to the server's store, whose outbox keeps every write until a backup took it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	idOf,
	sleep,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callAnswer, within } from "@earendil-works/pi-roam/v1/testing";
import { TrackerKind } from "../../tickets/contract.ts";
import type { Board } from "../contract.ts";
import { isAtWork } from "../queue.ts";
import { world } from "./board-world.ts";
import { asKept } from "./copied.ts";

const TICKETS = 150;
const ROUNDS = 24;
const EDITS = 60;
/** As many changes as the store keeps before it writes the whole board again. */
const HOLDS = 256;
const CHIEF = "gdezan.chief.project";
const TICKETS_BOARD = "gdezan.tickets.board";

type Write = {
	readonly kind: string;
	readonly id?: number;
	readonly record?: { readonly kind: string };
	readonly content?: { readonly kind: "base" | "delta" };
};
const totals = () => ({ writes: 0, wholeBoards: 0, bytes: 0 });
type Cost = { step: string; chief: ReturnType<typeof totals>; tickets: ReturnType<typeof totals> };

it(
	"stores a large board's changes alone, nothing of what its threads do now, and all of it through a restart",
	{
		timeout: 110_000,
	},
	async (t) => {
		const w = await world({ linesMs: 100 });
		try {
			const store = join(w.server().dataDir, "server", "store.sqlite");
			const sql = <T>(run: (db: DatabaseSync) => T): T => {
				const db = new DatabaseSync(store);
				db.exec("PRAGMA busy_timeout = 5000");
				try {
					return run(db);
				} finally {
					db.close();
				}
			};
			/** Answers once a second passed without a write. */
			const settled = async (): Promise<number> => {
				for (let before = -1; ; await sleep(1_000, within("a quiet store", context))) {
					const { last_seq: now } = sql((db) => db.prepare("SELECT last_seq FROM chord_meta").get()) as {
						last_seq: number;
					};
					if (now === before) return now;
					before = now;
				}
			};
			const costs: Cost[] = [];
			const measure = async (step: string, run: () => Promise<unknown>): Promise<Cost> => {
				const from = await settled();
				await run();
				await settled();
				const cost = sql((db) => {
					const of = db.prepare("SELECT kind FROM chord_documents WHERE id = ?");
					const rows = db.prepare("SELECT writes FROM chord_outbox WHERE seq > ?").all(from) as {
						writes: string;
					}[];
					const chief = totals();
					const tickets = totals();
					for (const write of rows.flatMap((row) => JSON.parse(row.writes) as Write[])) {
						const kind = write.record?.kind ?? (write.kind === "document.change" ? of.get(write.id!)?.kind : "");
						const board = kind === CHIEF ? chief : kind === TICKETS_BOARD ? tickets : undefined;
						if (!board) continue;
						board.writes++;
						board.bytes += Buffer.byteLength(JSON.stringify(write));
						if (write.content?.kind !== "delta") board.wholeBoards++;
					}
					return { step, chief, tickets };
				});
				costs.push(cost);
				return cost;
			};

			await w.person((board, ctx) => board.setRules({ start: "hand" }, ctx));
			const brief = (words: number) =>
				"Water the ferns on the north side and note how dry each one was. ".repeat(words);
			const ids: string[] = [];
			for (let at = 0; at < TICKETS; at += 50) {
				const tickets = Array.from({ length: 50 }, (_, index) => ({
					title: `Bed ${at + index}`,
					goal: brief(20),
					context: brief(15),
					done: brief(15),
					proof: brief(10),
					holdQueue: true,
				}));
				ids.push(...(await w.person((board, ctx) => board.add({ tickets }, ctx))).map(({ id }) => id));
			}
			const step = (round: number) =>
				round % 2 === 0
					? callAnswer("bash", { command: `sleep 0.3 # ${round}` })
					: callAnswer("read", { path: "care.txt", limit: round });
			const gardener = await w.model("Gardener", [
				...Array.from({ length: ROUNDS }, (_, at) => step(at)),
				"Watered.",
			]);
			const [works] = await w.person((board, ctx) =>
				board.add({ tickets: [{ title: "Water the plants", goal: "All of them.", model: gardener }] }, ctx),
			);
			await settled();
			// As the backup does once a Pi has one. The server reads it as it starts.
			sql((db) => db.exec("UPDATE chord_meta SET outbox = 1, outbox_floor = last_seq"));
			await w.restart();
			const boardBytes = Buffer.byteLength(JSON.stringify(await w.board()));

			const lines = new Set<string>();
			let shown = 0;
			const activity = await measure("a thread's run", async () => {
				const watching = w.person(async (board, ctx) => {
					let last: string | undefined;
					const watched = await board.project.watch(ctx);
					const look = ({ tasks }: Board) => {
						const now = tasks[works!.id]!.activityLine;
						if (now === last) return;
						last = now;
						shown++;
						if (now !== undefined) lines.add(now);
					};
					watched.start(async (call) => {
						if (call.kind === "value") look(call.value);
					});
					for (const isBusy of [true, false])
						await until(
							board.project,
							({ tasks }) => isAtWork(tasks[works!.id]!) === isBusy,
							within("the run", ctx),
						);
				});
				await w.person((board, ctx) => board.startQueued({ taskId: works!.id }, ctx));
				await watching;
			});
			const nothing = await measure("changes that change nothing", async () => {
				const order = Object.values((await w.board()).tasks)
					.sort((a, b) => a.queueOrder! - b.queueOrder!)
					.map(({ id }) => id);
				for (let turn = 0; turn < 10; turn++) {
					await w.person((board, ctx) => board.hold({ until: null }, ctx));
					await w.person((board, ctx) => board.reorderQueue({ taskIds: order }, ctx));
					const { title, updatedAt } = (await w.board()).tasks[ids[0]!]!;
					const saved = await w.person((board, ctx) => board.setTicket({ taskId: ids[0]!, title }, ctx));
					assert.equal(saved.updatedAt, updatedAt, "a save of the same words is no new revision");
				}
			});
			const edits = await measure("edits of single tickets", async () => {
				for (let at = 0; at < EDITS; at++)
					await w.person((board, ctx) => board.setTicket({ taskId: ids[at]!, title: `Bed ${at}, fern` }, ctx));
			});
			const together = await measure("edits at the same time", () =>
				Promise.all(
					ids
						.slice(0, 20)
						.flatMap((taskId, at) => [
							w.person((board, ctx) => board.setTicket({ taskId, context: `Row ${at}` }, ctx)),
							w.person((board, ctx) => board.setTicket({ taskId, constraints: `Before ${at}:00` }, ctx)),
						]),
				),
			);
			const synced = await measure("edits in Tickets", async () => {
				await w.as(w.owner, async (ctx) => {
					const list = await ctx.get(ThingsList, { workspace: w.project, kind: TrackerKind.name, from: "" });
					const { rows } = await until(list.list, (now) => now.rows.length > 0, ctx);
					const held = await ctx.get(TrackerKind.contract, {
						workspace: w.project,
						thing: idOf(TrackerKind, rows.at(-1)!)!,
					});
					const tracker = withTicks(held, "edit")!;
					for (const [at, ticket] of ids.slice(20, 30).entries())
						await tracker.update({ ticket, proof: `Photo ${at}` }, ctx);
				});
				await w.board(({ tasks }) => ids.slice(20, 30).every((id, at) => tasks[id]!.proof === `Photo ${at}`));
			});
			const tomorrow = Date.now() + 86_400_000;
			const many = await measure("changes until the whole board is stored again", async () => {
				for (let at = 1; at <= HOLDS; at++)
					await w.person((board, ctx) => board.hold({ until: (tomorrow + at) as EpochMs, reason: "Rain" }, ctx));
			});
			t.diagnostic(
				`a board of ${boardBytes} bytes; what the thread does was shown ${shown} times: ${[...lines].join(", ")}`,
			);
			for (const each of costs) t.diagnostic(JSON.stringify(each));

			const { tasks } = await w.board();
			for (const [at, id] of ids.entries()) {
				const { title, context: beside, constraints, proof } = tasks[id]!;
				assert.equal(title, at < EDITS ? `Bed ${at}, fern` : `Bed ${at}`);
				if (at < 20) assert.deepEqual([beside, constraints], [`Row ${at}`, `Before ${at}:00`]);
				if (at >= 20 && at < 30) assert.equal(proof, `Photo ${at - 20}`);
			}
			await w.restart();
			const { tasks: after, chief } = await w.board();
			assert.equal(chief.holdUntil, tomorrow + HOLDS);
			for (const [id, ticket] of Object.entries(tasks)) assert.deepEqual(asKept(after[id]!), asKept(ticket));

			assert.ok(lines.has("Using bash") && shown > ROUNDS / 2, `its line changed ${shown} times: ${[...lines]}`);
			assert.equal(nothing.chief.writes + nothing.tickets.writes, 0);
			assert.ok(activity.chief.writes < ROUNDS, "no write for what it does now");
			assert.equal(many.chief.wholeBoards, 1);
			assert.equal(many.tickets.writes, 0, "a Chief hold leaves Tickets alone");
			for (const { step, chief, tickets } of [activity, edits, together, synced]) {
				assert.equal(chief.wholeBoards + tickets.wholeBoards, 0, step);
				const bytes = chief.bytes + tickets.bytes;
				assert.ok(chief.bytes < boardBytes / 10, step);
				assert.ok(bytes < boardBytes / 4, `${step}: ${bytes} bytes across both boards`);
			}
			assert.ok(edits.tickets.writes > 0 && synced.tickets.writes > 0, "count both directions of ticket sync");
			assert.deepEqual(w.errors(), []);
		} finally {
			await w.close();
		}
	},
);
