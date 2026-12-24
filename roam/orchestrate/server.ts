import { defineFacet, forbidden } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { hasRoles, NextSessions, OrchestrationKind, RoleModels } from "./contract.ts";
import { orchestratePlugin } from "./plugin.ts";
import { STARTING_ROLES } from "./starting-roles.ts";

const Stored = orchestratePlugin.thingValue(OrchestrationKind, "roles", {
	version: 1,
	schema: RoleModels,
	empty: STARTING_ROLES,
});
const Next = orchestratePlugin.thingValue(OrchestrationKind, "next", { version: 1, schema: NextSessions, empty: {} });

export default defineFacet((host) => {
	thingServer(host, OrchestrationKind, {
		values: [Stored, Next],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			const next = Next.at(self, thing);
			return {
				roles: () => stored.value,
				setRoles: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
				next: () => next.value,
				setNext: async (chosen, ctx) => {
					const { principal } = ctx;
					if (principal?.kind !== "person") throw forbidden("orchestrate: only a person starts with a choice");
					await next.update(({ [principal.person]: _before, ...others }) => {
						return chosen.on || hasRoles(chosen.roles) ? { ...others, [principal.person]: chosen } : others;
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
