import { arr, defineFacet, forbidden, invalid, obj, opt, type Static } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveConditions } from "./conditions.server.ts";
import { NextSessions, NOTHING_CHOSEN, OrchestrationKind, Preset, SlotModels } from "./contract.ts";
import { serveMachines } from "./machines.server.ts";
import { messages } from "./messages.ts";
import { chosenOf, type OldChosen, type OldRoles, slotsOf } from "./migrate.ts";
import { orchestratePlugin } from "./plugin.ts";
import { isBuiltIn, isNamed, STARTING_MODELS } from "./presets.ts";

export const StoredModels = obj({
	models: SlotModels,
	/** The four roles' models from before the three slots, kept as they were. */
	before: opt(obj({ specialist: ModelChoice, designer: ModelChoice, worker: ModelChoice, reviewer: ModelChoice })),
});

// Its name is from when it held a model for each role.
export const Models = orchestratePlugin.thingValue(OrchestrationKind, "roles", {
	version: 2,
	schema: StoredModels,
	empty: { models: STARTING_MODELS },
	migrate: (old): Static<typeof StoredModels> => {
		const before = old as OldRoles;
		return { models: { ...STARTING_MODELS, ...slotsOf(before) }, before };
	},
});
const Presets = orchestratePlugin.thingValue(OrchestrationKind, "presets", {
	version: 1,
	schema: arr(Preset),
	empty: [],
});
export const Next = orchestratePlugin.thingValue(OrchestrationKind, "next", {
	version: 2,
	schema: NextSessions,
	empty: {},
	migrate: (old) =>
		Object.fromEntries(
			Object.entries(old as Record<string, OldChosen>).map(([person, chosen]) => [person, chosenOf(chosen)]),
		),
});

const taken = (name: string) =>
	invalid("args", `orchestrate: there is a preset ${name} already; choose another name`, {
		message: messages.message("nameTaken"),
	});

export default defineFacet((host) => {
	serveMachines(host);
	serveConditions(host);
	thingServer(host, OrchestrationKind, {
		values: [Models, Presets, Next],
		implement: ({ thing, self }) => {
			const stored = Models.at(self, thing);
			const presets = Presets.at(self, thing);
			const next = Next.at(self, thing);
			return {
				models: () => self.derive([stored.value], ([{ models }]) => models),
				setModels: (change, ctx) => stored.update((now) => ({ ...now, models: { ...now.models, ...change } }), ctx),
				presets: () => presets.value,
				savePreset: ({ name: given, models }, ctx) => {
					const name = given.trim();
					if (name === "")
						throw invalid("args", "orchestrate: a preset needs a name", { message: messages.message("noName") });
					if (isBuiltIn(name)) throw taken(name);
					return presets.update((now) => {
						if (now.some((each) => isNamed(each, name))) throw taken(name);
						return [...now, { name, models }];
					}, ctx);
				},
				removePreset: ({ name }, ctx) => presets.update((now) => now.filter((each) => !isNamed(each, name)), ctx),
				next: () => next.value,
				setNext: async (chosen, ctx) => {
					const { principal } = ctx;
					if (principal?.kind !== "person") throw forbidden("orchestrate: only a person starts with a choice");
					const isNothing = JSON.stringify(chosen) === JSON.stringify(NOTHING_CHOSEN);
					await next.update(({ [principal.person]: old, ...others }) => {
						const before = old?.before;
						if (isNothing && before === undefined) return others;
						return { ...others, [principal.person]: { ...chosen, ...(before === undefined ? {} : { before }) } };
					}, ctx);
					return null;
				},
				takeNext: async ({ person }, ctx) => {
					const taken = next.value.value[person];
					if (taken === undefined) return null;
					await next.update(({ [person]: _taken, ...others }) => others, ctx);
					return taken;
				},
			};
		},
	});
});
