// A session's one bar on a phone: ☰ and the count of what needs you are others' items, and this one takes the room they
// leave, with the session's name and, behind ⋯, its open views, its card and a note to its project's lead. It stands in
// the title bar, also in the one Radius shares, so the session's own strip only shows an unread preview.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ChevronRightIcon, useLinks, usePreHold, useWorkspace } from "@earendil-works/pi-roam/v1/web";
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
import { LeadBack, pressLead, useIsThread, useLead } from "./project-lead.tsx";
import { useSessionAround, useSessionName, useSessionPlace } from "./session-name.tsx";
import { SessionMenu } from "./session-title.tsx";
import { useUnreadAnswer } from "./session-words.tsx";
import { CHAT } from "./view-tabs.tsx";

export function PhoneHead({ tabs }: { readonly tabs: SessionTabs }) {
	const probe = useRef<HTMLSpanElement>(null);
	const session = useSessionAround(probe);
	return (
		<>
			<span data-gd-phone-strip="" hidden ref={probe} />
			{session !== undefined ? <SessionBar session={session} tabs={tabs} /> : null}
		</>
	);
}

function SessionBar({ session, tabs }: { readonly session: SessionId; readonly tabs: SessionTabs }) {
	const repository = useRepository(session, useChangesView().offered);
	const { place } = useSessionName(session);
	const project = useSessionPlace(session);
	const lead = useLead(project);
	const hosted = useHostedView();
	const links = useLinks();
	const preHold = usePreHold();
	const preview = useUnreadAnswer(lead?.unread);
	const isThread = useIsThread(project, session);
	const [chat] = tabs.views;
	const shown = tabs.views.find((view) => view.shown && view.pane !== CHAT);
	const bar = (
		<div className={styles.head} data-gd-phone-head="">
			{lead && isThread ? <LeadBack lead={lead} /> : null}
			<h1 className={styles.name} data-gd-phone-title="">
				<SessionMenu
					branch={repository?.branch}
					fallback={chat?.title ?? ""}
					lines
					mark={<Mark session={session} />}
					session={session}
					view={shown?.title}
					withPlace
				/>
			</h1>
			<SessionCard
				phone={{
					line: [place, repository?.branch].filter(Boolean).join(" · "),
					tabs,
					lead: isThread ? null : lead,
				}}
				repository={repository}
				session={session}
			/>
		</div>
	);
	if (hosted) return bar;
	return (
		<>
			<TitleBarItem id={gdUiPlugin.id("session")}>{bar}</TitleBarItem>
			{lead && preview && !shown ? (
				<a
					className={styles.preview}
					data-gd-lead-update=""
					href={links.href(lead.target)}
					onClick={() => pressLead(lead, preHold)}
				>
					{lead.icon}
					<strong>{lead.name}</strong>
					<span>{preview}</span>
					<ChevronRightIcon />
				</a>
			) : null}
		</>
	);
}

const ACTIVITY = ["activity"] as const;

function Mark({ session }: { readonly session: SessionId }) {
	const hold = useWorkspace(session, ACTIVITY);
	const facts = hold.kind === "ready" ? { ...hold.held.data.activity, marks: {} } : undefined;
	if (facts === undefined || markOf(facts) === "idle") return null;
	return <Status row={facts} session={session} />;
}
