import assert from "node:assert/strict";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	epochNow,
	nul,
	schemaFingerprint,
	union,
	until,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { TrackerBoard, TrackerKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { ticketsPlugin } from "../plugin.ts";
import server from "../server.ts";

const schema = union([TrackerBoard, nul()]);
const previous = ticketsPlugin.thing("tracker", {
	version: 1,
	state: { board: schema },
	methods: {},
	ticks: { read: { label: messages.message("tickRead"), gives: ["board"], atLeast: viewer } },
});
const old = ticketsPlugin.thingValue(previous, "board", { version: 1, schema, empty: null });
const before = defineFacet((host) => {
	thingServer(host, previous, {
		values: [old],
		implement: ({ self, thing }) => ({ board: () => old.at(self, thing).value }),
	});
});

it("keeps a version 1 ticket board through an edit and reload", async () => {
	assert.equal(schemaFingerprint(schema, "board"), "ce7d76f9df0ad154");
	const k = await kindServer(
		{ name: ticketsPlugin.name, root: import.meta.dirname, server: before },
		TrackerKind,
		context,
	);
	try {
		const project = await k.workspace(ids.session("project"));
		const person = await k.person("Ann", project);
		const thing = await k.thingIn(project);
		const at = epochNow();
		const board: TrackerBoard = {
			prefix: "MAP",
			nextNumber: 8,
			revision: 29,
			labels: [{ id: "red", name: "Bug", color: "red" }],
			tickets: {
				map: {
					id: "map",
					number: 7,
					title: "Draw a map",
					goal: "Show the way",
					status: "done",
					order: 0,
					priority: "low",
					assignee: { kind: "chief" },
					labels: ["red"],
					linkedSessions: [ids.session("drawing")],
					comments: [{ id: "reply", text: "Printed", by: "Ann", byPerson: true, at }],
					docs: [{ thingId: "guide", title: "Guide", addedAt: at }],
					attachments: [
						{
							id: "photo",
							caption: "Map",
							file: { id: "proof", kind: "picture", mime: "image/png", size: 123 },
							by: "Ann",
							at,
						},
					],
					activity: [{ kind: "status", at, said: "Done" }],
					createdAt: at,
					updatedAt: at,
				},
			},
		};
		await k.host.root((ctx) => old.start(thing, board, ctx), context);
		await k.world.reload(ticketsPlugin.name, context, server);
		await k.holding(person, project, thing, async (ref, ctx) => {
			const tracker = withTicks(ref, "use")!;
			assert.deepEqual(await until(tracker.board, () => true, ctx), board);
			const [next] = await tracker.create({ tickets: [{ title: "Update the guide" }] }, ctx);
			assert.equal(next!.number, 8);
		});
		await k.reload();
		await k.holding(person, project, thing, async (ref, ctx) => {
			const after = await until(withTicks(ref, "read")!.board, () => true, ctx);
			assert.deepEqual(after.tickets.map, board.tickets.map);
			assert.equal(after.nextNumber, 9);
			assert.equal(after.revision, 30);
			assert.equal(Object.values(after.tickets).find(({ number }) => number === 8)?.title, "Update the guide");
		});
	} finally {
		await k.close();
	}
});
