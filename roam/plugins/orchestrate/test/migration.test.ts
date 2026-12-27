// Settings from while each of four helper roles had a model of its own.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	bool,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type IdOf,
	map,
	obj,
	opt,
	schemaFingerprint,
	str,
	until,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { NextSessions, OrchestrationKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { orchestratePlugin } from "../plugin.ts";
import { STARTING_MODELS } from "../presets.ts";
import server, { Models, Next, StoredModels } from "../server.ts";

const OldModels = obj({
	specialist: ModelChoice,
	designer: ModelChoice,
	worker: ModelChoice,
	reviewer: ModelChoice,
});
const OldNext = map(
	obj({
		on: bool(),
		roles: obj({
			specialist: opt(ModelChoice),
			designer: opt(ModelChoice),
			worker: opt(ModelChoice),
			reviewer: opt(ModelChoice),
		}),
	}),
);
const model = (name: string): ModelChoice => ({
	provider: "p" as ModelChoice["provider"],
	model: ids.model(name),
	thinking: "high",
});
const roles = {
	specialist: model("specialist"),
	designer: model("designer"),
	worker: model("worker"),
	reviewer: model("reviewer"),
};
const oldKind = orchestratePlugin.thing("mode", {
	version: 1,
	state: { roles: OldModels },
	methods: {},
	ticks: { read: { label: messages.message("tickRead"), gives: ["roles"], atLeast: viewer } },
});
const oldRoles = orchestratePlugin.thingValue(oldKind, "roles", {
	version: 1,
	schema: OldModels,
	empty: { ...roles, designer: roles.worker },
});
const oldNext = orchestratePlugin.thingValue(oldKind, "next", { version: 1, schema: OldNext, empty: {} });
const oldServer = defineFacet((host) => {
	thingServer(host, oldKind, {
		values: [oldRoles, oldNext],
		implement: ({ self, thing }) => ({ roles: () => oldRoles.at(self, thing).value }),
	});
});

const Inspection = orchestratePlugin.local("test-inspection", {
	version: 1,
	params: { thing: str<IdOf<typeof OrchestrationKind>>() },
	members: { models: StoredModels, next: NextSessions },
});
const inspectable = defineFacet((host, self) => {
	server.setup(host, self);
	host.serve(Inspection, ({ thing }, self) => ({
		models: Models.at(self, thing).value,
		next: Next.at(self, thing).value,
	}));
});

it("keeps the chosen models as the three slots, and the four as they were, through the next write", async () => {
	assert.equal(schemaFingerprint(OldModels, "roles"), "5a16b8746313ee01");
	assert.equal(schemaFingerprint(OldNext, "next"), "3b31ef9a1dba7887");
	const k = await kindServer(
		{ name: orchestratePlugin.name, root: import.meta.dirname, server: oldServer },
		OrchestrationKind,
		context,
	);
	try {
		const place = await k.workspace(ids.session("place"));
		const person = await k.person("Ann", place);
		const thing = await k.thingIn(place);
		await k.host.root(async (ctx) => {
			await oldRoles.start(thing, roles, ctx);
			await oldNext.start(
				thing,
				{
					ann: { on: true, roles },
					[person.person]: { on: true, roles },
					bo: { on: true, roles: { designer: roles.designer } },
					sam: { on: false, roles: {} },
				},
				ctx,
			);
		}, context);
		await k.world.reload(orchestratePlugin.name, context, inspectable);
		const { specialist: lead, worker, reviewer } = roles;
		await k.holding(person, place, thing, async (ref, ctx) => {
			const now = withTicks(ref, "edit")!;
			assert.deepEqual(await until(now.models, () => true, ctx), { lead, worker, reviewer });
			assert.deepEqual(await until(now.presets, () => true, ctx), []);
			await now.setModels({ worker: STARTING_MODELS.worker }, ctx);
			await withTicks(ref, "start")!.setNext({ mode: "relay", models: {} }, ctx);
		});
		await k.host.root(async (ctx) => {
			const stored = await ctx.get(Inspection, { thing });
			assert.deepEqual(stored.models.value, {
				models: { lead, worker: STARTING_MODELS.worker, reviewer },
				before: roles,
			});
			assert.deepEqual(stored.next.value, {
				ann: { mode: "team", models: { lead, worker, reviewer }, before: roles },
				[person.person]: { mode: "relay", models: {}, before: roles },
				bo: { mode: "team", models: { lead: roles.designer }, before: { designer: roles.designer } },
				sam: { mode: "solo", models: {} },
			});
		}, context);
	} finally {
		await k.close();
	}
});
