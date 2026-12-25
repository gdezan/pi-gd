import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CommitsKind, DEFAULT_SETTINGS, Settings } from "./contract.ts";
import { gitPlugin } from "./plugin.ts";
import { worktreesServer } from "./worktrees/server.ts";

const Stored = gitPlugin.thingValue(CommitsKind, "chosen", {
	version: 1,
	schema: Settings,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	worktreesServer(host);
	thingServer(host, CommitsKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				settings: () => stored.value,
				setFields: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});
