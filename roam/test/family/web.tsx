// Two hooks that put the sessions a test names under others in the sidebar.
import { defineFacet, plugin, type SessionId } from "@earendil-works/pi-roam/v1";
import { ForumIcon } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useSyncExternalStore } from "react";
import type {
	SessionTreeHooks as GdUiTreeHooks,
	SessionTreeHook,
	TreeChild,
	TreeParent,
} from "../../plugins/gd-ui/contract.web.ts";

/** What a test sets as `window.family`, before a `family` event. */
export type Family = {
	readonly parents: Readonly<Record<string, Omit<TreeParent, "icon">>>;
	readonly children: Readonly<Record<string, TreeChild>>;
};

const SessionTreeHooks: typeof GdUiTreeHooks = plugin("gdezan.gd-ui").registry("session-tree-hooks", { version: 1 });

const familyNow = () => (window as { family?: Family }).family;
const watch = (changed: () => void) => {
	addEventListener("family", changed);
	return () => removeEventListener("family", changed);
};

const hook = (part: keyof Family): SessionTreeHook => ({
	id: `gdezan.family.${part}`,
	usePlaceTree: () => {
		const family = useSyncExternalStore(watch, familyNow);
		return useMemo(() => {
			if (family === undefined) return undefined;
			const parents = Object.entries(part === "parents" ? family.parents : {});
			const children = Object.entries(part === "children" ? family.children : {});
			return {
				parents: new Map(parents.map(([id, parent]) => [id as SessionId, { ...parent, icon: <ForumIcon /> }])),
				children: new Map(children.map(([id, child]) => [id as SessionId, child])),
			};
		}, [family, part]);
	},
});

export default defineFacet((_host, self) => self.contribute(SessionTreeHooks, [hook("parents"), hook("children")]));
