import { contribute, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	Components,
	componentOf,
	MonitoringIcon,
	pageHold,
	plugin,
	thingPage,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import type { RailFootShown as GdUiRailFootShown } from "../gd-ui/contract.web.ts";
import { ProviderUsageKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { providerUsagePlugin } from "./plugin.ts";
import { RecoveryDock } from "./recovery-dock.tsx";
import { ProviderUsageSettings, SETTINGS_READ } from "./settings.tsx";
import { UsageButtonView } from "./usage-button.tsx";

/** The usage button, which gd-ui's sidebar foot draws by this name. */
const UsageButton = plugin("gdezan.provider-usage").component<{ readonly side: "top" | "inline-end" }>("usage-button");
// Named here, not imported: a build without gd-ui installed can't read its files, and this plugin works without it.
const RailFootShown: typeof GdUiRailFootShown = plugin("gdezan.gd-ui").pageSlot<boolean>("rail-foot-shown", {
	initial: false,
});

export default defineFacet((host, self) => {
	self.contribute(Components, [componentOf(UsageButton, UsageButtonView)]);
	pageHold(self, TitleBarButton);
	composerPart(self, { slot: "below", part: providerUsagePlugin.id("recovery"), component: RecoveryDock });
	thingPage(self, ProviderUsageKind, {
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		settings: { component: ProviderUsageSettings, read: SETTINGS_READ },
	});
	contribute(host, providerUsagePlugin.id("texts"), (part) => part.contribute(Translations, messages.translations));
});

/** The usage button in the title bar, where no sidebar foot of gd-ui holds it. */
function TitleBarButton() {
	const [inSidebar] = usePageSlot(RailFootShown);
	return inSidebar ? null : (
		<TitleBarItem id={providerUsagePlugin.id("button")}>
			<UsageButtonView side="top" />
		</TitleBarItem>
	);
}
