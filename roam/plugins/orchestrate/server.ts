import { defineFacet, forbidden, obj, type Static } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveConditions } from "./conditions.server.ts";
import { DEFAULT_OVERRIDES, NextSessions, NOTHING_CHOSEN, OrchestrationKind, Overrides } from "./contract.ts";
import { serveMachines } from "./machines.server.ts";
import { migrateChosen, migrateDefaults } from "./migrate.ts";
import { orchestratePlugin } from "./plugin.ts";

export const StoredOverrides = obj({ overrides: Overrides });

// Its key stays "roles" from v1 so existing stored records migrate in place.
export const StoredDefaults = orchestratePlugin.thingValue(OrchestrationKind, "roles", {
	version: 4,
	schema: StoredOverrides,
	empty: { overrides: DEFAULT_OVERRIDES },
	migrate: (old): Static<typeof StoredOverrides> => ({ overrides: migrateDefaults(old as never) }),
});

export const Next = orchestratePlugin.thingValue(OrchestrationKind, "next", {
	version: 4,
	schema: NextSessions,
	empty: {},
	migrate: (old) =>
		Object.fromEntries(
			Object.entries((old ?? {}) as Record<string, unknown>).map(([person, chosen]) => [
				person,
				migrateChosen(chosen as never),
			]),
		),
});

export default defineFacet((host) => {
	serveMachines(host);
	serveConditions(host);
	thingServer(host, OrchestrationKind, {
		values: [StoredDefaults, Next],
		implement: ({ thing, self }) => {
			const stored = StoredDefaults.at(self, thing);
			const next = Next.at(self, thing);
			return {
				overrides: () => self.derive([stored.value], ([{ overrides }]) => overrides),
				setOverrides: (change, ctx) =>
					stored.update((now) => ({ ...now, overrides: { ...now.overrides, ...change } }), ctx),
				next: () => next.value,
				setNext: async (chosen, ctx) => {
					const { principal } = ctx;
					if (principal?.kind !== "person") throw forbidden("orchestrate: only a person starts with a choice");
					const isNothing = JSON.stringify(chosen) === JSON.stringify(NOTHING_CHOSEN);
					await next.update(
						({ [principal.person]: _old, ...others }) =>
							isNothing ? others : { ...others, [principal.person]: chosen },
						ctx,
					);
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
