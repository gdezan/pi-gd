import { useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import type { TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { useAccountInRail } from "./account.tsx";

/** The built-in bar, without the account while the sidebar shows it. */
export function TitleBar(model: TitleBarViewProps) {
	const { BuiltIn } = model;
	return <BuiltIn {...model} account={useAccountInRail() ? null : model.account} />;
}

/** On a desktop a session is named on its own sheet, so the bar doesn't name it again. */
export function ScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	const narrow = useNarrowViewport();
	return shows.kind === "session" && !narrow ? null : <BuiltIn shows={shows} />;
}
