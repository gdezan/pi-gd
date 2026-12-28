import assert from "node:assert/strict";
import { it } from "node:test";
import { inspect } from "node:util";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	PI_WORKSPACE,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, within } from "@earendil-works/pi-roam/v1/testing";
import { LimitedProvider, scripted, testLimitedPlugin } from "../../../test/limited/contract.ts";
import { ProviderUsageKind } from "../../provider-usage/contract.ts";
import { answerUsage } from "../../provider-usage/test/stand-ins.ts";
import { world } from "./world.ts";

it("holds automatic starts on the resolved provider until its limit resets", async () => {
	const answers = answerUsage();
	const w = await world({ usage: true, stallMs: 2_000 });
	try {
		await w.lead();
		const provider = await w.server.host.root(async (root) => {
			const things = await root.get(Things, {});
			const workspace = await things.pi({}, root);
			const by = { kind: "plugin", plugin: testLimitedPlugin.name } as const;
			const input = { type: "anthropic", token: "claude-token" };
			return (await makeThing(things, LimitedProvider, { workspace, name: "Claude", input, by }, root)).thing;
		}, context);
		const model = { provider, model: ids.model("claude-sonnet-4-6"), thinking: "off" } as const;
		const ticket = { title: "Inspect", goal: scripted({ resetsIn: 6000 }), useWorktree: false };
		const [first] = await w.person((board, ctx) => board.add({ tickets: [{ ...ticket, model }] }, ctx));
		const resetAt = await w.server.host.root(async (root) => {
			const things = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: ProviderUsageKind.name, from: "" });
			const { rows } = await until(things.list, (list) => list.rows.length > 0, within("provider usage", root));
			const usage = withTicks(
				await root.get(ProviderUsageKind.contract, {
					workspace: PI_WORKSPACE,
					thing: idOf(ProviderUsageKind, rows[0]!)!,
				}),
				"read",
			)!;
			const cooldowns = await until(usage.cooldowns, (now) => !!now[provider], within("the cooldown", root));
			return cooldowns[provider]!.resetAt;
		}, context);
		await w.person((board, ctx) => board.setRules({ models: { worker: model } }, ctx));
		const [simple, named, other] = await w.person((board, ctx) =>
			board.add(
				{
					tickets: [
						{ ...ticket, slot: "worker" },
						{ ...ticket, model },
						{ ...ticket, model: w.quiet },
					],
				},
				ctx,
			),
		);
		assert.deepEqual([simple!.workState, named!.workState, other!.workState], ["queued", "queued", "launching"]);
		assert.deepEqual(await w.script("return { ok: true };"), { ok: true });
		const tellsOfLimit = () => {
			const prompt = w.h.sections().get("chief-context")!;
			assert.match(prompt, /## Provider limits in effect/);
			assert.ok(prompt.includes(new Date(resetAt).toISOString()));
		};
		tellsOfLimit();
		await w.h.restart(context);
		assert.deepEqual(await w.script("return { ok: true };"), { ok: true });
		tellsOfLimit();
		assert.doesNotMatch(inspect(w.h.errors, { depth: 5 }), /registry_conflict/);
		await w.person((board, ctx) => board.checkIn({ taskId: first!.id, minutes: 0 }, ctx));
		await w.ticket(first!.id, ({ checkAt }) => checkAt != null && checkAt > resetAt);
		const started = await w.ticket(simple!.id, ({ workState }) => workState !== "queued");
		assert.ok(started.attempts[0]!.startedAt >= resetAt);
		assert.equal((await w.board()).tasks[first!.id]!.stalledNudges, 0);
	} finally {
		await w.close();
		answers.restore();
	}
});
