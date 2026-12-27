import { InboxIcon, plugin, SettingsIcon, useComponent, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import type { RailFootModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useLayoutEffect } from "react";
import { RailAccount } from "./account.tsx";
import { drawer } from "./drawer.ts";
import { useTouch } from "./layout.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";
import { Collapse, HomeMark, RailButton } from "./rail-controls.tsx";
import { UndoBar } from "./undo.tsx";

const UsageButton = plugin("gdezan.provider-usage").component<{ readonly side: "top" | "inline-end" }>("usage-button");

/** The person at the start, then what other plugins add, Inbox, the things switch and Settings; a column in the collapsed sidebar. */
export function RailFoot({ model }: { readonly model: RailFootModel }) {
	const { t } = useMessages(messages);
	const { frame, settings, inbox, things } = model;
	const inDrawer = frame.kind === "drawer";
	const close = inDrawer ? frame.close : undefined;
	const nameInMenu = useSharedPhoneBar();
	const compact = frame.kind === "sidebar" && frame.collapsed;
	const roomy = useTouch() && !compact;
	const side = compact ? "inline-end" : "top";
	const turn = TURN[things.shown];
	const account = useShows("account");
	const home = useShows("home");
	// A finger has no Ctrl+K, so Inbox stays with its switch off.
	const inboxShown = useShows("inbox") || roomy;
	const thingsShown = useShows("things");
	const UsageButtonView = useComponent(UsageButton);
	const { shown, show } = things;
	useEffect(() => {
		if (!thingsShown && shown !== "none") show("none");
	}, [thingsShown, shown, show]);
	useLayoutEffect(() => {
		drawer.set(close);
		return () => drawer.set(undefined);
	}, [close]);
	return (
		<div
			className={styles.foot}
			data-coding-rail-foot=""
			data-compact={compact ? "" : undefined}
			data-roomy={roomy ? "" : undefined}
		>
			{compact ? null : <UndoBar />}
			{roomy && home ? <HomeMark side="top" /> : null}
			{account && !compact && !nameInMenu ? <RailAccount compact={false} /> : null}
			<span className={styles.gap} />
			{UsageButtonView === undefined ? null : <UsageButtonView side={side} />}
			{inbox === undefined || !inboxShown ? null : (
				<RailButton
					aria-current={inbox.pressed ? "page" : undefined}
					aria-pressed={inbox.pressed}
					data-coding-inbox-entry=""
					label={inbox.label}
					onClick={inbox.toggle}
					side={side}
					tip={inbox.tip}
				>
					<span className={styles.inbox}>
						<InboxIcon />
						{inbox.waiting ? (
							<span aria-hidden="true" className={styles.waiting} data-coding-inbox-badge="" />
						) : null}
					</span>
				</RailButton>
			)}
			{compact || !thingsShown ? null : (
				<RailButton
					data-coding-things-switch={things.shown}
					label={t(turn.label)}
					onClick={() => things.show(turn.next)}
					side={side}
				>
					<svg aria-hidden="true" fill="currentColor" height={20} viewBox="0 -960 960 960" width={20}>
						<path d={turn.icon} />
					</svg>
				</RailButton>
			)}
			{settings === undefined ? null : (
				<RailButton
					aria-pressed={settings.pressed}
					data-coding-pi-settings={settings.pressed ? "on" : "off"}
					label={t("settings")}
					onClick={settings.toggle}
					side={side}
				>
					<SettingsIcon />
				</RailButton>
			)}
			{compact ? (
				<>
					<Collapse collapsed />
					<HomeMark side={side} />
					{account ? <RailAccount compact /> : null}
				</>
			) : null}
		</div>
	);
}

/** What a press on the things switch shows next, and one, two or three layers for what shows now (Pi Roam's icons). */
const TURN = {
	none: {
		next: "content",
		label: "showContent",
		icon: "M480 -216L144 -480L480 -744L816 -480ZM480 -308L698.9 -480L480 -652L261.1 -480Z",
	},
	content: {
		next: "all",
		label: "showAllThings",
		icon: "M480 -312L144 -576L480 -840L816 -576ZM480 -404L698.9 -576L480 -748L261.1 -576ZM480 -120L144 -384L202 -430L480 -211.6L758 -430L816 -384Z",
	},
	all: {
		next: "none",
		label: "hideThings",
		icon: "M480 -394L180 -630L480 -866L780 -630ZM480 -486L663.1 -630L480 -774L296.9 -630ZM480 -244L180 -480L238 -526L480 -335.6L722 -526L780 -480ZM480 -94L180 -330L238 -376L480 -185.6L722 -376L780 -330Z",
	},
} as const;
