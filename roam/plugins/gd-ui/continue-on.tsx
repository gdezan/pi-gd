import { PI_WORKSPACE, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	createPortal,
	ErrorLine,
	useAction,
	useMessages,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef, useState } from "react";
import { RecentSessions } from "./contract.ts";
import { useFolders } from "./folders/use-folders.tsx";
import { useCheckoutWords } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { useListed } from "./project-lead.tsx";
import {
	checkouts,
	checkoutsAt,
	FoldersFeed,
	keyOf,
	LocationFeed,
	listed,
	MachinesFeed,
	machines,
} from "./session-feeds.tsx";
import styles from "./session-list.module.css";
import { useSessionPlace } from "./session-name.tsx";

const NOTHING = [] as const;
const INFO = ["info"] as const;

/**
 * Where a session works, and the other copies of its project it can go on in: its conversation moves, no file does.
 * The copies are the project's folders; outside a project, the folders sessions there work in.
 */
function useElsewhere(session: SessionId, place: WorkspaceId) {
	const where = useConversationLocation(session, undefined);
	const at = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	const folders = useFolders(place);
	const used = checkoutsAt.use().get(place) ?? NOTHING;
	const copies: readonly Location[] = folders?.all ?? used;
	const seen = machines.use();
	const agent = useSessionAgent(session, NOTHING);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const action = useAction(configure);
	const others =
		at === undefined || configure === undefined
			? []
			: copies.flatMap((copy) => {
					const machine = seen.get(copy.machine);
					if (machine === undefined || machine.off || copy.machine === at.machine) return [];
					const location = { machine: copy.machine, folder: copy.folder };
					const go = () => void action.run((ctx) => configure.moveLocation({ location }, ctx));
					return [{ at: copy, name: machine.name, go }];
				});
	return { at, machine: seen.get(at?.machine ?? ""), others, error: action.error, feeds: folders?.feeds };
}

type InPlace = { readonly session: SessionId; readonly place: WorkspaceId };

export function ContinueOn({ session }: { readonly session: SessionId }) {
	const place = useSessionPlace(session);
	return place === undefined ? null : <ContinueFrom place={place} session={session} />;
}

function ContinueFrom({ session, place }: InPlace) {
	const { t } = useMessages(messages);
	const words = useCheckoutWords();
	const known = checkouts.use();
	const { others, error, feeds } = useElsewhere(session, place);
	if (others.length === 0) return <>{feeds}</>;
	return (
		<div className={styles.elsewhere}>
			{feeds}
			{others.map(({ at, name, go }) => {
				const checkout = known.get(keyOf(at));
				return (
					<button
						className={styles.go}
						data-gd-continue-on={at.machine}
						key={keyOf(at)}
						onClick={go}
						type="button"
					>
						{t("continueOn", name)}
						<span className={styles.copyState}>{checkout === undefined ? at.folder : words(checkout)}</span>
					</button>
				);
			})}
			<span className={styles.copyState}>{t("filesStay")}</span>
			<ErrorLine text={error} />
		</div>
	);
}

/** Over the message box while the session's machine can't be reached: what stays there, and where to go on. */
export function OfflineNotice({ where: { session } }: Pick<ComposerButtonProps, "where">) {
	return session === undefined ? null : <OfflineIn session={session} />;
}

function OfflineIn({ session }: { readonly session: SessionId }) {
	const isListed = listed.use();
	const place = useSessionPlace(session);
	return (
		<>
			{isListed ? null : <Feeds place={place} />}
			{place === undefined ? null : <InSession place={place} session={session} />}
		</>
	);
}

/** What the session list reads, where the sidebar doesn't draw it: the machines and the copies of the project. */
function Feeds({ place }: { readonly place: WorkspaceId | undefined }) {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	return (
		<>
			{pi.kind === "ready" ? <MachinesFeed root={pi.held.data.info.workspace} /> : null}
			{place === undefined ? null : <PlaceFeeds place={place} />}
		</>
	);
}

function PlaceFeeds({ place }: { readonly place: WorkspaceId }) {
	const recent = useSelection(RecentSessions, { workspace: place });
	// The selection reaches into nested projects, whose folders are not copies of this place.
	const rows = useListed(recent.kind === "ready" ? recent.rows : NOTHING).filter(({ parent }) => parent === place);
	const sessions = rows.map((facts) => ({ id: facts.row, facts }));
	return (
		<>
			{sessions.map(({ id }) => (
				<LocationFeed key={id} session={id as SessionId} />
			))}
			<FoldersFeed place={place} sessions={sessions} />
		</>
	);
}

function InSession({ session, place }: InPlace) {
	const { at, machine, others, error, feeds } = useElsewhere(session, place);
	const { t } = useMessages(messages);
	const off = machine?.off === true;
	const probe = useRef<HTMLSpanElement>(null);
	const [dock, setDock] = useState<HTMLElement>();
	// Pi Roam has no slot over the message box: the notice goes where the box itself is placed.
	useLayoutEffect(() => {
		const foot = probe.current?.closest("[data-main-foot]");
		let composer = foot?.querySelector("[data-composer]");
		if (!off || !foot || !composer) return;
		while (composer.parentElement !== foot) composer = composer.parentElement as Element;
		const made = document.createElement("div");
		// Over a clone's notices, which are nearer to the box.
		foot.insertBefore(made, foot.querySelector(":scope > [data-gd-clone-dock]") ?? composer);
		setDock(made);
		return () => {
			made.remove();
			setDock(undefined);
		};
	}, [off]);
	const changed = checkouts.use().get(at === undefined ? "" : keyOf(at))?.files.length ?? 0;
	return (
		<>
			<span hidden ref={probe} />
			{feeds}
			{dock === undefined || !off
				? null
				: createPortal(
						<output className={styles.offline} data-gd-offline="">
							<span>
								{t("isOffline", machine.name)}
								{changed === 0 ? "" : ` ${t("offlineFiles", changed)}`}
							</span>
							{others.map(({ at: copy, name, go }) => (
								<button className={styles.act} key={keyOf(copy)} onClick={go} type="button">
									{t("continueOn", name)}
								</button>
							))}
							<ErrorLine text={error} />
						</output>,
						dock,
					)}
		</>
	);
}
