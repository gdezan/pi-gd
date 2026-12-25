import type { TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { useAccountInRail } from "./account.tsx";

/** The built-in bar, without the account while the sidebar shows it. */
export function TitleBar(model: TitleBarViewProps) {
	const { BuiltIn } = model;
	return <BuiltIn {...model} account={useAccountInRail() ? null : model.account} />;
}

/** A session is named on its own sheet, and on a phone by its own part of the bar (phone-head.tsx), never twice. */
export function ScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	return shows.kind === "session" ? null : <BuiltIn shows={shows} />;
}
