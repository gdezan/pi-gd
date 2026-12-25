// gd-ui's own switches and sizes where Settings shows them: the thing as listed at the place, and what differs.
import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { changedOf } from "../changed.ts";
import { GdUiKind } from "../contract.ts";
import { SETTINGS_READ } from "../settings.tsx";
import type { Entry } from "./entries.ts";

export function useLookValues(workspace: WorkspaceId, entries: readonly Pick<Entry, "row">[] | undefined) {
	const entry = entries?.find(({ row }) => row.kind === GdUiKind.name && row.letIn);
	const hold = useThing(GdUiKind, workspace, entry && idOf(GdUiKind, entry.row), SETTINGS_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	return {
		entry,
		held,
		changed: held && changedOf(held.data.look, held.data.sizes),
	};
}
