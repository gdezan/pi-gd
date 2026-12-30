import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useSelection } from "@earendil-works/pi-roam/v1/web";
import { RecentSessions } from "./contract.ts";

// The sidebar and menus outlive a history entry. Share their lists across navigation.
export const LIST_SCREEN = "pi.page";

export const useRecentSessions = (workspace: WorkspaceId) =>
	useSelection(RecentSessions, { workspace, screen: LIST_SCREEN });
