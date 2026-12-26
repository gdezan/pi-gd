import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, PI_WORKSPACE, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { ProviderUsageKind } from "../../provider-usage/contract.ts";
import { world } from "./world.ts";

it("runs Chief with provider usage installed", async () => {
	const w = await world({ usage: true });
	try {
		assert.deepEqual(await w.script("return { ok: true };"), { ok: true });
		const ids = await w.server.host.root(async (root) => {
			const things = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: ProviderUsageKind.name, from: "" });
			const { rows } = await until(things.list, (list) => list.rows.length > 0, context);
			return rows.map(({ thing }) => thing);
		}, context);
		assert.ok(ids.length > 0, "provider usage seeded its thing");
	} finally {
		await w.close();
	}
});
