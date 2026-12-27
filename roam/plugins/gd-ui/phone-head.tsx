// A session's one bar on a phone: ☰ and the count of what needs you are others' items, and this one takes the room they
// leave, with the session's name, its card and its open views. It stands in the title bar,
// also in the one Radius shares, so the session's own strip of tabs draws nothing.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { useHostedView } from "@earendil-works/pi-roam/v1/web/kit";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useRef } from "react";
import { SessionCard } from "./card.tsx";
import { useChangesView, useRepository } from "./changes.tsx";
import { Status } from "./command-menu.tsx";
import styles from "./phone.module.css";
import { gdUiPlugin } from "./plugin.ts";
import { LeadBack, LeadButton, useIsThread, useLead } from "./project-lead.tsx";
import { useSessionAround, useSessionName, useSessionPlace } from "./session-name.tsx";
import { SessionMenu } from "./session-title.tsx";
import { CHAT } from "./view-tabs.tsx";

export function PhoneHead({ tabs }: { readonly tabs: SessionTabs }) {
	const probe = useRef<HTMLSpanElement>(null);
	const session = useSessionAround(probe);
	// Inside another app's view a title bar item draws nothing.
	const hosted = useHostedView();
	const bar = session === undefined ? null : <SessionBar session={session} tabs={tabs} />;
	return (
		<>
			<span data-gd-phone-strip="" hidden ref={probe} />
			{hosted || bar === null ? bar : <TitleBarItem id={gdUiPlugin.id("session")}>{bar}</TitleBarItem>}
		</>
	);
}

function SessionBar({ session, tabs }: { readonly session: SessionId; readonly tabs: SessionTabs }) {
	const repository = useRepository(session, useChangesView().offered);
	const { place } = useSessionName(session);
	const project = useSessionPlace(session);
	const lead = useLead(project);
	const isThread = useIsThread(project, session);
	const [chat] = tabs.views;
	const shown = tabs.views.find((view) => view.shown && view.pane !== CHAT);
	return (
		<div className={styles.head} data-gd-phone-head="">
			{lead && isThread ? <LeadBack lead={lead} /> : null}
			<h1 className={styles.name} data-gd-phone-title="">
				<Mark session={session} />
				<SessionMenu
					branch={repository?.branch}
					fallback={chat?.title ?? ""}
					session={session}
					view={shown?.title}
					withPlace
				/>
			</h1>
			{lead && !isThread ? <LeadButton lead={lead} /> : null}
			<SessionCard
				phone={{ line: [place, repository?.branch].filter(Boolean).join(" · "), tabs }}
				repository={repository}
				session={session}
			/>
		</div>
	);
}

const ACTIVITY = ["activity"] as const;

function Mark({ session }: { readonly session: SessionId }) {
	const hold = useWorkspace(session, ACTIVITY);
	const facts = hold.kind === "ready" ? { ...hold.held.data.activity, marks: {} } : undefined;
	if (facts === undefined || markOf(facts) === "idle") return null;
	return (
		<span className={styles.mark}>
			<Status row={facts} session={session} />
		</span>
	);
}
