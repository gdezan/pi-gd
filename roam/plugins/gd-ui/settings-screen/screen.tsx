// The Settings screen (the `settings` piece): the place's navigation in Coding's list column, an entry or a page of the
// screen's own beside it. It stands in for Pi Roam's `Settings` and its two panes.

import { Button } from "@earendil-works/elanor-react";
import type { KindName, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	ChevronLeftIcon,
	type SettingsManage,
	type SettingsTarget,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { EVERY_MANAGE, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type ComponentProps, useLayoutEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { BackToApp } from "./back.tsx";
import { Boundary } from "./boundary.tsx";
import { useEntries, usePlace } from "./entries.ts";
import { EntryPage } from "./entry.tsx";
import { Nav } from "./nav.tsx";
import { NEW_HERE, usePages } from "./pages.tsx";
import styles from "./screen.module.css";
import { useHits } from "./search.ts";
import { ShownPage } from "./state.ts";

const SETTINGS = { kind: "settings" } as const;

export function SettingsScreen({
	target,
	titled,
	manage = EVERY_MANAGE,
}: {
	readonly target: SettingsTarget;
	readonly titled?: "host";
	readonly manage?: readonly SettingsManage[];
}) {
	return (
		<Boundary>
			<Screen
				key={target.workspace}
				manage={manage}
				pane={false}
				thing={target.kind === "thing" ? target.thing : undefined}
				titled={titled}
				workspace={target.workspace}
			/>
		</Boundary>
	);
}

export function PlacePane(props: {
	readonly workspace: WorkspaceId;
	readonly manage: readonly SettingsManage[];
	readonly omitKinds: ReadonlySet<KindName>;
}) {
	return (
		<Boundary>
			<Screen key={props.workspace} pane thing={undefined} titled={undefined} {...props} />
		</Boundary>
	);
}

export function EntryPane(props: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly manage: readonly SettingsManage[];
}) {
	return (
		<Boundary>
			<Screen key={props.workspace} pane titled={undefined} {...props} />
		</Boundary>
	);
}

type Frame = "detail" | "hosted" | "other";

function Screen({
	workspace,
	thing,
	titled,
	manage,
	omitKinds,
	pane,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId | undefined;
	readonly titled: "host" | undefined;
	readonly manage: readonly SettingsManage[];
	readonly omitKinds?: ReadonlySet<KindName>;
	readonly pane: boolean;
}) {
	const narrow = useNarrowViewport();
	const root = useRef<HTMLDivElement>(null);
	const [frame, setFrame] = useState<Frame>();
	useLayoutEffect(() => {
		const element = root.current!;
		setFrame(
			element.closest("[data-coding-settings-detail]")
				? "detail"
				: element.closest("[data-coding-hosted]")
					? "hosted"
					: "other",
		);
	}, []);
	// What names the page for itself has padded it too.
	const single = narrow || pane || titled === "host";
	// An entry has the navigation beside it only where the navigation isn't on screen already.
	const listed = thing === undefined || (!single && frame !== "detail");
	return (
		<div
			className={styles.screen}
			data-gd-settings={thing === undefined ? "place" : "entry"}
			data-gd-settings-alone={listed ? undefined : ""}
			data-gd-settings-single={single ? "" : undefined}
			ref={root}
		>
			{frame === undefined ? null : listed ? (
				<Listed
					manage={manage}
					omitKinds={omitKinds}
					pane={pane}
					single={single}
					switches={!pane && titled !== "host"}
					thing={thing}
					workspace={workspace}
				/>
			) : (
				<div className={styles.page} data-gd-settings-page="">
					{pane ? null : <Back detail={frame === "detail"} workspace={workspace} />}
					<EntryPage
						key={thing}
						manage={manage}
						pane={pane}
						thing={thing!}
						titled={titled}
						workspace={workspace}
					/>
				</div>
			)}
		</div>
	);
}

/** The navigation and what it shows; where there is room for one column, one or the other. */
function Listed({
	workspace,
	thing,
	manage,
	omitKinds,
	pane,
	single,
	switches,
}: {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId | undefined;
	readonly manage: readonly SettingsManage[];
	readonly omitKinds: ReadonlySet<KindName> | undefined;
	readonly pane: boolean;
	readonly single: boolean;
	readonly switches: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const route = useRoute();
	const place = usePlace(workspace);
	const entries = useEntries(place, omitKinds);
	const [kept, keep] = usePageSlot(ShownPage, workspace);
	const sheet = useSheet();
	const open = route.kind === "target" && route.target.kind === "thing" ? route.target.thing : undefined;
	const entry = thing ?? open;
	const [adding, setAdding] = useState(false);

	const onEntry = (next: ThingId) => links.open({ kind: "thing", workspace, thing: next }, SETTINGS);
	const pages = usePages(place, entries, manage, onEntry);
	const bodies = pages.filter((each) => each.body !== undefined);
	const shown = single
		? bodies.find(({ page }) => sheet.isOpen(page))
		: (bodies.find(({ page }) => page === kept) ?? bodies[0]);
	const onPage = (page: string) => {
		if (page === NEW_HERE) return setAdding(true);
		keep(page);
		if (single) return sheet.open(page);
		if (entry !== undefined) links.open({ kind: "workspace", workspace }, SETTINGS);
	};
	const find = useHits(entries, pages, onEntry, onPage);

	return (
		<>
			{single && (shown !== undefined || thing !== undefined) ? null : (
				<Nav
					current={entry ?? (single ? undefined : shown?.page)}
					entries={entries}
					find={find}
					onEntry={onEntry}
					onPage={onPage}
					pages={pages}
					place={place}
					switches={switches}
				/>
			)}
			{thing !== undefined ? (
				<div className={styles.page} data-gd-settings-page="">
					<EntryPage key={thing} manage={manage} pane={pane} thing={thing} workspace={workspace} />
				</div>
			) : shown === undefined ? null : (
				<div className={styles.page} data-gd-settings-page={shown.page} key={shown.page}>
					{single ? (
						<Button
							className={styles.back}
							data-gd-settings-back=""
							density="compact"
							hierarchy="tertiary"
							iconStart={<ChevronLeftIcon />}
							onClick={sheet.close}
						>
							{t("screenTitle")}
						</Button>
					) : null}
					{shown.page === "common" ? null : <h2>{shown.title}</h2>}
					{shown.body}
				</div>
			)}
			{adding ? (
				<AddThing
					onAdded={(added) => {
						setAdding(false);
						if (added.kind === "thing") onEntry(added.thing);
						else links.open(added);
					}}
					onClose={() => setAdding(false)}
					workspace={workspace}
				/>
			) : null}
		</>
	);
}

/** The way back from an entry that shows without its navigation. */
function Back({ workspace, detail }: { readonly workspace: WorkspaceId; readonly detail: boolean }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const props: ComponentProps<"a"> = { href: links.href({ kind: "workspace", workspace }, SETTINGS) };
	return (
		<>
			<BackToApp />
			<a {...props} className={styles.up} data-gd-settings-back="" data-gd-settings-beside={detail ? "" : undefined}>
				<ChevronLeftIcon />
				{t("screenTitle")}
			</a>
		</>
	);
}
