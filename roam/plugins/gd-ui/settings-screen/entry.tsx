// One entry's page: its head, why it can't change where it can't, its kind's own settings, and who has access.
import { Button } from "@earendil-works/elanor-react";
import {
	type KeptFrom,
	type ManagedRow,
	mayMake,
	type PathRow,
	type ThingId,
	ThingKindsView,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	AddThing,
	ConfirmSheet,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	LockIcon,
	locatedThing,
	Menu,
	MoreHorizIcon,
	MoveDialog,
	MoveUpIcon,
	OpenInFullIcon,
	PickRow,
	RowList,
	RowNote,
	type SettingsManage,
	Share,
	SwitchRow,
	ThingPart,
	useAction,
	useFilePolicy,
	useHeld,
	useKindIcon,
	useLinks,
	useLocate,
	useMessages,
	useMessageText,
	useNames,
	useRegistry,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	ThingPages,
	useOpenThing,
	useThingFaces,
	useViewChoices,
	WorkspacePages,
} from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { changedCount } from "../changed.ts";
import { messages } from "../messages.ts";
import { useLookValues } from "./look-values.ts";
import styles from "./screen.module.css";

const SETTINGS = { kind: "settings" } as const;
const NO_READ = [] as const;
const INFO = ["info"] as const;
const KINDS = ["kinds"] as const;
/** How long the page waits for its parts before it shows without them (a part may draw nothing for this reader). */
const DRAW_WAIT_MS = 400;

type Props = {
	readonly workspace: WorkspaceId;
	readonly thing: ThingId;
	readonly manage: readonly SettingsManage[];
	/** The host's own pane: it has the way back, and a thing gone from it closes. */
	readonly pane: boolean;
	/** `host`: what shows the page names the thing, so the page doesn't, and offers no rename. */
	readonly titled?: "host" | undefined;
};

export function EntryPage({ workspace, thing, manage, pane, titled }: Props) {
	const located = useLocate({ kind: "thing", workspace, thing });
	const row = located.kind === "ready" ? locatedThing(located) : undefined;
	const gone = located.kind === "unavailable" || (located.kind === "ready" && row === undefined);
	const links = useLinks();
	useEffect(() => {
		if (pane && gone) links.open({ kind: "workspace", workspace }, SETTINGS);
	}, [links, pane, gone, workspace]);
	const { t } = useMessages(messages);
	if (gone) return <RowNote>{t("screenNotAvailable")}</RowNote>;
	if (located.kind !== "ready" || row === undefined) return null;
	return <Entry manage={manage} path={located.path} row={row} titled={titled} workspace={workspace} />;
}

function Entry({
	workspace,
	row,
	path,
	manage,
	titled,
}: {
	readonly workspace: WorkspaceId;
	readonly row: ManagedRow;
	readonly path: readonly PathRow[];
	readonly manage: readonly SettingsManage[];
	readonly titled: "host" | undefined;
}) {
	const names = useNames();
	const faces = useThingFaces();
	const page = useRegistry(ThingPages)?.get(row.kind)?.value;
	const face = faces(row.kind);
	const here = row.from === null;
	const root = useRef<HTMLDivElement>(null);
	const drawn = useDrawn(root);
	const step = path.find((each) => each.workspace === (row.from ?? workspace));
	const place = step === undefined ? "" : names.place(step.kind, step.name);
	return (
		<div
			className={styles.entry}
			data-drawing={drawn ? undefined : ""}
			data-gd-settings-entry={row.thing}
			data-gd-settings-from={here ? "here" : "above"}
			ref={root}
		>
			<Head manage={manage} place={place} row={row} titled={titled} workspace={workspace} />
			<Notes row={row} />
			{here ? null : <From place={place} row={row} workspace={workspace} />}
			{row.letIn ? (
				<div className={styles.part} data-gd-settings-awaits={page?.settings === undefined ? undefined : ""}>
					<ThingPart part="Settings" readOnly={!here} thing={row.thing} workspace={workspace} />
				</div>
			) : null}
			{here && !row.fixed && row.letIn && manage.includes("opensWith") ? (
				<OpensWithRow row={row} workspace={workspace} />
			) : null}
			{face.share && (row.letIn || row.shares) ? (
				<div className={styles.part}>
					<Share thing={row.thing} workspace={workspace} />
				</div>
			) : null}
			{here && row.fixed ? <FixedNote workspace={workspace} /> : null}
		</div>
	);
}

/** Once every part that is awaited has drawn something, so the page arrives whole. */
function useDrawn(root: React.RefObject<HTMLDivElement | null>): boolean {
	const [drawn, setDrawn] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setDrawn(true), DRAW_WAIT_MS);
		return () => clearTimeout(timer);
	}, []);
	useLayoutEffect(() => {
		const element = root.current;
		if (drawn || element === null) return;
		const check = () => {
			const parts = element.querySelectorAll("[data-gd-settings-awaits]");
			if ([...parts].every((part) => part.firstElementChild !== null)) setDrawn(true);
		};
		check();
		const observer = new MutationObserver(check);
		observer.observe(element, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [root, drawn]);
	return drawn;
}

function Head({
	workspace,
	row,
	place,
	manage,
	titled,
}: {
	readonly workspace: WorkspaceId;
	readonly row: ManagedRow;
	readonly place: string;
	readonly manage: readonly SettingsManage[];
	readonly titled: "host" | undefined;
}) {
	const { t } = useMessages(messages);
	const names = useNames();
	const Icon = useKindIcon()(row.kind);
	const held = useWorkspace(workspace, NO_READ);
	const ready = held.kind === "ready" ? held.held : undefined;
	const faces = useThingFaces();
	const face = faces(row.kind);
	const views = useRegistry(ThingPages)?.get(row.kind)?.value.views.length ?? 0;
	const openThing = useOpenThing();
	const links = useLinks();
	const action = useAction(ready);
	const here = row.from === null;
	const name = names.thing(row.kind, row.name);
	const kind = names.kind(row.kind);
	const { held: look } = useLookValues(workspace, [{ row }]);
	const changed = look ? changedCount(look.data.look, look.data.sizes) : 0;
	const where =
		name === kind
			? t(here ? "screenIn" : "screenFromIt", place)
			: t(here ? "screenKindIn" : "screenKindFrom", kind, place);
	const line = changed === 0 ? where : `${where} · ${t("groupChanged", { count: changed })}`;
	const rename = here && row.letIn && titled !== "host" ? ready?.can.rename : undefined;
	const movable = here && !row.fixed && row.kept === null && row.places ? ready?.can.move : undefined;
	const offers = (item: "move" | "delete") => face.manage.includes(item) && manage.includes(item);
	// A move changes who gets the thing: only who may share it moves it.
	const moves = movable !== undefined && row.letIn && row.shares && offers("move");
	const deletes = movable !== undefined && offers("delete");
	const opens = row.letIn && views > 0;
	const [draft, setDraft] = useState<string>();
	const [asking, setAsking] = useState<"move" | "delete">();
	const commit = () => {
		const next = draft?.trim();
		setDraft(undefined);
		if (rename && next && next !== name)
			action.run((ctx) => rename.renameThing({ thing: row.thing, name: next }, ctx));
	};
	const status = row.letIn ? (
		<div className={styles.status}>
			<ThingPart part="Status" readOnly={!here} thing={row.thing} workspace={workspace} />
		</div>
	) : null;
	return (
		<>
			<header className={styles.head}>
				{titled === "host" ? (
					<div className={styles.headWords}>{status}</div>
				) : (
					<>
						<span className={styles.headIcon}>
							<Icon />
						</span>
						<div className={styles.headWords}>
							{draft === undefined ? (
								<h2 data-gd-settings-title="">{name}</h2>
							) : (
								<input
									aria-label={t("screenName")}
									// biome-ignore lint/a11y/noAutofocus: the person's own Rename opened the field.
									autoFocus
									className={styles.rename}
									data-gd-settings-rename=""
									onBlur={commit}
									onChange={(event) => setDraft(event.target.value)}
									onFocus={(event) => event.target.select()}
									onKeyDown={(event) => {
										if (event.key === "Enter") commit();
										if (event.key === "Escape") {
											event.stopPropagation();
											setDraft(undefined);
										}
									}}
									value={draft}
								/>
							)}
							<div className={styles.line}>{line}</div>
							{status}
						</div>
					</>
				)}
				{opens || rename || moves || deletes ? (
					<Menu.Root>
						<Menu.Trigger
							render={
								<Button
									aria-label={t("screenActions", name)}
									data-gd-settings-more={row.thing}
									density="compact"
									hierarchy="tertiary"
								/>
							}
						>
							<MoreHorizIcon />
						</Menu.Trigger>
						<Menu.Portal>
							<Menu.Positioner align="end" sideOffset={4}>
								<Menu.Popup finalFocus={draft === undefined}>
									{opens ? (
										<Menu.Item
											data-gd-settings-open=""
											icon={<OpenInFullIcon />}
											onClick={() => openThing(workspace, row.thing, row)}
										>
											{t("screenOpen")}
										</Menu.Item>
									) : null}
									{rename ? (
										<Menu.Item
											data-gd-settings-rename-start=""
											icon={<EditIcon />}
											onClick={() => setDraft(name)}
										>
											{t("screenRename")}
										</Menu.Item>
									) : null}
									{moves ? (
										<Menu.Item
											data-gd-settings-move=""
											icon={<MoveUpIcon />}
											onClick={() => setAsking("move")}
										>
											{t("screenMove")}
										</Menu.Item>
									) : null}
									{deletes ? (
										<Menu.Item
											data-gd-settings-delete=""
											icon={<DeleteIcon />}
											onClick={() => setAsking("delete")}
										>
											{t("screenDelete")}
										</Menu.Item>
									) : null}
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				) : null}
			</header>
			<ErrorLine text={action.error} />
			{asking === "move" && moves ? (
				<MoveDialog
					from={workspace}
					kind={row.kind}
					moving="thing"
					name={name}
					onClose={() => setAsking(undefined)}
					thing={row.thing}
				/>
			) : null}
			{asking === "delete" && deletes ? (
				<ConfirmSheet
					act={t("screenDeleteAct")}
					data={{ "data-gd-settings-confirm-delete": "" }}
					onClose={() => setAsking(undefined)}
					onConfirm={async (ctx) => {
						await movable.removeThing({ thing: row.thing }, ctx);
						if (ctx.abortSignal?.aborted !== true) links.open({ kind: "workspace", workspace }, SETTINGS);
					}}
					text={t("screenDeleteText")}
					title={t("screenDeleteTitle", name)}
				/>
			) : null}
		</>
	);
}

/** Why the thing can't be changed, moved or removed, where it can't. */
function Notes({ row }: { readonly row: ManagedRow }) {
	const { t } = useMessages(messages);
	const policy = useFilePolicy(row.kind);
	const seed = policy !== "loading" && policy !== null && policy.seed === row.thing ? policy : undefined;
	const lock = seed?.lock;
	const layers = [...new Set(seed?.defaults.map(({ by }) => by))];
	const here = row.from === null;
	return (
		<>
			{here && row.kept !== null ? (
				<Lock data="data-gd-settings-kept" text={t(KEPT[row.kept.layer], row.kept.file)} />
			) : null}
			{row.blocked === null ? null : <Lock data="data-gd-settings-blocked" text={t(blockedKey(row.blocked))} />}
			{lock?.state === "inForce" && row.blocked === null ? (
				<Lock data="data-gd-settings-locked" text={t(LOCKED[lock.by])} />
			) : null}
			{layers.map((by) => (
				<RowNote key={by}>
					{t(
						DEFAULTS[by],
						(seed?.defaults ?? [])
							.filter((one) => one.by === by)
							.map(({ field }) => field)
							.join(", "),
					)}
				</RowNote>
			))}
		</>
	);
}

const KEPT = {
	admin: "screenKeptAdmin",
	organization: "screenKeptOrganization",
	pi: "screenKeptPi",
} as const satisfies Record<KeptFrom["layer"], string>;
const LOCKED = { admin: "screenLockedAdmin", organization: "screenLockedOrganization", pi: "screenLockedPi" } as const;
const DEFAULTS = {
	admin: "screenDefaultsAdmin",
	organization: "screenDefaultsOrganization",
	pi: "screenDefaultsPi",
} as const;

function blockedKey({ reason, by }: NonNullable<ManagedRow["blocked"]>) {
	switch (reason) {
		case "noMake":
		case "notListed":
		case "notAllowed":
		case "invalid":
			return by === "organization" ? "screenBlockedOrganization" : "screenBlockedPolicy";
		case "checking":
			return "screenBlockedChecking";
		case "applying":
			return "screenBlockedApplying";
		case "unapplied":
			return by === "organization" ? "screenBlockedUnappliedOrganization" : "screenBlockedUnapplied";
		case "locked":
			return by === "pi" ? "screenBlockedHerePi" : "screenBlockedHere";
		default:
			return "screenNotAvailable";
	}
}

function Lock({ data, text }: { readonly data: `data-${string}`; readonly text: string }) {
	return (
		<RowNote data={{ [data]: "" }} Icon={LockIcon}>
			{text}
		</RowNote>
	);
}

function FixedNote({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const pages = useRegistry(WorkspacePages);
	const held = useWorkspace(workspace, INFO);
	const info = held.kind === "ready" ? held.held.data.info : undefined;
	if (info?.present !== true) return null;
	const line = pages?.get(info.kind)?.value.fixedLine;
	return <Lock data="data-gd-settings-fixed" text={line === undefined ? t("screenFixed") : text(line)} />;
}

/** A thing from above: read only here, with the ways to change it. */
function From({
	workspace,
	row,
	place,
}: {
	readonly workspace: WorkspaceId;
	readonly row: ManagedRow;
	readonly place: string;
}) {
	const { t } = useMessages(messages);
	const from = row.from!;
	const held = useWorkspace(workspace, NO_READ);
	const ready = held.kind === "ready" ? held.held : undefined;
	const makes = useWatch(ready?.can.present?.makes);
	const page = useRegistry(ThingPages)?.get(row.kind)?.value;
	const policy = useFilePolicy(row.kind);
	// A lock's seed comes down everywhere, so it is never hidden.
	const locked = policy === "loading" || (policy?.seed === row.thing && policy.lock !== null);
	const hide = row.places && !locked ? ready?.can.hide : undefined;
	const links = useLinks();
	const action = useAction(hide);
	const [overriding, setOverriding] = useState(false);
	// Whether a nearer one of this kind replaces the one above, rather than adding to it.
	const kinds = useHeld(ThingKindsView, {}, KINDS);
	const overrides = kinds.kind === "ready" ? kinds.held.data.kinds[row.kind]?.override : undefined;
	const offered = !row.hidden && makes !== undefined && mayMake(makes, { name: row.kind });
	// A kind that adds up has no one-per-place rule to replace this one: its copy here turns this one off.
	const copies =
		!overrides &&
		offered &&
		row.letIn &&
		hide !== undefined &&
		page?.configuration === true &&
		page.make !== undefined;
	const overridable = offered && (overrides === true || copies);
	const home = useLocate({ kind: "thing", workspace: from, thing: row.thing });
	const open = (thing: ThingId) => links.open({ kind: "thing", workspace, thing }, SETTINGS);
	return (
		<>
			<div className={styles.from} data-gd-settings-from-line="">
				<span>{t("screenReadOnly", place)}</span>
				<span className={styles.fromActs}>
					{overridable ? (
						<Button
							data-gd-settings-override=""
							data-gd-solid=""
							density="compact"
							onClick={() => setOverriding(true)}
						>
							{t("screenOverride")}
						</Button>
					) : null}
					{home.kind === "ready" ? (
						<a
							className={styles.link}
							data-gd-settings-edit=""
							href={links.href({ kind: "thing", workspace: from, thing: row.thing }, SETTINGS)}
						>
							{t("screenEditIn", place)}
						</a>
					) : null}
				</span>
			</div>
			{hide === undefined ? null : (
				<>
					<RowList>
						<SwitchRow
							checked={row.hidden}
							data={{ "data-gd-settings-hide": row.thing }}
							disabled={action.pending}
							label={t("screenDisableHere")}
							description={overrides ? t("screenDisabledNote") : t("screenDisableNote", place)}
							onChange={(hidden) =>
								action.run((ctx) => hide.hideThing({ thing: row.thing, shown: !hidden }, ctx))
							}
						/>
					</RowList>
					<ErrorLine text={action.error} />
				</>
			)}
			{overriding ? (
				<AddThing
					onAdded={(added) => {
						setOverriding(false);
						if (added.kind !== "thing") return;
						if (!copies) return open(added.thing);
						action
							.run((ctx) => hide!.hideThing({ thing: row.thing, shown: false }, ctx))
							.then((result) => {
								if (result.kind === "done") open(added.thing);
							});
					}}
					onClose={() => setOverriding(false)}
					start={{ kind: row.kind, overrides: row.thing }}
					workspace={workspace}
				/>
			) : null}
		</>
	);
}

function OpensWithRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ManagedRow }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const held = useWorkspace(workspace, NO_READ);
	const ready = held.kind === "ready" ? held.held : undefined;
	const rename = ready?.can.rename;
	const action = useAction(ready);
	const choices = useViewChoices({ kind: "thing", workspace, thing: row.thing }, "page");
	const views = (choices ?? []).flatMap((choice) =>
		choice.kind === "view" ? [{ value: choice.view as string, label: text(choice.title), view: choice.view }] : [],
	);
	if (views.length < 2) return null;
	const set = (value: string) =>
		rename &&
		action.overlap((ctx) =>
			rename.setView({ thing: row.thing, view: views.find((each) => each.value === value)?.view ?? null }, ctx),
		);
	return (
		<>
			<RowList>
				<PickRow
					data={{ "data-gd-settings-opens-with": "" }}
					label={t("screenOpensWith")}
					onPick={rename === undefined ? undefined : set}
					options={[{ value: "", label: t("screenDefaultView") }, ...views]}
					presentation="dropdown"
					value={(row.view as string | null) ?? ""}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
