// What the screen keeps while the page lives: a view that is built again at every entry finds it as it was.
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { gdUiPlugin } from "../plugin.ts";

const web = plugin(gdUiPlugin.name);

export const OpenCategories = web.pageSlot<readonly string[]>("settings-categories", { initial: [] });
export const ShownPage = web.pageSlot<string>("settings-page", { initial: "" });
export const Query = web.pageSlot<string>("settings-query", { initial: "" });
export const NavScroll = web.pageSlot<number>("settings-scroll", { initial: 0 });
