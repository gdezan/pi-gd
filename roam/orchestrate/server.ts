import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { OrchestrationKind, RoleModels } from "./contract.ts";
import { orchestratePlugin } from "./plugin.ts";
import { STARTING_ROLES } from "./starting-roles.ts";

const Stored = orchestratePlugin.thingValue(OrchestrationKind, "roles", {
	version: 1,
	schema: RoleModels,
	empty: STARTING_ROLES,
});

export default defineFacet((host) => {
	thingServer(host, OrchestrationKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				roles: () => stored.value,
				setRoles: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});
