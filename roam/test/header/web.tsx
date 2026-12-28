import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ViewShortcuts as GdUiShortcuts } from "../../plugins/gd-ui/contract.web.ts";

const header = plugin("gdezan.header");
const ViewShortcuts: typeof GdUiShortcuts = plugin("gdezan.gd-ui").registry("view-shortcuts", { version: 1 });

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		{
			slot: "header",
			part: header.id("button"),
			component: () => (
				<button data-header-action="" type="button">
					Share the readings
				</button>
			),
		},
	]);
	self.contribute(ViewShortcuts, [{ button: header.id("files"), part: "pi.files.pane", hint: () => <>12 files</> }]);
});
