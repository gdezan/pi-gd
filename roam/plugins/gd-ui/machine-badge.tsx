import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Popover, useMessages } from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useLayoutEffect } from "react";
import { cell, put } from "./cell.ts";
import type { ProjectFolders } from "./folders/use-folders.tsx";
import { useTouch } from "./layout.ts";
import { useCheckoutWords } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { checkouts, keyOf, LocationFeed, locations, machines } from "./session-feeds.tsx";
import styles from "./session-list.module.css";

export const ProjectMachines = createContext<ProjectFolders | undefined>(undefined);

export function ProjectBadge() {
	const project = useContext(ProjectMachines);
	const where = locations.use();
	if (project === undefined) return null;
	const hosts = new Set(project.all.map(({ machine }) => machine));
	// A session in a worktree still runs on its machine, even when the project is folded.
	for (const session of project.sessions) {
		const at = where.get(session);
		if (at !== undefined) hosts.add(at.machine);
	}
	return (
		<>
			{project.sessions.map((session) => (
				<LocationFeed key={session} session={session} />
			))}
			<MachineBadge ids={[...hosts]} />
		</>
	);
}

/** The places whose sessions run on more than one machine. */
const spread = cell<ReadonlyMap<string, true>>(new Map());

/** Follows whether the sessions of `place` run on more than one machine, for the badges of a phone's rows. */
export function SpreadFeed({ place, sessions }: { readonly place: string; readonly sessions: readonly SessionId[] }) {
	const where = locations.use();
	const several = new Set(sessions.flatMap((session) => where.get(session)?.machine ?? [])).size > 1;
	useLayoutEffect(() => {
		put(spread, place, several ? true : undefined);
		return () => put(spread, place, undefined);
	}, [place, several]);
	return sessions.map((session) => <LocationFeed key={session} session={session} />);
}

/** On a phone, only where the sessions of its `place` run on several machines. */
export function SessionBadge({ session, place }: { readonly session: string; readonly place: string | undefined }) {
	const touch = useTouch();
	const several = spread.use().has(place ?? "");
	const at = locations.use().get(session);
	const checkout = checkouts.use().get(at === undefined ? "" : keyOf(at));
	const words = useCheckoutWords();
	return at === undefined || (touch && !several) ? null : (
		<MachineBadge ids={[at.machine]} session detail={checkout && words(checkout)} />
	);
}

function MachineBadge({
	ids,
	session,
	detail,
}: {
	readonly ids: readonly string[];
	readonly session?: boolean;
	readonly detail?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const seen = machines.use();

	const hosts = ids.flatMap((id) => {
		const machine = seen.get(id);
		if (!machine) return [];
		const { name, off } = machine;
		return [{ id, off, name: off ? t("nameOffline", name) : name, code: machine.badge }];
	});
	if (hosts.length === 0 || hosts.length !== ids.length) return null;
	const label = t("onMachine", hosts.map(({ name }) => name).join(", "));
	const shown = hosts.length > 2 ? hosts.slice(0, 1) : hosts;
	return (
		<Popover.Root>
			<Popover.Trigger
				render={
					<button
						type="button"
						className={styles.hosts}
						data-gd-hosts=""
						data-gd-machine={session ? ids[0] : undefined}
						aria-label={label}
						aria-description={hosts.map(({ code }) => code).join(", ")}
						title={detail ? `${label}: ${detail}` : label}
					/>
				}
			>
				{shown.map(({ id, code, off }) => (
					<span key={id} data-off={off ? "" : undefined}>
						{code}
					</span>
				))}
				{hosts.length > 2 ? `+${hosts.length - 1}` : null}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="bottom" sideOffset={4}>
					<Popover.Popup className={styles.hostNames} data-gd-host-names="" aria-label={label} data-selectable="">
						{hosts.map(({ id, code, name }) => (
							<div key={id}>
								<span>{code}</span> <bdi>{name}</bdi>
							</div>
						))}
						{detail ? <div>{detail}</div> : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
