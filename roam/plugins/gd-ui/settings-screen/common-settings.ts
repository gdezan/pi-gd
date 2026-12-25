// The settings other plugins put on Common. Each serves them in a registry of its own, read here by its name, with its
// own copy of the type (`text-generator/common.tsx`): neither side imports the other, so each builds and runs without it.
import type { KindName, ManagedRow, MessageData, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, useRegistry } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";

export type CommonSetting = {
	/** `<plugin>.<setting>`. */
	readonly part: string;
	/** Where its row comes among the other plugins' rows. */
	readonly order: number;
	/** The thing that holds it. */
	readonly kind: KindName;
	/** What a search finds it by. */
	readonly title: MessageData;
	/** Its row, or nothing on a setting Common doesn't offer; either way it says whether it differs from the default. */
	readonly Row: ComponentType<{
		readonly workspace: WorkspaceId;
		readonly row: ManagedRow;
		readonly report: (part: string, differs: boolean) => void;
	}>;
	/** Its row under "Changed from the default". */
	readonly Reset: ComponentType<{
		readonly workspace: WorkspaceId;
		readonly row: ManagedRow;
		readonly className: string;
	}>;
};

const registryOf = (name: "gdezan.commits" | "gdezan.text-generator") =>
	plugin(name).registry<readonly CommonSetting[], readonly CommonSetting[]>("common-settings", { version: 1 });
const COMMITS = registryOf("gdezan.commits");
const TEXT_GENERATOR = registryOf("gdezan.text-generator");

export function useCommonSettings(): readonly CommonSetting[] {
	const commits = useRegistry(COMMITS) ?? [];
	const writer = useRegistry(TEXT_GENERATOR) ?? [];
	return [...commits, ...writer].sort((a, b) => a.order - b.order);
}
