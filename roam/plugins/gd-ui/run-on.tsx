// Which machine a session runs on, after T3 Code's "Run on": the first section of the card in a session's header, and a
// word in the start screen's line. A folder of the project is one press; on a machine without one, it brings the project
// there. A new session starts on the machine in use.
import { lastName, Pi, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	CheckIcon,
	ChevronRightIcon,
	CloudOffIcon,
	type CommandResult,
	ComputerIcon,
	createPortal,
	ErrorLine,
	FolderOpenIcon,
	KeyboardArrowDownIcon,
	Menu,
	Popover,
	type Popup,
	SettingsIcon,
	useAction,
	useComponent,
	useMessages,
	usePopup,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import { CommandMenu, commandsAt, runCommand } from "@earendil-works/pi-roam/v1/web/kit";
import {
	LocationCommand,
	type LocationCommandProps,
	useConversationLocation,
	useNearestDefaults,
	useSessionAgent,
} from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComponentType,
	type ReactElement,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import cardStyles from "./card.module.css";
import { CardContext, useCard } from "./card-section.tsx";
import { cell, put } from "./cell.ts";
import type { CardSection, SectionProps } from "./contract.web.ts";
import { FolderPage } from "./folder-page.tsx";
import { ClonePopup, CloneSign, running, useProgress } from "./folders/clone-body.tsx";
import { chosenByPage, forgetStart, starts, watchStart } from "./folders/clone-notice.tsx";
import type { Clone } from "./folders/contract.ts";
import folderStyles from "./folders/folders.module.css";
import { useShort } from "./folders/frame.tsx";
import { openAdd, openFolders } from "./folders/open.ts";
import { Spinner } from "./folders/parts.tsx";
import { type ProjectFolders, pending, useFolders, useFound, useKeep, useLook } from "./folders/use-folders.tsx";
import { useShows } from "./look.tsx";
import { useCheckoutWords } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import styles from "./run-on.module.css";
import { checkouts, choiceKey, keyOf, type MachineSeen, useMachineList } from "./session-feeds.tsx";
import { useSessionPlace } from "./session-name.tsx";
import { startRuns, useStartHooks } from "./start-hooks.tsx";

type HandledCommand = ReturnType<typeof commandsAt>[number];

const INFO = ["info"] as const;
const CHANGE_LOCATION = "pi.sessions.change-location";

type Picks = {
	readonly machines: readonly MachineSeen[];
	/** The project; `undefined` for a session in none. */
	readonly place: WorkspaceId | undefined;
	/** Where the session works; for one that isn't made yet, what is chosen for it. */
	readonly at?: LocationChoice | undefined;
	readonly onPick: (choice: LocationChoice) => CommandResult;
	/** A session's card or the start screen's word. */
	readonly from: "session" | "start";
	/** The session that asks for a clone. */
	readonly session?: SessionId | undefined;
	/** What a machine's folders are read through outside a project. */
	readonly workspace: WorkspaceId;
	/** Pi Roam's own page of folders, once `find` has seen that it is there. */
	readonly onOther?: (() => void) | undefined;
	/** Looks for Pi Roam's page from where its command is handled. */
	readonly find: (from: Element | null) => void;
	/** In a session: what the card's line says. */
	readonly head?: Head | undefined;
	/** On the start screen: the word that opens the menu. */
	readonly start?: { readonly title: string; readonly trigger: ReactElement } | undefined;
};

type Head = {
	readonly Section: ComponentType<SectionProps>;
	readonly machine: MachineSeen;
	readonly error: string | undefined;
};

type Menus = Picks & {
	readonly popup: Popup;
	readonly anchor: RefObject<HTMLButtonElement | null>;
};

type ShellProps = Menus & {
	readonly manage?: (() => void) | undefined;
	/** A clone of the project under way. */
	readonly clone?: Clone | undefined;
	readonly children?: ReactNode;
};

function RunOnMenu(picks: Picks) {
	const popup = usePopup();
	const own = useRef<HTMLButtonElement>(null);
	const card = useContext(CardContext);
	const anchor = card?.button ?? own;
	const props = {
		...picks,
		anchor,
		popup: {
			...popup,
			onOpenChange: (open: boolean) => {
				if (open) picks.find(anchor.current);
				popup.onOpenChange(open);
			},
		},
	};
	return picks.place === undefined ? <PlainMenu {...props} /> : <ProjectMenu {...props} place={picks.place} />;
}

function Shell(props: ShellProps) {
	return props.head === undefined ? <MenuShell {...props} /> : <CardShell {...props} head={props.head} />;
}

function MenuShell({ popup, anchor, start, onOther, manage, children }: ShellProps) {
	const { t } = useMessages(messages);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger ref={anchor} render={start!.trigger} />
			<Menu.Portal>
				<Menu.Positioner align="center" sideOffset={6}>
					<Menu.Popup className={styles.menu} data-gd-run-on-menu="">
						<Menu.Group>
							<Menu.GroupLabel className={styles.title}>{start!.title}</Menu.GroupLabel>
							{children}
						</Menu.Group>
						{onOther === undefined && manage === undefined ? null : <Menu.Separator />}
						{onOther === undefined ? null : (
							<Menu.Item data-gd-run-on-other="" icon={<FolderOpenIcon />} onClick={onOther}>
								{t("otherFolder")}
							</Menu.Item>
						)}
						{manage === undefined ? null : (
							<Menu.Item data-gd-run-on-manage="" icon={<SettingsIcon />} onClick={manage}>
								{t("manage")}
							</Menu.Item>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** The card's first section: the place in use, unfolding to the others. */
function CardShell({
	head: { Section, machine, error },
	machines,
	at,
	place,
	workspace,
	onOther,
	manage,
	clone,
	find,
	children,
}: Omit<ShellProps, "popup" | "anchor" | "onPick"> & { readonly head: Head }) {
	const { t } = useMessages(messages);
	const card = useCard();
	const short = useShort(place ?? workspace, machine.id);
	const { id, name, off } = machine;
	const folder = at?.kind === "folder" ? at.location.folder : undefined;
	const tip = t("runsOn", off ? t("nameOffline", name) : name, folder ?? t("newScratch"));
	const { tellMachine, close, repository } = card;
	const going = clone && t("goingTo", machines.find((each) => each.id === clone.machine)?.name ?? "");
	useLayoutEffect(() => {
		tellMachine({ id, name, off, tip, clone, going });
		return () => tellMachine(undefined);
	}, [tellMachine, id, name, off, tip, clone, going]);
	// The branch stands here only while no line of work says it.
	const branch = card.working || repository === undefined ? "" : ` · ${repository.branch}`;
	const links = useCallback((element: HTMLDivElement | null) => find(element), [find]);
	const slot = card.slots.machine;
	const line = (
		<Section
			attention={error}
			facts={
				off ? (
					<span className={cardStyles.warm}>{t("offline")}</span>
				) : clone ? (
					<CloneWords clone={clone} going={going!} />
				) : (
					`${folder === undefined ? t("newScratch") : short(folder)}${branch}`
				)
			}
			icon={off ? <CloudOffIcon /> : <ComputerIcon />}
			lead={name}
		>
			{children === undefined ? undefined : (
				<>
					{children}
					<p className={cardStyles.note}>{t("filesStay")}</p>
					<div className={cardStyles.links} ref={links}>
						{onOther === undefined ? null : (
							<button
								className={cardStyles.link}
								data-gd-run-on-other=""
								onClick={() => {
									close();
									onOther();
								}}
								type="button"
							>
								{t("otherFolder")}
							</button>
						)}
						{manage === undefined ? null : (
							<button
								className={cardStyles.link}
								data-gd-run-on-manage=""
								onClick={() => {
									close();
									manage();
								}}
								type="button"
							>
								{t("manage")}
							</button>
						)}
					</div>
				</>
			)}
		</Section>
	);
	return (
		<>
			{line}
			{/* Whole, and with the line folded too: the button cuts it short. */}
			{error === undefined || slot === undefined
				? null
				: createPortal(
						<div className={cardStyles.failed}>
							<ErrorLine text={error} />
						</div>,
						slot,
					)}
		</>
	);
}

function CloneWords({ clone, going }: { readonly clone: Clone; readonly going: string }) {
	return `${going} · ${useProgress(clone).percent}%`;
}

/** Outside a project there are no folders to list: each machine gets a scratch folder. */
function PlainMenu(props: Menus) {
	const { at, machines, onPick, from, workspace } = props;
	const { t } = useMessages(messages);
	const open = useOpenCommandMenu();
	const chosen = at?.kind === "folder" ? at.location : undefined;
	return (
		<Shell {...props}>
			{machines.map((machine) => {
				if (machine.off)
					return <OffRow current={chosen?.machine === machine.id} key={machine.id} machine={machine} />;
				if (chosen?.machine === machine.id)
					return (
						<Row
							current
							icon={<ComputerIcon />}
							key={machine.id}
							machine={machine}
							onClick={() => void onPick({ kind: "folder", location: chosen })}
							path={chosen.folder}
							tip={chosen.folder}
						/>
					);
				// A session moves to a folder: a scratch one is made for a session that starts.
				if (from === "session" && workspace !== undefined) {
					const page = (
						<FolderPage
							machine={machine}
							name={lastName(chosen?.folder ?? "")}
							onPick={(location) => onPick({ kind: "folder", location })}
							workspace={workspace}
						/>
					);
					return (
						<Row
							adds
							icon={<ComputerIcon />}
							key={machine.id}
							machine={machine}
							onClick={() => open?.({ title: t("folderOn", machine.name), page })}
							says={t("chooseFolder")}
						/>
					);
				}
				const isChosen = at?.kind === "scratch" && at.machine === machine.id;
				return (
					<Row
						current={isChosen}
						icon={<ComputerIcon />}
						key={machine.id}
						machine={machine}
						onClick={() => void onPick({ kind: "scratch", machine: machine.id })}
						says={t("newScratch")}
					/>
				);
			})}
		</Shell>
	);
}

function ProjectMenu(props: Menus & { readonly place: WorkspaceId }) {
	const { place, machines, at, anchor } = props;
	const folders = useFolders(place);
	// The search for copies starts as the project is first shown, so that the menu opens with its answer.
	const search = useFound(folders);
	const keep = useKeep(folders);
	// The clone whose row was pressed: its popover hangs where the menu did.
	const [clone, setClone] = useState<string>();
	const popover = usePopup();
	const shown = folders?.clones.find((each) => keyOf(each) === clone && pending(each));
	const card = useContext(CardContext);
	const show = (key: string) => {
		setClone(key);
		popover.onOpenChange(true);
	};
	const pick = (choice: LocationChoice) => {
		if (choice.kind === "folder") keep(choice.location);
		return props.onPick(choice);
	};
	// "Another folder…" is Pi Roam's own page: what was picked there shows as where the session works.
	const elsewhere = useRef(false);
	const where = at?.kind === "folder" ? keyOf(at.location) : "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: `where` says that another folder was picked.
	useEffect(() => {
		if (!elsewhere.current || at?.kind !== "folder") return;
		elsewhere.current = false;
		keep(at.location);
	}, [where]);
	const onOther =
		props.onOther &&
		(() => {
			elsewhere.current = true;
			props.onOther?.();
		});
	const cloning = folders?.clones.filter(pending) ?? [];
	const listed = new Set([...(folders?.all ?? []), ...cloning].map(keyOf));
	return (
		<>
			<Shell
				{...props}
				clone={cloning.find(running)}
				manage={listed.size < 2 ? undefined : () => openFolders(place)}
				onOther={onOther}
			>
				{folders === undefined ? null : (
					<FolderRows
						{...props}
						folders={folders}
						onClone={show}
						onPick={(choice) => {
							card?.moved();
							return pick(choice);
						}}
						search={search}
					/>
				)}
			</Shell>
			{machines.map((machine) => (machine.off ? null : <Home key={machine.id} machine={machine} place={place} />))}
			{shown === undefined || folders === undefined ? null : (
				<Popover.Root popup={popover}>
					<ClonePopup
						anchor={anchor}
						calls={folders.calls}
						clone={shown}
						label={machines.find((each) => each.id === shown.machine)?.name ?? ""}
						machine={machines.find((each) => each.id === shown.machine)}
						project={folders.name}
					/>
				</Popover.Root>
			)}
		</>
	);
}

/** Reads a machine's home before the menu opens, so that its paths don't change as it does. */
function Home({ place, machine }: { readonly place: WorkspaceId; readonly machine: MachineSeen }) {
	useShort(place, machine.id);
	return null;
}

function FolderRows({
	folders,
	machines,
	at,
	from,
	session,
	onPick,
	onClone,
	search,
}: Menus & {
	readonly folders: ProjectFolders;
	readonly onClone: (key: string) => void;
	readonly search: ReturnType<typeof useFound>;
}) {
	const { t } = useMessages(messages);
	const open = useOpenCommandMenu();
	const { place, name } = folders;
	const { found, looking, remote } = search;
	const chosen = at?.kind === "folder" ? at.location : undefined;
	const cloning = folders.clones.filter(pending);
	const half = new Set(cloning.map(keyOf));
	const listed: (Location & { readonly branch?: string })[] = folders.all.filter((each) => !half.has(keyOf(each)));
	// Where the session works is shown as chosen, also once it was taken off the list.
	if (chosen !== undefined && !listed.some((each) => keyOf(each) === keyOf(chosen))) listed.unshift(chosen);
	const off = new Set(machines.filter((each) => each.off).map((each) => each.id));
	const looked = useLook(
		folders,
		listed.filter((each) => !off.has(each.machine)),
	);
	// A folder of the project says more of itself than a location does.
	const pick = ({ machine, folder }: Location) => void onPick({ kind: "folder", location: { machine, folder } });
	const add = (machine: MachineSeen) =>
		openAdd({
			place,
			from,
			machine: machine.id,
			asked: session ?? null,
			onUse: (location) => onPick({ kind: "folder", location }),
			onStarted: from === "start" ? (id) => watchStart(place, id) : undefined,
		});
	const choose = (machine: MachineSeen) => {
		const known = listed[0];
		const page = (
			<FolderPage
				machine={machine}
				name={lastName(known?.folder ?? "")}
				onPick={(location) => onPick({ kind: "folder", location })}
				workspace={place}
			/>
		);
		open?.({ title: t("folderOn", machine.name), page });
	};
	return (
		<>
			{folders.feeds}
			{machines.map((machine) => {
				if (machine.off)
					return <OffRow current={chosen?.machine === machine.id} key={machine.id} machine={machine} />;
				const own = listed.filter((each) => each.machine === machine.id);
				const clones = cloning.filter((each) => each.machine === machine.id);
				if (own.length + clones.length > 0)
					return [
						...own.map((folder) => {
							const seen = looked.get(keyOf(folder));
							return (
								<FolderRow
									at={folder}
									branch={seen?.branch || folder.branch}
									chosen={chosen !== undefined && keyOf(folder) === keyOf(chosen)}
									key={keyOf(folder)}
									machine={machine}
									missing={seen?.exists === false}
									onPick={() => pick(folder)}
									place={place}
								/>
							);
						}),
						...clones.map((clone) => (
							<CloningRow
								clone={clone}
								key={keyOf(clone)}
								machine={machine}
								onClick={() => onClone(keyOf(clone))}
							/>
						)),
					];
				const copies = found.filter((each) => each.machine === machine.id);
				if (copies.length > 0)
					return copies.map((folder) => (
						<FolderRow
							at={folder}
							branch={folder.branch}
							found={t("foundTip", name)}
							key={keyOf(folder)}
							machine={machine}
							onPick={() => pick(folder)}
							place={place}
						/>
					));
				if (at?.kind === "scratch" && at.machine === machine.id)
					return (
						<Row
							current
							icon={<ComputerIcon />}
							key={machine.id}
							machine={machine}
							onClick={() => void onPick(at)}
							says={t("newScratch")}
						/>
					);
				if (looking.has(machine.id))
					return (
						<Row
							icon={<Spinner />}
							key={machine.id}
							machine={machine}
							onClick={() => add(machine)}
							says={t("looking")}
						/>
					);
				// Without a remote there is nothing to clone, and without the right to change the list nothing may be.
				const only = remote === false || folders.calls === undefined;
				return (
					<Row
						adds
						icon={<ComputerIcon />}
						key={machine.id}
						machine={machine}
						onClick={() => (only ? choose(machine) : add(machine))}
						says={only ? t("chooseFolder") : t("addHere", name)}
					/>
				);
			})}
		</>
	);
}

function FolderRow({
	at,
	branch,
	chosen,
	found,
	machine,
	missing,
	place,
	onPick,
}: {
	readonly at: Location;
	readonly branch: string | undefined;
	readonly chosen?: boolean;
	/** For a copy that isn't listed yet: what choosing it does. */
	readonly found?: string;
	readonly machine: MachineSeen;
	readonly missing?: boolean;
	readonly place: WorkspaceId;
	readonly onPick: () => void;
}) {
	const { t } = useMessages(messages);
	const words = useCheckoutWords();
	const short = useShort(place, machine.id);
	const checkout = checkouts.use().get(keyOf(at));
	return (
		<Row
			current={chosen}
			disabled={missing}
			end={found ? <span className={folderStyles.tag}>{t("foundTag")}</span> : null}
			icon={<ComputerIcon />}
			machine={machine}
			onClick={onPick}
			path={short(at.folder)}
			stays
			missing={missing}
			tail={missing ? t("folderMissing") : checkout?.branch || branch}
			tip={found ?? (checkout === undefined ? at.folder : `${at.folder}: ${words(checkout)}`)}
		/>
	);
}

/** No folder to work in yet: a press shows how the clone stands. */
function CloningRow({
	clone,
	machine,
	onClick,
}: {
	readonly clone: Clone;
	readonly machine: MachineSeen;
	readonly onClick: () => void;
}) {
	const { t } = useMessages(messages);
	const card = useContext(CardContext);
	const progress = useProgress(clone);
	const says =
		clone.state === "failed" ? t("cloneFailed") : clone.state === "cancelled" ? t("cloneCancelled") : progress.brief;
	return (
		<Row
			end={<ChevronRightIcon className={folderStyles.opens} />}
			icon={<CloneSign clone={clone} />}
			machine={machine}
			name={card === undefined ? undefined : t("goingTo", machine.name)}
			onClick={onClick}
			opens
			says={says}
		/>
	);
}

/** `current`: the session works there, which the card's first line already says. */
function OffRow({ machine, current }: { readonly machine: MachineSeen; readonly current?: boolean }) {
	const { t } = useMessages(messages);
	return <Row current={current} disabled icon={<CloudOffIcon />} machine={machine} says={t("offline")} />;
}

/**
 * The machine over what a press on it uses or does, in a menu or in the card. A path loses its start and a branch its
 * end.
 */
function Row({
	machine,
	name,
	icon,
	says,
	path,
	tail,
	missing,
	tip,
	end,
	current,
	disabled,
	opens,
	adds,
	stays,
	onClick,
}: {
	readonly machine: MachineSeen;
	readonly name?: string | undefined;
	readonly icon: ReactNode;
	readonly says?: string;
	readonly path?: string;
	readonly tail?: string | undefined;
	/** The tail says that the folder is gone: it is never cut short. */
	readonly missing?: boolean | undefined;
	readonly tip?: string;
	readonly end?: ReactNode;
	/** Where the session works: chosen in a menu, and the card's own first line. */
	readonly current?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly opens?: boolean;
	/** A press brings the project to the machine. */
	readonly adds?: boolean;
	/** A press moves the session, so the card stays to show it. */
	readonly stays?: boolean;
	readonly onClick?: () => void;
}) {
	const { t } = useMessages(messages);
	const card = useContext(CardContext);
	if (card !== undefined && current) return null;
	const words = (
		<span className={styles.item}>
			<span className={styles.words} data-gd-run-on-words="">
				<span>
					{name ?? (card !== undefined && path !== undefined ? t("continueOn", machine.name) : machine.name)}
				</span>
				{path === undefined ? (
					<span className={styles.says}>{says}</span>
				) : (
					<span className={folderStyles.where}>
						<span className={styles.says} data-path="">
							<bdi>{path}</bdi>
						</span>
						{tail ? (
							<span className={`${folderStyles.tail} ${missing ? styles.whole : ""}`}> · {tail}</span>
						) : null}
					</span>
				)}
			</span>
			{end}
			{current ? <CheckIcon className={styles.chosen} data-gd-run-on-chosen="" /> : null}
		</span>
	);
	if (card === undefined)
		return (
			<Menu.Item
				aria-haspopup={opens ? "dialog" : undefined}
				data-gd-run-on-machine={machine.id}
				disabled={disabled ?? false}
				icon={icon}
				onClick={onClick}
				title={tip}
			>
				{words}
			</Menu.Item>
		);
	return (
		<button
			aria-disabled={disabled || undefined}
			aria-haspopup={opens ? "dialog" : undefined}
			className={cardStyles.item}
			data-gd-run-on-machine={machine.id}
			onClick={() => {
				if (disabled) return;
				if (!stays) card.close();
				onClick?.();
			}}
			title={tip}
			type="button"
		>
			{adds ? <AddIcon /> : icon}
			{words}
		</button>
	);
}

/** The machine by name: the card's first section, or the start screen's word, which one machine alone does without. */
function RunOn({
	workspace,
	place,
	at,
	onPick,
	from,
	session,
	section,
}: {
	readonly workspace: WorkspaceId;
	readonly place: WorkspaceId | undefined;
	readonly at: LocationChoiceOrNull;
	/** None for a reader who may not move the session. */
	readonly onPick: Picks["onPick"] | undefined;
	readonly from: Picks["from"];
	readonly session?: SessionId;
	/** In a session, where its line is drawn and why the last move failed. */
	readonly section?: Omit<Head, "machine"> | undefined;
}) {
	const { t } = useMessages(messages);
	const all = useMachineList(workspace);
	const project = useProject(place);
	const commandMenu = useRegistry(CommandMenu);
	// Pi Roam's own page, which knows the folder the session works in and the way back to the project's. An open menu
	// hides the commands of what is under it, so this one is found from there.
	const [change, setChange] = useState<HandledCommand>();
	const find = useCallback(
		(from: Element | null) => setChange(commandsAt(from).find(({ command }) => command === CHANGE_LOCATION)),
		[],
	);
	const device = all?.find(({ here }) => here)?.id;
	const choice = at ?? (device === undefined ? undefined : ({ kind: "scratch", machine: device } as const));
	const machine = choice?.kind === "folder" ? choice.location.machine : choice?.machine;
	const shown = all?.find(({ id }) => id === machine);
	const usable = all?.filter((each) => each.usable) ?? [];
	if (shown === undefined || (section === undefined && shown.here && usable.length < 2)) return null;
	const picks = {
		at: choice,
		find,
		from,
		machines: usable,
		onOther: change && (() => runCommand(CHANGE_LOCATION, () => change.handler.run(undefined), commandMenu)),
		place: project,
		session,
		workspace,
	};
	if (section !== undefined) {
		const head = { ...section, machine: shown };
		return onPick === undefined ? (
			<CardShell {...picks} head={head} />
		) : (
			<RunOnMenu {...picks} head={head} onPick={onPick} />
		);
	}
	const folder = choice?.kind === "folder" ? choice.location.folder : t("newScratch");
	const tip = t("runsOn", shown.off ? t("nameOffline", shown.name) : shown.name, folder);
	return (
		<span className={styles.start} data-gd-start-on="">
			<span>{t("on")}</span>
			<RunOnMenu
				{...picks}
				onPick={onPick!}
				start={{
					title: t("startOn"),
					trigger: (
						<button
							aria-label={`${t("startOn")}: ${tip}`}
							className={styles.word}
							data-gd-run-on={shown.id}
							title={tip}
							type="button"
						>
							{shown.off ? <CloudOffIcon /> : <ComputerIcon />}
							<span className={styles.name}>{shown.name}</span>
							{shown.off ? <span className={styles.offline}>({t("offline")})</span> : null}
							<KeyboardArrowDownIcon />
						</button>
					),
				}}
			/>
		</span>
	);
}

/** `place` if it is a project, not Pi itself: the folders of Pi's own sessions have nothing in common. */
function useProject(place: WorkspaceId | undefined): WorkspaceId | undefined {
	const held = useWorkspace(place, INFO);
	return held.kind === "ready" && held.held.data.info.kind !== Pi.name ? place : undefined;
}

export const MachineSection: CardSection["component"] = ({ session, Section }) =>
	useShows("machine") ? <SessionPlace Section={Section} session={session} /> : null;

function SessionPlace({
	session,
	Section,
}: {
	readonly session: SessionId;
	readonly Section: ComponentType<SectionProps>;
}) {
	const where = useConversationLocation(session, undefined);
	const place = useSessionPlace(session);
	const agent = useSessionAgent(session, NOTHING);
	const configure = agent.kind === "ready" ? agent.held.can.configure : undefined;
	const action = useAction(configure);
	if (where.kind !== "ready" || where.chosen === null) return null;
	const { key, chosen } = where;
	const move = (choice: LocationChoice) => {
		if (configure === undefined || choice.kind !== "folder") return;
		return action.overlap((ctx) => configure.moveLocation({ conversation: key, location: choice.location }, ctx));
	};
	return (
		<RunOn
			at={{ kind: "folder", location: chosen }}
			from="session"
			onPick={configure === undefined ? undefined : move}
			place={place}
			section={{ Section, error: action.error }}
			session={session}
			workspace={session}
		/>
	);
}

const NOTHING = [] as const;

/** Pi Roam's own `LocationCommand`, once the page has it. */
export const ownLocationCommand = cell<ComponentType<LocationCommandProps> | undefined>(undefined);

/** Keeps Pi Roam's `LocationCommand` for the one that stands in its place, which draws it. */
export function KeepLocationCommand() {
	const now = useComponent(LocationCommand);
	useLayoutEffect(() => {
		if (now !== undefined && now !== StartLocationCommand) ownLocationCommand.set(now);
	}, [now]);
	return null;
}

/** The start screen hands its choice to `LocationCommand` alone: this one passes it on to the message box. */
export function StartLocationCommand(props: LocationCommandProps) {
	const Own = ownLocationCommand.use();
	return (
		<>
			{Own === undefined ? null : <Own {...props} />}
			{props.kind === "start" ? <TellStart {...props} /> : null}
		</>
	);
}

function TellStart({ workspace, value, onChange }: Extract<LocationCommandProps, { kind: "start" }>) {
	const nearest = useNearestDefaults(workspace);
	const preset = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	// Every control of the screen ends as a new `value`: a pick is one that isn't the defaults read again.
	const before = useRef(value);
	useLayoutEffect(() => {
		const was = before.current;
		before.current = value;
		if (was === value || (value !== null && chosenByPage.has(value))) return;
		if (choiceKey(was) === choiceKey(value) && value === preset) return;
		forgetStart(workspace);
	}, [workspace, value, preset]);
	useLayoutEffect(() => {
		put(starts, workspace, { value, onChange });
		return () => put(starts, workspace, undefined);
	}, [workspace, value, onChange]);
	return null;
}

export function StartRunOn({ workspace }: { readonly workspace: WorkspaceId }) {
	const start = starts.use().get(workspace);
	const run = startRuns.use().get(workspace);
	const hooks = useStartHooks();
	if (start === undefined) return null;
	const phase = run?.phase ?? IDLE;
	// The message is back in its box after a failure: to try again is to send it again.
	const again = () =>
		document
			.querySelector<HTMLButtonElement>(`[data-coding-start-composer="${workspace}"] [data-composer-send]`)
			?.click();
	const dismiss = () => put(startRuns, workspace, undefined);
	return (
		<>
			<RunOn at={start.value} from="start" onPick={start.onChange} place={workspace} workspace={workspace} />
			{hooks.length === 0 ? null : (
				<span className={styles.hooks} data-gd-start-phase={phase.kind}>
					{hooks.map(({ id, InlineControl }) => (
						<InlineControl
							key={id}
							location={start.value}
							onCancel={run?.cancel}
							onDismissError={dismiss}
							onLocationChange={start.onChange}
							onRetry={again}
							onWorkLocally={again}
							phase={phase}
							workspace={workspace}
						/>
					))}
				</span>
			)}
		</>
	);
}
const IDLE = { kind: "idle" } as const;
