import type { ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import type { ChiefKind } from "./contract.ts";
import { useModels } from "./page-state.ts";
import { RulesSheet } from "./rules-sheet.tsx";

/** The rules every project shares, in the same form as on a project's page. */
export const ChiefSettings = ({ workspace }: ThingSettingsProps<typeof ChiefKind>) => (
	<RulesSheet models={useModels(workspace)} />
);
