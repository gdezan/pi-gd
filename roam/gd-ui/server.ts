import { bool, defineFacet, map } from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { GdUiKind, RecentSessions } from "./contract.ts";
import { lookOf } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";

/** The switches turned by hand, by piece. A map, as the pieces come and go without another version. */
const Stored = gdUiPlugin.thingValue(GdUiKind, "chosen", {
	version: 2,
	schema: map(bool()),
	empty: {},
	// Version 1 named each piece in its schema.
	migrate: (old) => old as Record<string, boolean>,
});

export default defineFacet((host) => {
	serveSelections(host, [RecentSessions]);
	thingServer(host, GdUiKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				look: () => self.derive([stored.value], ([chosen]) => lookOf(chosen)),
				change: (change, ctx) => stored.update((now) => ({ ...now, ...change }), ctx),
			};
		},
	});
});
