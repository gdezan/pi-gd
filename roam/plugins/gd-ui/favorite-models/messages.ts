// The texts people read; all but the favorites' are Pi Roam's own picker's.
import { favoriteModelsPlugin } from "./plugin.ts";

export const messages = favoriteModelsPlugin.messages({
	en: {
		kindTitle: "Favorite models",
		tickRead: "Read",
		tickEdit: "Edit",
		note: "The models the model picker lists before a search. Star one in the picker's search results, or ask an agent to. The favorites are turned on or off in Settings → gd-ui.",
		addFavorite: (name: string) => `Add ${name} to favorites`,
		removeFavorite: (name: string) => `Remove ${name} from favorites`,
		searchAll: "Search all models",
		model: "Model",
		/** A model's name as its skeleton's size while the models load; never shown. */
		modelSkeleton: "Model name",
		chooseModel: "Choose a model",
		noModel: "No model chosen",
		noModelRow: "No model",
		search: "Search models",
		noneFound: "No models found.",
		notAvailable: "Not available here",
		noProviders: "No models here: a model provider in this workspace or above gives them",
		noModelsHere: "No models here: a model provider in this place or above gives them.",
		addProvider: "Add a model provider",
		thinkingLevel: "Thinking level",
		thinking: "Thinking",
		pickedModel: (name: string, provider: string) => `Model: ${name} (${provider})`,
		pickedLevel: (level: string) => `Thinking level: ${level}`,
		modelsTitle: "Models",
	},
});
