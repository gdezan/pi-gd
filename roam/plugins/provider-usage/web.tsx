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
import { useEffect } from "react";
import type { RailFootShown as GdUiRailFootShown } from "../gd-ui/contract.web.ts";
import { type ArmedResume, ProviderUsageKind } from "./contract.ts";
import { EMPTY_RECOVERY_SNAPSHOT, type PausedSession, UsageRecoverySlot } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { providerUsagePlugin } from "./plugin.ts";
import { RecoveryDock, TranscriptCalmer } from "./recovery-dock.tsx";
import { ProviderUsageSettings, SETTINGS_READ } from "./settings.tsx";
import { UsageButtonView } from "./usage-button.tsx";
import { useUsageRecovery } from "./use-usage.ts";

/** The usage button, which gd-ui's sidebar foot draws by this name. */
const UsageButton = plugin("gdezan.provider-usage").component<{ readonly side: "top" | "inline-end" }>("usage-button");
// Named here, not imported: a build without gd-ui installed can't read its files, and this plugin works without it.
const RailFootShown: typeof GdUiRailFootShown = plugin("gdezan.gd-ui").pageSlot<boolean>("rail-foot-shown", {
	initial: false,
});

export default defineFacet((host, self) => {
	self.contribute(Components, [componentOf(UsageButton, UsageButtonView)]);
	pageHold(self, TitleBarButton);
	pageHold(self, RecoveryStateBridge);
	pageHold(self, TranscriptCalmer);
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

/** Publishes what is set to resume and the shared cooldowns for other plugins (sidebar, Chief, subagent pills). */
function RecoveryStateBridge() {
	const { autoResumeDefault, armed, cooldowns } = useUsageRecovery();
	const [, publish] = usePageSlot(UsageRecoverySlot);
	useEffect(() => {
		publish({
			autoResumeDefault: autoResumeDefault ?? EMPTY_RECOVERY_SNAPSHOT.autoResumeDefault,
			armed,
			cooldowns,
			bySession: bySessionOf(armed),
		});
	}, [autoResumeDefault, armed, cooldowns, publish]);
	useEffect(() => () => publish(EMPTY_RECOVERY_SNAPSHOT), [publish]);
	return null;
}

/** One summary per session: its main (or earliest non-subagent, else earliest) armed wait. */
function bySessionOf(armed: Readonly<Record<string, ArmedResume>>): Readonly<Record<string, PausedSession>> {
	const grouped = new Map<ArmedResume["session"], ArmedResume[]>();
	for (const entry of Object.values(armed)) {
		const list = grouped.get(entry.session);
		if (list === undefined) grouped.set(entry.session, [entry]);
		else list.push(entry);
	}
	const summary: Record<string, PausedSession> = {};
	for (const [session, entries] of grouped) {
		const sorted = [...entries].sort((a, b) => a.resetAt - b.resetAt);
		const chosen = sorted.find((entry) => entry.isSubagent !== true) ?? sorted[0]!;
		summary[session] = {
			session: chosen.session,
			conversation: chosen.conversation,
			provider: chosen.provider,
			failedAt: chosen.failedAt,
			resetAt: chosen.resetAt,
			longWait: Boolean(chosen.longWait),
			blocked: Boolean(chosen.blocked),
		};
	}
	return summary;
}
