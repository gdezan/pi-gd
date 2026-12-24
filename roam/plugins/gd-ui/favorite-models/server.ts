import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { FavoriteList, type FavoriteModel, FavoriteModelsKind } from "./contract.ts";
import { favoriteModelsPlugin } from "./plugin.ts";
import { STARTING_FAVORITES } from "./starting-favorites.ts";

const Stored = favoriteModelsPlugin.thingValue(FavoriteModelsKind, "models", {
	version: 1,
	schema: FavoriteList,
	empty: STARTING_FAVORITES,
});

export function favoriteModelsServer(host: FacetHost<PiRoamPrincipal>) {
	thingServer(host, FavoriteModelsKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				models: () => stored.value,
				add: (added, ctx) => stored.update((now) => (now.some(same(added)) ? now : [...now, added]), ctx),
				remove: (removed, ctx) => stored.update((now) => now.filter((each) => !same(removed)(each)), ctx),
			};
		},
	});
}

const same = (a: FavoriteModel) => (b: FavoriteModel) => a.provider === b.provider && a.model === b.model;
