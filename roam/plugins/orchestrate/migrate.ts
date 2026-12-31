// Migrations from v1 (4 role models + on/off) and v2 (solo/team/relay + 3 slots) to v3 (binary on/off + optional
// reader/reviewer overrides). Reader defaults to same-as-session (`null`); an existing reviewer model is preserved.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { type Chosen, DEFAULT_OVERRIDES, type Overrides, type OverridesChange } from "./contract.ts";

type V1Roles = Partial<Record<"specialist" | "designer" | "worker" | "reviewer", ModelChoice>>;
type V2Models = Partial<Record<"lead" | "worker" | "reviewer", ModelChoice>>;

type LegacyDefaults =
	| { readonly models?: V2Models; readonly overrides?: Partial<Overrides> }
	| V1Roles
	| null
	| undefined;

type LegacyChosen =
	| {
			readonly on?: boolean;
			readonly mode?: "solo" | "team" | "relay";
			readonly roles?: V1Roles;
			readonly models?: V2Models;
			readonly overrides?: OverridesChange;
	  }
	| null
	| undefined;

/** Extracts global defaults from v1/v2 stored data: reader starts at `null` (same as session), reviewer is kept. */
export function migrateDefaults(old: LegacyDefaults): Overrides {
	if (old == null || typeof old !== "object") return { ...DEFAULT_OVERRIDES };
	if ("overrides" in old && old.overrides !== undefined) {
		return {
			reader: old.overrides.reader ?? null,
			reviewer: old.overrides.reviewer ?? null,
		};
	}
	const reviewer = "models" in old && old.models !== undefined ? old.models.reviewer : (old as V1Roles).reviewer;
	return { reader: null, reviewer: reviewer ?? null };
}

/** Extracts a session or next-session choice from v1/v2 stored data. */
export function migrateChosen(old: LegacyChosen): Chosen {
	if (old == null || typeof old !== "object") return { on: false, overrides: {} };
	const on = typeof old.on === "boolean" ? old.on : old.mode !== undefined && old.mode !== "solo";
	if (old.overrides !== undefined) return { on, overrides: { ...old.overrides } };
	const reviewer = old.models?.reviewer ?? old.roles?.reviewer;
	return { on, overrides: reviewer === undefined ? {} : { reviewer } };
}
