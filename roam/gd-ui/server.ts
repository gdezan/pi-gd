import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { GdUiKind, LookChange } from "./contract.ts";
import { lookOf } from "./pieces.ts";
import { gdUiPlugin } from "./plugin.ts";

const Stored = gdUiPlugin.thingValue(GdUiKind, "chosen", { version: 1, schema: LookChange, empty: {} });

export default defineFacet((host) => {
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
