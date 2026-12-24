// The ways into a project's Folders dialog: "Folders…" in the project's menu in the sidebar (on a phone, in its row's
// sheet) and "Folders of {project}…" in the command menu.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type Command, FolderOpenIcon, useCommand, useLocate } from "@earendil-works/pi-roam/v1/web";
import type { RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect } from "react";
import { cell } from "../cell.ts";
import { lookNow, useShows } from "../look.tsx";
import { messages } from "../messages.ts";
import { shows } from "../pieces.ts";
import { gdUiPlugin } from "../plugin.ts";
import { START } from "../session-acts.ts";
import { openFolders } from "./open.ts";

export const foldersAction: RailAction = {
	id: gdUiPlugin.id("folders"),
	title: messages.message("foldersItem"),
	icon: FolderOpenIcon,
	// Between Rename and Move.
	order: 35,
	appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === Project.name && shows(lookNow(), "machine"),
	run: async (row) => {
		if (row.kind === "workspace") openFolders(row.workspace);
	},
};

/** The name of the project on screen: the command says it. */
export const shownProject = cell<string | undefined>(undefined);

const OpenFolders = gdUiPlugin.id("open-folders");

export const foldersCommand = (project: string): Command => ({
	id: OpenFolders,
	title: messages.message("foldersCommand", project),
	icon: FolderOpenIcon,
});

/** Offers the command while a project, or a session or start screen of one, is on screen. */
export function FoldersCommandHold() {
	const on = useShows("machine");
	const route = useRoute();
	const at =
		route.kind === "target"
			? route.target.workspace
			: route.kind === "home" && route.piece[0] === START
				? (route.piece[1] as WorkspaceId | undefined)
				: undefined;
	const located = useLocate(at === undefined ? undefined : { kind: "workspace", workspace: at });
	const project =
		located.kind === "ready" && located.placement === "workspace"
			? located.path.findLast((step) => step.kind === Project.name)
			: undefined;
	return project === undefined || !on ? null : <Handled name={project.name} place={project.workspace} />;
}

function Handled({ place, name }: { readonly place: WorkspaceId; readonly name: string }) {
	useLayoutEffect(() => {
		shownProject.set(name);
		return () => shownProject.set(undefined);
	}, [name]);
	useCommand(foldersCommand(name), () => openFolders(place));
	return null;
}
