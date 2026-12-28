// Worktrees recorded before one could be a subagent's own.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet, method, obj, ThingId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { gitPlugin } from "../plugin.ts";
import { WorktreeRecordV1, WorktreesKind } from "../worktrees/contract.ts";
import { RecordsV1, Store, serveStore } from "../worktrees/server.ts";

const OldStore = gitPlugin.local("worktrees-store", {
	version: 1,
	params: {},
	members: { put: method(obj({ thing: ThingId, record: WorktreeRecordV1 })) },
});
const oldFacet = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const records = self.table(RecordsV1);
		return {
			put: ({ thing, record }, ctx) =>
				self.tx(async (tx) => {
					tx.put(records, { thing, id: record.id, record });
					return null;
				}, ctx),
		};
	});
});

it("reads the worktrees version 1 wrote, and keeps a writer beside them", async () => {
	const thing = ids.thing("w", WorktreesKind);
	const record = {
		id: "a",
		machine: "m" as MachineId,
		repoRoot: ids.folder("/repo"),
		path: ids.folder("/trees/a"),
		branch: "pi/a",
		baseBranch: "main",
		startFromOrigin: true,
		createdAt: ids.epochMs(1),
		lastActiveAt: ids.epochMs(2),
		sessions: [ids.session("s")],
		renamed: false,
	};
	const own = { ...record, id: "b", writer: { session: ids.session("s"), name: "worker-b", base: "abc" } };
	const k = await kindServer(
		{ name: gitPlugin.name, root: import.meta.dirname, server: oldFacet },
		WorktreesKind,
		context,
	);
	try {
		await k.host.root(async (ctx) => (await ctx.get(OldStore, {})).put({ thing, record }, ctx), context);
		await k.world.reload(gitPlugin.name, context, defineFacet(serveStore));
		await k.host.root(async (ctx) => {
			const store = await ctx.get(Store, {});
			assert.deepEqual(await store.of({ thing }, ctx), [record]);
			await store.put({ thing, record: own }, ctx);
			assert.deepEqual(await store.of({ thing }, ctx), [record, own]);
		}, context);
	} finally {
		await k.close();
	}
});
