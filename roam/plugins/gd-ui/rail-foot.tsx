import { InboxIcon, plugin, SettingsIcon, useComponent, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import type { RailFootModel } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useLayoutEffect } from "react";
import { AccountHold, RailAccount } from "./account.tsx";
import { cell } from "./cell.ts";
import { drawer } from "./drawer.ts";
import { useTouch } from "./layout.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./rail.module.css";
import { Collapse, HomeMark, RailButton } from "./rail-controls.tsx";
import { UndoBar } from "./undo.tsx";

const UsageButton = plugin("gdezan.provider-usage").component<{ readonly side: "top" | "inline-end" }>("usage-button");

/** What the foot holds, for the head of a finger's list, which has it behind its gear (rail-more.tsx). */
export const footHeld = cell<RailFootModel | undefined>(undefined);

/** The person at the start, then what other plugins add, Inbox, the things switch and Settings; a column in the collapsed sidebar. */
export function RailFoot({ model }: { readonly model: RailFootModel }) {
	const { frame, things } = model;
	const close = frame.kind === "drawer" ? frame.close : undefined;
	const nameInMenu = useSharedPhoneBar();
	const compact = frame.kind === "sidebar" && frame.collapsed;
	const behindGear = useTouch() && !compact;
	const side = compact ? "inline-end" : "top";
	const account = useShows("account") && (compact || !nameInMenu);
	const inboxShown = useShows("inbox");
	const thingsShown = useShows("things");
	const { shown, show } = things;
	useEffect(() => {
		if (!thingsShown && shown !== "none") show("none");
	}, [thingsShown, shown, show]);
	useLayoutEffect(() => {
		drawer.set(close);
		return () => drawer.set(undefined);
	}, [close]);
	useLayoutEffect(() => {
		footHeld.set(model);
		return () => footHeld.set(undefined);
	}, [model]);
	return (
		<div
			className={styles.foot}
			data-coding-rail-foot=""
			data-compact={compact ? "" : undefined}
			data-gd-undo-only={behindGear ? "" : undefined}
		>
			{compact ? null : <UndoBar />}
			{account ? <AccountHold /> : null}
			{behindGear ? null : (
				<>
					{account && !compact ? <RailAccount compact={false} /> : null}
					<span className={styles.gap} />
					<Usage side={side} />
					{inboxShown ? <InboxButton model={model} side={side} /> : null}
					{compact || !thingsShown ? null : <ThingsSwitch model={model} side={side} />}
					<SettingsButton model={model} side={side} />
					{compact ? (
						<>
							<Collapse collapsed />
							<HomeMark side={side} />
							{account ? <RailAccount compact /> : null}
						</>
					) : null}
				</>
			)}
		</div>
	);
}

type Side = "top" | "inline-end";
type PartProps = { readonly model: RailFootModel; readonly side: Side };

export function Usage({ side }: { readonly side: Side }) {
	const View = useComponent(UsageButton);
	return View === undefined ? null : <View side={side} />;
}

export function InboxButton({ model: { inbox }, side }: PartProps) {
	if (inbox === undefined) return null;
	return (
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
				{inbox.waiting ? <span aria-hidden="true" className={styles.waiting} data-coding-inbox-badge="" /> : null}
			</span>
		</RailButton>
	);
}

export function ThingsSwitch({ model: { things }, side }: PartProps) {
	const { t } = useMessages(messages);
	const turn = TURN[things.shown];
	return (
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
	);
}

export function SettingsButton({ model: { settings }, side }: PartProps) {
	const { t } = useMessages(messages);
	return settings === undefined ? null : (
		<RailButton
			aria-pressed={settings.pressed}
			data-coding-pi-settings={settings.pressed ? "on" : "off"}
			label={t("settings")}
			onClick={settings.toggle}
			side={side}
		>
			<SettingsIcon />
		</RailButton>
	);
}

/** What a press on the things switch shows next, and one, two or three layers for what shows now (Pi Roam's icons). */
export const TURN = {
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
