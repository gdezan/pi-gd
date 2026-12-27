// A project's lead, the page another plugin leads it from (`ProjectLeadHooks`), wherever gd-ui shows it: the project's
// heading, a session's header, a phone's bar. Its hook is asked once for each project and answers into a store, so that
// what draws a project's sessions follows only which of them have no row, and not each change of the lead's words.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, useLinks, useLocate, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { cell } from "./cell.ts";
import { type ProjectLead, type ProjectLeadHook, ProjectLeadHooks } from "./contract.web.ts";
import styles from "./project-lead.module.css";

type Known = ProjectLead | null | undefined;
/** What the hook answered for each project; `undefined` while no plugin has one. */
const known = cell<ReadonlyMap<string, Known> | undefined>(undefined);
/** Every project the page has asked for. */
const asked = cell<ReadonlySet<string>>(new Set());

const leadAt = (place: string): Known => {
	const leads = known.now();
	return leads === undefined || leads.has(place) ? leads?.get(place) : null;
};

function ask(places: readonly string[]): void {
	if (places.some((place) => !asked.now().has(place))) asked.set(new Set([...asked.now(), ...places]));
}

/** Asks the hook for the page's life. */
export function ProjectLeadsHold() {
	const hook = useRegistry(ProjectLeadHooks);
	const places = asked.use();
	useLayoutEffect(() => {
		if (hook === undefined) return;
		known.set(known.now() ?? new Map());
		return () => known.set(undefined);
	}, [hook]);
	return hook === undefined
		? null
		: [...places].map((place) => <Ask hook={hook} key={place} place={place as WorkspaceId} />);
}

function Ask({ hook, place }: { readonly hook: ProjectLeadHook; readonly place: WorkspaceId }) {
	const lead = hook.useLead(place);
	useLayoutEffect(() => known.set(new Map(known.now()).set(place, lead)), [place, lead]);
	return null;
}

/** The lead of `place`; `null` while it isn't known whether it has one. */
export function useLead(place: WorkspaceId | undefined): Known {
	useEffect(() => {
		if (place !== undefined) ask([place]);
	}, [place]);
	return useSyncExternalStore(known.watch, () => (place === undefined ? undefined : leadAt(place)));
}

/** Whether `place` has a lead, for what doesn't show it. */
export const useIsLed = (place: string) => useSyncExternalStore(known.watch, () => !!leadAt(place));

/** Whether `session` is one that its project's lead gives a row only while it is open. */
export const useIsThread = (place: string | undefined, session: string | undefined) =>
	useSyncExternalStore(known.watch, () => place !== undefined && !!leadAt(place)?.threads.has(session as never));

/** Tells the sessions of `places` that have no row and count nowhere: all of a place's while its lead isn't known. */
export function useUnlisted(places: readonly string[]): (session: string, place: string) => boolean {
	const key = [...new Set(places)].join();
	useEffect(() => ask(key.split(",")), [key]);
	const ids = useSyncExternalStore(known.watch, () =>
		key
			.split(",")
			.flatMap((place) => {
				const lead = leadAt(place);
				return lead ? [...lead.hidden, ...lead.threads.keys()] : lead === null ? [place] : [];
			})
			.join(),
	);
	return useMemo(() => {
		const unlisted = new Set(ids.split(","));
		return (session, place) => unlisted.has(session) || unlisted.has(place);
	}, [ids]);
}

/** `rows` without the sessions that have no row. */
export function useListed<Row extends { readonly row: string; readonly parent: string }>(
	rows: readonly Row[],
): readonly Row[] {
	const unlisted = useUnlisted(rows.map(({ parent }) => parent));
	return useMemo(() => rows.filter(({ row, parent }) => !unlisted(row, parent)), [rows, unlisted]);
}

/** Tells the sessions that any lead hides, for a list that doesn't know their project. */
export function useHidden(): (session: string) => boolean {
	const leads = known.use();
	return (session) => [...(leads?.values() ?? [])].some((lead) => lead?.hidden.has(session as never));
}

/** What stands before a thread's name, and the line below it. */
export const ThreadIcon = ({ place }: { readonly place: WorkspaceId }) => useLead(place)?.icon;
export const ThreadLine = ({ place, session }: { readonly place: WorkspaceId; readonly session: string }) =>
	useLead(place)?.threads.get(session as never);

/** A session's project in its header, which opens the lead's page. */
export function LeadCrumb({ lead, name }: { readonly lead: ProjectLead; readonly name: string }) {
	const links = useLinks();
	return (
		<a aria-label={lead.label} className={styles.crumb} data-gd-lead-crumb="" href={links.href(lead.target)}>
			{lead.icon}
			<span className={styles.crumbName}>{name}</span>
			{lead.waiting === 0 ? null : <span className={styles.count}>{lead.waiting}</span>}
		</a>
	);
}

/** On a phone, before the name of a thread of the lead's: back to the lead's page. */
export function LeadBack({ lead }: { readonly lead: ProjectLead }) {
	const links = useLinks();
	return (
		<a aria-label={lead.label} className={styles.back} data-gd-lead-back="" href={links.href(lead.target)}>
			<ArrowBackIcon />
			{lead.icon}
		</a>
	);
}

/** On a phone, over a session: a quick note to the lead, with how many things there wait. */
export const LeadButton = ({ lead }: { readonly lead: ProjectLead }) => (
	<button
		aria-haspopup="dialog"
		aria-label={lead.label}
		className={styles.button}
		data-gd-lead-button=""
		data-warm={lead.waiting === 0 ? undefined : ""}
		onClick={lead.openNote}
		type="button"
	>
		{lead.icon}
		{lead.waiting === 0 ? null : <span>{lead.waiting}</span>}
	</button>
);

/** The window's title over the lead's own page: the project's name. */
export function LeadTitle({ lead, place }: { readonly lead: ProjectLead; readonly place: WorkspaceId }) {
	const located = useLocate({ kind: "workspace", workspace: place });
	return (
		<TitleBarTitle
			icon={<span className={styles.titleIcon}>{lead.icon}</span>}
			title={<span data-gd-lead-title="">{located.kind === "ready" ? located.row.name : ""}</span>}
		/>
	);
}
