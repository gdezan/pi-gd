// The pages of the screen's own, beside the entries, as the place and the reader allow.
import type { ThingId } from "@earendil-works/pi-roam/v1";
import { type SettingsManage, useMe, useMessages, useRegistry, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { WorkspacePages, workspaceFaceOf } from "@earendil-works/pi-roam/v1/web/kit";
import type { ReactNode } from "react";
import { messages } from "../messages.ts";
import type { Category } from "./categories.ts";
import { Common } from "./common.tsx";
import type { Entries, Place } from "./entries.ts";
import { Groups, InviteLinksList, People } from "./people.tsx";
import { Disabled, Manage, SharePage, useManage } from "./place.tsx";

export type Page = {
	readonly page: string;
	readonly title: string;
	/** `top`: above everything; `set`: with what the place itself has. */
	readonly category: Category | "top" | "set";
	readonly state?: string;
	/** What a search finds it by, beside its title. */
	readonly words?: string;
	/** Absent on a page that is an act alone. */
	readonly body?: ReactNode;
};

export const NEW_HERE = "new";

const INFO = ["info"] as const;

export function usePages(
	place: Place,
	entries: Entries,
	manage: readonly SettingsManage[],
	onEntry: (thing: ThingId) => void,
): readonly Page[] {
	const { t } = useMessages(messages);
	const me = useMe();
	const workspacePages = useRegistry(WorkspacePages);
	const held = useWorkspace(place.workspace, INFO);
	const ready = held.kind === "ready" ? held.held : undefined;
	const info = ready?.data.info.present === true ? ready.data.info : undefined;
	const face = info && workspacePages && workspaceFaceOf(workspacePages.get(info.kind)?.value);
	const offered = new Set<string>(face?.manage.filter((item) => manage.includes(item)));
	const managing = useManage(place.workspace, offered);
	if (!info || !face || place.global === undefined) return [];
	const { workspace, global } = place;
	const pages: Page[] = [];
	const mine = global ? "people" : "set";
	const share = face.share;
	const make = ready?.can.make !== undefined;
	const managed =
		managing.renames ||
		managing.opens ||
		managing.moves ||
		managing.archives ||
		managing.deletes ||
		managing.inherits;
	if (global)
		pages.push({
			page: "common",
			title: t("screenCommon"),
			category: "top",
			body: <Common entries={entries} onEntry={onEntry} workspace={workspace} />,
		});
	if (managed)
		pages.push({
			page: "place",
			title: t("screenPlace"),
			category: mine,
			words: "name rename opens with inherit move archive delete",
			body: <Manage offered={offered} workspace={workspace} />,
		});
	if (share)
		pages.push({
			page: "share",
			title: t("screenShare"),
			category: mine,
			words: "people access invite link private role permissions",
			body: <SharePage top={global} workspace={workspace} />,
		});
	if (entries.hidden.length > 0)
		pages.push({
			page: "disabled",
			title: t("screenDisabled"),
			category: mine,
			state: String(entries.hidden.length),
			words: "hidden off enable inherited",
			body: <Disabled rows={entries.hidden} workspace={workspace} />,
		});
	if (make) pages.push({ page: NEW_HERE, title: t("screenNewHere"), category: mine, words: "add make create" });
	if (global && me?.kind === "person" && me.owner)
		pages.push(
			{
				page: "people",
				title: t("screenPeopleAll"),
				category: "people",
				words: "users roles sign-ins",
				body: <People />,
			},
			{
				page: "groups",
				title: t("screenGroupsAll"),
				category: "people",
				words: "teams members",
				body: <Groups pi={workspace} />,
			},
			{
				page: "links",
				title: t("screenLinksAll"),
				category: "people",
				words: "invitations",
				body: <InviteLinksList />,
			},
		);
	return pages;
}
