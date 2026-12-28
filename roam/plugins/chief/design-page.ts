// The empty page a kept prototype is shown in, as the server serves it and the page frames it.
import { chiefPlugin } from "./plugin.ts";

export const PAGE_FRAME = chiefPlugin.route("design-page");
/** What it says to its parent once it can take a page: `{ html }`. */
export const PAGE_READY = "chief-design-page-ready";
