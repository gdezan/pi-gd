// The ways into a project's Worktrees dialog: "Worktrees…" in the project's menu in the sidebar (on a phone, in its
// row's sheet) and "Worktrees of {project}" in the command menu.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type Command, useCommand, useLocate } from "@earendil-works/pi-roam/v1/web";
import type { RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect } from "react";
import { messages } from "../messages.ts";
import { gitPlugin } from "../plugin.ts";
import { ForkRightIcon } from "./parts.tsx";
import { store } from "./store.ts";

/** The project whose Worktrees dialog is open. */
export const dialogPlace = store<WorkspaceId | "">("");
/** The name of the project on screen: the command says it. */
export const shownProject = store("");

export const worktreesAction: RailAction = {
	id: gitPlugin.id("worktrees"),
	title: messages.message("worktreesItem"),
	icon: ForkRightIcon,
	// Beside gd-ui's Folders, between Rename and Move.
	order: 36,
	appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === Project.name,
	run: async (row) => {
		if (row.kind === "workspace") dialogPlace.set(row.workspace);
	},
};

export const worktreesCommand = (project: string): Command => ({
	id: gitPlugin.id("open-worktrees"),
	title: messages.message("worktreesCommand", project),
	icon: ForkRightIcon,
});

/** Offers the command while a project, or a session or start screen of one, is on screen. */
export function WorktreesCommandHold() {
	const route = useRoute();
	const at =
		route.kind === "target"
			? route.target.workspace
			: route.kind === "home" && route.piece[0] === "~new"
				? (route.piece[1] as WorkspaceId | undefined)
				: undefined;
	const located = useLocate(at === undefined ? undefined : { kind: "workspace", workspace: at });
	const project =
		located.kind === "ready" && located.placement === "workspace"
			? located.path.findLast((step) => step.kind === Project.name)
			: undefined;
	return project === undefined ? null : <Handled name={project.name} place={project.workspace} />;
}

function Handled({ place, name }: { readonly place: WorkspaceId; readonly name: string }) {
	useLayoutEffect(() => {
		shownProject.set(name);
		return () => shownProject.set("");
	}, [name]);
	useCommand(worktreesCommand(name), () => dialogPlace.set(place));
	return null;
}
