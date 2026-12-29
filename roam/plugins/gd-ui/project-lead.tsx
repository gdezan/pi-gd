// A project's lead, the page another plugin leads it from (`ProjectLeadHooks`), wherever gd-ui shows it: the project's
// heading, a session's header, a phone's bar. Its hook is asked once for each project and answers into a store, so that
// what draws a project's sessions follows only which of them have no row, and not each change of the lead's words.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ArrowBackIcon, Menu, useLinks, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { cell } from "./cell.ts";
import {
	type ProjectLead,
	type ProjectLeadHook,
	ProjectLeadHooks,
	type ProjectQuickLinkHook,
	ProjectQuickLinks,
} from "./contract.web.ts";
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

/** Whether `session` is one that its project's lead lists as a thread. */
export const useIsThread = (place: string | undefined, session: string | undefined) =>
	useSyncExternalStore(known.watch, () => place !== undefined && !!leadAt(place)?.threads.has(session as never));

/** Tells the sessions of `places` that stay out of ordinary session lists: all of a place's while its lead isn't known. */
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

/** `rows` without the sessions outside ordinary lists. */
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

/** Each project whose lead has something waiting for the person, with how much. */
export const useWaitingLeads = (): readonly (readonly [place: string, waiting: number])[] =>
	[...(known.use() ?? [])].flatMap(([place, lead]) => (lead?.waiting ? [[place, lead.waiting] as const] : []));

/** What the lead says about a thread on hover. */
export const ThreadLine = ({ place, session }: { readonly place: WorkspaceId; readonly session: string }) =>
	useLead(place)?.threads.get(session as never);

export function LeadIcon({ lead }: { readonly lead: ProjectLead }) {
	return lead.unread ? (
		<span data-gd-lead-unread="" className={styles.unread}>
			{lead.icon}
		</span>
	) : (
		lead.icon
	);
}

/** A session's project in its header, which opens the lead's page. */
export function LeadCrumb({ lead, name }: { readonly lead: ProjectLead; readonly name: string }) {
	const links = useLinks();
	return (
		<a aria-label={lead.label} className={styles.crumb} data-gd-lead-crumb="" href={links.href(lead.target)}>
			<LeadIcon lead={lead} />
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
			<LeadIcon lead={lead} />
		</a>
	);
}

/** Compact project-level quick links (e.g. Tickets) rendered in a project's sidebar header. */
export function ProjectQuickButtons({
	place,
	buttonClass,
}: {
	readonly place: WorkspaceId;
	readonly buttonClass: string;
}) {
	const hooks = useRegistry(ProjectQuickLinks) ?? [];
	if (hooks.length === 0) return null;
	return (
		<>
			{hooks.map((hook) => (
				<QuickButton buttonClass={buttonClass} hook={hook} key={hook.id} place={place} />
			))}
		</>
	);
}

function QuickButton({
	hook,
	place,
	buttonClass,
}: {
	readonly hook: ProjectQuickLinkHook;
	readonly place: WorkspaceId;
	readonly buttonClass: string;
}) {
	const link = hook.useLink(place);
	const links = useLinks();
	if (link === undefined) return null;
	const label = link.count ? `${link.title} (${link.count})` : link.title;
	return (
		<a
			aria-current={link.selected ? "page" : undefined}
			aria-label={label}
			className={buttonClass}
			data-gd-quick-link={link.id}
			href={links.href(link.target)}
			title={label}
		>
			{link.icon}
		</a>
	);
}

/** Menu items for project quick links inside a phone project switcher menu. */
export function ProjectQuickMenuItems({ place }: { readonly place: WorkspaceId }) {
	const hooks = useRegistry(ProjectQuickLinks) ?? [];
	if (hooks.length === 0) return null;
	return (
		<>
			{hooks.map((hook) => (
				<QuickMenuItem hook={hook} key={hook.id} place={place} />
			))}
		</>
	);
}

function QuickMenuItem({ hook, place }: { readonly hook: ProjectQuickLinkHook; readonly place: WorkspaceId }) {
	const link = hook.useLink(place);
	const links = useLinks();
	if (link === undefined || link.selected) return null;
	const label = link.count ? `${link.title} (${link.count})` : link.title;
	return (
		<Menu.LinkItem closeOnClick data-gd-quick-menu={link.id} href={links.href(link.target)} icon={link.icon}>
			{label}
		</Menu.LinkItem>
	);
}
