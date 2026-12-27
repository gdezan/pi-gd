// The gear at the head of a finger's list: what a computer's sidebar has at its foot, each control beside its name.
import { IconButton } from "@earendil-works/elanor-react";
import { Popover, SettingsIcon, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import type { ReactNode } from "react";
import { RailAccount } from "./account.tsx";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";
import { Collapse, HomeMark } from "./rail-controls.tsx";
import { footHeld, InboxButton, SettingsButton, ThingsSwitch, TURN, Usage } from "./rail-foot.tsx";

/** A control as wide as its row, which its name shares. */
const Line = ({ name, children }: { readonly name: string; readonly children: ReactNode }) => (
	<li>
		{children}
		<span aria-hidden="true">{name}</span>
	</li>
);

export function RailMore({ phone, start }: { readonly phone: boolean; readonly start: ReactNode }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const model = footHeld.use();
	const nameInMenu = useSharedPhoneBar();
	const account = useShows("account") && !nameInMenu;
	const home = useShows("home");
	const things = useShows("things");
	if (model === undefined) return null;
	const { inbox, settings } = model;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<IconButton
						aria-label={inbox?.waiting ? t("moreWaiting", inbox.label) : t("more")}
						data-gd-rail-more=""
						density="compact"
						hierarchy="tertiary"
					/>
				}
			>
				<span className={styles.inbox}>
					<SettingsIcon />
					{inbox?.waiting ? <span aria-hidden="true" className={styles.waiting} /> : null}
				</span>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="bottom" sideOffset={4}>
					<Popover.Popup aria-label={t("more")} data-gd-rail-menu="">
						{/* biome-ignore lint/a11y/useKeyWithClickEvents: a key pressed on a control inside it is a click too. */}
						<ul
							className={styles.menu}
							onClick={(event) => {
								const press = (event.target as Element).closest("a, button");
								// The usage opens a card of its own over this one.
								if (event.currentTarget.contains(press) && !press!.matches("[data-provider-usage]"))
									popup.onOpenChange(false);
							}}
						>
							<Line name={t("newSession")}>{start}</Line>
							{inbox === undefined ? null : (
								<Line name={inbox.tip}>
									<InboxButton model={model} side="top" />
								</Line>
							)}
							<Line name={t("usage")}>
								<Usage side="top" />
							</Line>
							{things ? (
								<Line name={t(TURN[model.things.shown].label)}>
									<ThingsSwitch model={model} side="top" />
								</Line>
							) : null}
							{settings === undefined ? null : (
								<Line name={t("settings")}>
									<SettingsButton model={model} side="top" />
								</Line>
							)}
							{account ? (
								<li>
									<RailAccount compact={false} />
								</li>
							) : null}
							{home ? (
								<Line name={t("home")}>
									<HomeMark side="top" />
								</Line>
							) : null}
							{phone ? null : (
								<Line name={t("collapse")}>
									<Collapse collapsed={false} />
								</Line>
							)}
						</ul>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
