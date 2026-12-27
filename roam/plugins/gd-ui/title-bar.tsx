import type { TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { useAccountInRail } from "./account.tsx";
import { useLead } from "./project-lead.tsx";
import { LeadTitle } from "./project-switcher.tsx";

/** The built-in bar, without the account while the sidebar shows it. */
export function TitleBar(model: TitleBarViewProps) {
	const { BuiltIn } = model;
	return <BuiltIn {...model} account={useAccountInRail() ? null : model.account} />;
}

/**
 * A session is named on its own sheet, and on a phone by its own part of the bar (phone-head.tsx), never twice. The page
 * of a project's lead has the project's name.
 */
export function ScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	const place = shows.kind === "focus" && shows.target.kind === "thing" ? shows.target.workspace : undefined;
	const lead = useLead(place);
	if (shows.kind === "session") return null;
	return place !== undefined && lead?.selected ? <LeadTitle lead={lead} place={place} /> : <BuiltIn shows={shows} />;
}
