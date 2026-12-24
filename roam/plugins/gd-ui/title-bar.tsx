import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useNarrowViewport, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { TitleBarTitle, type TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useAccountInRail } from "./account.tsx";
import { Status } from "./command-menu.tsx";
import styles from "./phone.module.css";
import { SessionMenu } from "./session-title.tsx";

/** The built-in bar, without the account while the sidebar shows it. */
export function TitleBar(model: TitleBarViewProps) {
	const { BuiltIn } = model;
	return <BuiltIn {...model} account={useAccountInRail() ? null : model.account} />;
}

/** A desktop names a session on its own sheet, so the bar doesn't again; a phone names it here, with its menu. */
export function ScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	const narrow = useNarrowViewport();
	if (shows.kind !== "session") return <BuiltIn shows={shows} />;
	return narrow ? <PhoneTitle session={shows.session} /> : null;
}

const ACTIVITY = ["activity"] as const;

function PhoneTitle({ session }: { readonly session: SessionId }) {
	const hold = useWorkspace(session, ACTIVITY);
	const facts = hold.kind === "ready" ? { ...hold.held.data.activity, marks: {} } : undefined;
	return (
		<TitleBarTitle
			icon={facts === undefined || markOf(facts) === "idle" ? undefined : <Status row={facts} />}
			title={
				<span className={styles.name} data-gd-phone-title="">
					<SessionMenu fallback="" session={session} />
				</span>
			}
		/>
	);
}
