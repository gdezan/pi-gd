// The favorite models: one list in Pi, starred by people in the picker and by agents with tools.
import { arr, editor, method, obj, participant, type Static, viewer } from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { favoriteModelsPlugin } from "./plugin.ts";

const FAVORITES_MAX = 500;

export const FavoriteModel = obj({ provider: ProviderId, model: ModelId });
export type FavoriteModel = Static<typeof FavoriteModel>;

export const FavoriteList = arr(FavoriteModel, { max: FAVORITES_MAX });

export const FavoriteModelsKind = favoriteModelsPlugin.thing("favorites", {
	version: 1,
	state: { models: FavoriteList },
	methods: { add: method(FavoriteModel), remove: method(FavoriteModel) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["models"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "add", "remove"],
			// A session's agents are Participants of what lives in Pi.
			atLeast: { people: editor, agents: participant },
		},
	},
	seed: { name: "Favorite models", input: {} },
});
