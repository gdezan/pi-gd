import { idOf, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useMemo } from "react";
import { FavoriteModelsKind } from "./contract.ts";
import { type ListedModel, modelKey } from "./model-list.ts";

export type Favorites = {
	/** The favorites' `modelKey`s; none while they load or for a person who may not read them. */
	readonly keys: ReadonlySet<string>;
	/** Adds or removes a favorite; `undefined` for a person who may not. */
	readonly toggle: ((model: ListedModel) => void) | undefined;
	readonly error: string | undefined;
};

const INFO = ["info"] as const;
const MODELS = ["models"] as const;

/** The Pi's favorite models. */
export function useFavorites(): Favorites {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: FavoriteModelsKind, from: "here" });
	// One lives in Pi: its row is the list's one.
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(FavoriteModelsKind, row);
	const hold = useThing(FavoriteModelsKind, at ?? PI_WORKSPACE, thing, MODELS);
	const models = hold.kind === "ready" ? hold.held.data.models : undefined;
	const edit = hold.kind === "ready" ? hold.held.can.edit : undefined;
	const { overlap, error } = useAction(hold.kind === "ready" ? hold.held : undefined);
	const keys = useMemo(
		() => new Set((models ?? []).map(({ provider, model }) => modelKey(provider, model))),
		[models],
	);
	const toggle = useCallback(
		({ key, provider, info }: ListedModel) => {
			const model = { provider, model: info.model };
			void overlap((ctx) => (keys.has(key) ? edit!.remove(model, ctx) : edit!.add(model, ctx)));
		},
		[edit, keys, overlap],
	);
	return useMemo(
		() => ({ keys, toggle: edit === undefined ? undefined : toggle, error }),
		[keys, edit, toggle, error],
	);
}
