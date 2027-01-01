// Defaults and next-session choices from while each of four helper roles had a model, and while there were three modes.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arr,
	bool,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type IdOf,
	map,
	nul,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	schemaFingerprint,
	str,
	union,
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
import server, { Next, StoredDefaults, StoredOverrides } from "../server.ts";

const OldRoles = obj({
	specialist: ModelChoice,
	designer: ModelChoice,
	worker: ModelChoice,
	reviewer: ModelChoice,
});
const OldRolesChosen = obj({
	specialist: opt(ModelChoice),
	designer: opt(ModelChoice),
	worker: opt(ModelChoice),
	reviewer: opt(ModelChoice),
});
const OldNext = map(obj({ on: bool(), roles: OldRolesChosen }));
const OldSlots = obj({ lead: ModelChoice, worker: ModelChoice, reviewer: ModelChoice });
const Mode = oneOf("solo", "team", "relay");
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
const slots = { lead: roles.specialist, worker: roles.worker, reviewer: roles.reviewer };
const READ_TICK = { label: messages.message("tickRead"), atLeast: viewer } as const;

/** An old server, what it stored, and what of that is left. */
function fourRoles() {
	const kind = orchestratePlugin.thing("mode", {
		version: 1,
		state: { roles: OldRoles },
		methods: {},
		ticks: { read: { ...READ_TICK, gives: ["roles"] } },
	});
	// A write of the empty value stores nothing, so it is not what gets written.
	const empty = { ...roles, designer: roles.worker };
	const defaults = orchestratePlugin.thingValue(kind, "roles", { version: 1, schema: OldRoles, empty });
	const next = orchestratePlugin.thingValue(kind, "next", { version: 1, schema: OldNext, empty: {} });
	return {
		server: defineFacet((host) => {
			thingServer(host, kind, {
				values: [defaults, next],
				implement: ({ self, thing }) => ({ roles: () => defaults.at(self, thing).value }),
			});
		}),
		write: async (thing: IdOf<typeof kind>, person: string, ctx: Ctx<PiRoamPrincipal>) => {
			await defaults.start(thing, roles, ctx);
			await next.start(
				thing,
				{
					ann: { on: true, roles },
					[person]: { on: true, roles },
					bo: { on: true, roles: { designer: roles.designer } },
					sam: { on: false, roles: {} },
				},
				ctx,
			);
		},
		migrated: {
			ann: { on: true, overrides: { reviewer: roles.reviewer } },
			bo: { on: true, overrides: {} },
			sam: { on: false, overrides: {} },
		},
	};
}

function threeModes() {
	const Stored = obj({ models: OldSlots, before: opt(OldRoles) });
	const Chosen = obj({
		mode: Mode,
		models: obj({ lead: opt(ModelChoice), worker: opt(ModelChoice), reviewer: opt(ModelChoice) }),
		before: opt(map(ModelChoice)),
	});
	const Presets = arr(obj({ name: str(), models: OldSlots }));
	const kind = orchestratePlugin.thing("mode", {
		version: 2,
		state: { models: OldSlots },
		methods: {},
		ticks: { read: { ...READ_TICK, gives: ["models"] } },
	});
	const defaults = orchestratePlugin.thingValue(kind, "roles", {
		version: 2,
		schema: Stored,
		empty: { models: slots },
	});
	const presets = orchestratePlugin.thingValue(kind, "presets", { version: 1, schema: Presets, empty: [] });
	const next = orchestratePlugin.thingValue(kind, "next", { version: 2, schema: map(Chosen), empty: {} });
	return {
		server: defineFacet((host) => {
			thingServer(host, kind, {
				values: [defaults, presets, next],
				implement: ({ self, thing }) => ({
					models: () => self.derive([defaults.at(self, thing).value], ([now]) => now.models),
				}),
			});
		}),
		write: async (thing: IdOf<typeof kind>, person: string, ctx: Ctx<PiRoamPrincipal>) => {
			await defaults.start(thing, { models: slots, before: roles }, ctx);
			await presets.start(thing, [{ name: "Mine", models: slots }], ctx);
			await next.start(
				thing,
				{
					ann: { mode: "relay", models: slots, before: roles },
					[person]: { mode: "team", models: { reviewer: roles.reviewer } },
					bo: { mode: "team", models: { lead: roles.designer } },
					sam: { mode: "solo", models: {} },
				},
				ctx,
			);
		},
		migrated: {
			ann: { on: true, overrides: { reviewer: roles.reviewer } },
			bo: { on: true, overrides: {} },
			sam: { on: false, overrides: {} },
		},
	};
}

function twoOverrides() {
	const Thinking = oneOf("off", "minimal", "low", "medium", "high", "xhigh", "max");
	const Reader = union([ModelChoice, obj({ thinking: Thinking }), nul()]);
	const Reviewer = union([ModelChoice, nul()]);
	const OldOverrides = obj({ reader: Reader, reviewer: Reviewer });
	const OldChosen = obj({ on: bool(), overrides: obj({ reader: opt(Reader), reviewer: opt(Reviewer) }) });
	const Stored = obj({ overrides: OldOverrides });
	const kind = orchestratePlugin.thing("mode", {
		version: 3,
		state: { overrides: OldOverrides },
		methods: {},
		ticks: { read: { ...READ_TICK, gives: ["overrides"] } },
	});
	const defaults = orchestratePlugin.thingValue(kind, "roles", {
		version: 3,
		schema: Stored,
		empty: { overrides: { reader: null, reviewer: null } },
	});
	const next = orchestratePlugin.thingValue(kind, "next", { version: 3, schema: map(OldChosen), empty: {} });
	return {
		server: defineFacet((host) => {
			thingServer(host, kind, {
				values: [defaults, next],
				implement: ({ self, thing }) => ({
					overrides: () => self.derive([defaults.at(self, thing).value], ([now]) => now.overrides),
				}),
			});
		}),
		write: async (thing: IdOf<typeof kind>, person: string, ctx: Ctx<PiRoamPrincipal>) => {
			await defaults.start(thing, { overrides: { reader: null, reviewer: roles.reviewer } }, ctx);
			await next.start(
				thing,
				{
					ann: { on: true, overrides: { reviewer: roles.reviewer } },
					[person]: { on: true, overrides: { reader: { thinking: "low" } } },
					bo: { on: true, overrides: {} },
					sam: { on: false, overrides: {} },
				},
				ctx,
			);
		},
		migrated: {
			ann: { on: true, overrides: { reviewer: roles.reviewer } },
			bo: { on: true, overrides: {} },
			sam: { on: false, overrides: {} },
		},
	};
}

const Inspection = orchestratePlugin.local("test-inspection", {
	version: 1,
	params: { thing: str<IdOf<typeof OrchestrationKind>>() },
	members: { defaults: StoredOverrides, next: NextSessions },
});
const inspectable = defineFacet((host, self) => {
	server.setup(host, self);
	host.serve(Inspection, ({ thing }, self) => ({
		defaults: StoredDefaults.at(self, thing).value,
		next: Next.at(self, thing).value,
	}));
});

for (const [when, stored] of [
	["each of four roles had a model", fourRoles],
	["there were three modes", threeModes],
	["there were reader and reviewer overrides", twoOverrides],
] as const)
	it(`keeps who had it on, and the reviewer's model, from while ${when}, through the next write`, async () => {
		if (stored === fourRoles) {
			assert.equal(schemaFingerprint(OldRoles, "roles"), "5a16b8746313ee01");
			assert.equal(schemaFingerprint(OldNext, "next"), "3b31ef9a1dba7887");
		}
		const old = stored();
		const k = await kindServer(
			{ name: orchestratePlugin.name, root: import.meta.dirname, server: old.server },
			OrchestrationKind,
			context,
		);
		try {
			const place = await k.workspace(ids.session("place"));
			const person = await k.person("Ann", place);
			const thing = await k.thingIn(place);
			await k.host.root((ctx) => old.write(thing as never, person.person, ctx), context);
			await k.world.reload(orchestratePlugin.name, context, inspectable);
			const reviewing = { worker: null, reader: null, reviewer: roles.reviewer };
			await k.holding(person, place, thing, async (ref, ctx) => {
				const now = withTicks(ref, "edit")!;
				assert.deepEqual(await until(now.overrides, () => true, ctx), reviewing);
				await now.setOverrides({ worker: roles.worker, reader: { thinking: "low" } }, ctx);
				await withTicks(ref, "start")!.setNext({ on: true, overrides: {} }, ctx);
			});
			await k.host.root(async (ctx) => {
				const kept = await ctx.get(Inspection, { thing });
				assert.deepEqual(kept.defaults.value, {
					overrides: { ...reviewing, worker: roles.worker, reader: { thinking: "low" } },
				});
				assert.deepEqual(kept.next.value, { ...old.migrated, [person.person]: { on: true, overrides: {} } });
			}, context);
		} finally {
			await k.close();
		}
	});
