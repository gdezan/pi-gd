// Which machine a session runs on, after T3 Code's "Run on": a button in the message box, and the same menu on a
// project's +. A folder of the project is one press; on a machine without one, the menu brings the project there.
import { lastName, Pi, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckIcon,
	ChevronRightIcon,
	CloudOffIcon,
	type CommandResult,
	ComputerIcon,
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
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { cell, put } from "./cell.ts";
import { FolderPage } from "./folder-page.tsx";
import { ClonePopup, CloneSign, useProgress } from "./folders/clone-body.tsx";
import { byClone, forgetStart, starts, watchStart } from "./folders/clone-notice.tsx";
import type { Clone } from "./folders/contract.ts";
import folderStyles from "./folders/folders.module.css";
import { useShort } from "./folders/frame.tsx";
import { openAdd, openFolders } from "./folders/open.ts";
import { Spinner } from "./folders/parts.tsx";
import { type ProjectFolders, pending, useFolders, useFound, useKeep, useLook } from "./folders/use-folders.tsx";
import { useCheckoutWords } from "./machine-words.tsx";
import { messages } from "./messages.ts";
import { Tip } from "./rail-controls.tsx";
import styles from "./run-on.module.css";
import { checkouts, keyOf, type MachineSeen, useMachineList } from "./session-feeds.tsx";
import { useSessionPlace } from "./session-name.tsx";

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
	/** A session's message box, the start screen's, or a project's +. */
	readonly from: "session" | "start" | "new";
	/** The session that asks for a clone. */
	readonly session?: SessionId | undefined;
	/** What a machine's folders are read through outside a project. */
	readonly workspace?: WorkspaceId | undefined;
	readonly onOther?: (() => void) | undefined;
};

type Menus = Picks & {
	readonly popup: Popup;
	readonly anchor: RefObject<HTMLButtonElement | null>;
	readonly trigger: ReactElement;
	readonly title: string;
};

export function RunOnMenu({
	onOpen,
	...menu
}: Omit<Menus, "popup" | "anchor"> & { readonly onOpen?: (() => void) | undefined }) {
	const own = usePopup();
	const anchor = useRef<HTMLButtonElement>(null);
	const popup = {
		...own,
		onOpenChange: (open: boolean) => {
			if (open) onOpen?.();
			own.onOpenChange(open);
		},
	};
	const props = { ...menu, popup, anchor };
	return menu.place === undefined ? <PlainMenu {...props} /> : <ProjectMenu {...props} place={menu.place} />;
}

function Shell({
	popup,
	anchor,
	trigger,
	title,
	from,
	onOther,
	manage,
	children,
}: Menus & { readonly manage?: (() => void) | undefined; readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	const other = from === "new" ? undefined : onOther;
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger ref={anchor} render={trigger} />
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={6}>
					<Menu.Popup className={styles.menu} data-gd-run-on-menu="">
						<Menu.Group>
							<Menu.GroupLabel className={styles.title}>{title}</Menu.GroupLabel>
							{children}
						</Menu.Group>
						{other === undefined && manage === undefined ? null : <Menu.Separator />}
						{other === undefined ? null : (
							<Menu.Item data-gd-run-on-other="" icon={<FolderOpenIcon />} onClick={other}>
								{t("otherFolder")}
							</Menu.Item>
						)}
						{manage === undefined ? null : (
							<Menu.Item data-gd-run-on-manage="" icon={<SettingsIcon />} onClick={manage}>
								{t("manage")}
							</Menu.Item>
						)}
						{from === "session" ? <p className={styles.note}>{t("filesStay")}</p> : null}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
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
				if (machine.off) return <OffRow key={machine.id} machine={machine} />;
				if (chosen?.machine === machine.id)
					return (
						<Row
							end={<Chosen />}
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
						end={isChosen ? <Chosen /> : null}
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
	const { place, machines, at, from, anchor } = props;
	const folders = useFolders(place);
	// The search for copies starts as the project is first shown, so that the menu opens with its answer.
	const search = useFound(folders);
	const keep = useKeep(folders);
	// The clone whose row was pressed: its popover hangs where the menu did.
	const [clone, setClone] = useState<string>();
	const popover = usePopup();
	const shown = folders?.clones.find((each) => keyOf(each) === clone && pending(each));
	const open = shown !== undefined && popover.open;
	const show = (key: string) => {
		setClone(key);
		popover.onOpenChange(true);
	};
	useEffect(() => {
		const button = anchor.current;
		if (!open || button === null) return;
		// The + shows only while its line is pointed at or a popup of it is open.
		button.dataset.popupOpen = "";
		return () => {
			delete button.dataset.popupOpen;
		};
	}, [open, anchor]);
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
	const listed = new Set([...(folders?.all ?? []), ...(folders?.clones.filter(pending) ?? [])].map(keyOf));
	return (
		<>
			<Shell {...props} manage={listed.size < 2 ? undefined : () => openFolders(place)} onOther={onOther}>
				{folders === undefined ? null : (
					<FolderRows {...props} folders={folders} onClone={show} onPick={pick} search={search} />
				)}
			</Shell>
			{from === "new"
				? null
				: machines.map((machine) =>
						machine.off ? null : <Home key={machine.id} machine={machine} place={place} />,
					)}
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
				if (machine.off) return <OffRow key={machine.id} machine={machine} />;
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
							end={<Chosen />}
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
						icon={<ComputerIcon />}
						key={machine.id}
						machine={machine}
						onClick={() => (only ? choose(machine) : add(machine))}
						says={t(only ? "chooseFolder" : "addHere")}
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
			disabled={missing}
			end={chosen ? <Chosen /> : found ? <span className={folderStyles.tag}>{t("foundTag")}</span> : null}
			icon={<ComputerIcon />}
			machine={machine}
			onClick={onPick}
			path={short(at.folder)}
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
	const progress = useProgress(clone);
	const says =
		clone.state === "failed" ? t("cloneFailed") : clone.state === "cancelled" ? t("cloneCancelled") : progress.brief;
	return (
		<Row
			end={<ChevronRightIcon className={folderStyles.opens} />}
			icon={<CloneSign clone={clone} />}
			machine={machine}
			onClick={onClick}
			opens
			says={says}
		/>
	);
}

const Chosen = () => <CheckIcon className={styles.chosen} data-gd-run-on-chosen="" />;

function OffRow({ machine }: { readonly machine: MachineSeen }) {
	const { t } = useMessages(messages);
	return <Row disabled icon={<CloudOffIcon />} machine={machine} says={t("offline")} />;
}

/** The machine over what a press on it uses or does. A path loses its start and a branch its end. */
function Row({
	machine,
	icon,
	says,
	path,
	tail,
	missing,
	tip,
	end,
	disabled,
	opens,
	onClick,
}: {
	readonly machine: MachineSeen;
	readonly icon: ReactNode;
	readonly says?: string;
	readonly path?: string;
	readonly tail?: string | undefined;
	/** The tail says that the folder is gone: it is never cut short. */
	readonly missing?: boolean | undefined;
	readonly tip?: string;
	readonly end?: ReactNode;
	readonly disabled?: boolean | undefined;
	readonly opens?: boolean;
	readonly onClick?: () => void;
}) {
	return (
		<Menu.Item
			aria-haspopup={opens ? "dialog" : undefined}
			data-gd-run-on-machine={machine.id}
			disabled={disabled ?? false}
			icon={icon}
			onClick={onClick}
			title={tip}
		>
			<span className={styles.item}>
				<span className={styles.words} data-gd-run-on-words="">
					<span>{machine.name}</span>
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
			</span>
		</Menu.Item>
	);
}

/** The machine by name in the message box. Not shown while there is only the machine Pi runs on. */
function RunOnButton({
	workspace,
	place,
	at,
	onPick,
	from,
	session,
	error,
}: {
	readonly workspace: WorkspaceId;
	readonly place: WorkspaceId | undefined;
	readonly at: LocationChoiceOrNull;
	/** None for a reader who may not move the session. */
	readonly onPick: Picks["onPick"] | undefined;
	readonly from: Picks["from"];
	readonly session?: SessionId;
	readonly error?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const all = useMachineList(workspace);
	const project = useProject(place);
	const commandMenu = useRegistry(CommandMenu);
	const button = useRef<HTMLButtonElement>(null);
	// Pi Roam's own page, which knows the folder the session works in and the way back to the project's. An open menu
	// hides the commands of what is under it, so this one is found as the menu opens.
	const [change, setChange] = useState<HandledCommand>();
	const findChange = () => setChange(commandsAt(button.current).find(({ command }) => command === CHANGE_LOCATION));
	const device = all?.find(({ here }) => here)?.id;
	const choice = at ?? (device === undefined ? undefined : ({ kind: "scratch", machine: device } as const));
	const machine = choice?.kind === "folder" ? choice.location.machine : choice?.machine;
	const shown = all?.find(({ id }) => id === machine);
	const usable = all?.filter((each) => each.usable) ?? [];
	if (shown === undefined || (shown.here && usable.length < 2)) return null;
	const folder = choice?.kind === "folder" ? choice.location.folder : t("newScratch");
	const face = (
		<>
			{shown.off ? <CloudOffIcon /> : <ComputerIcon />}
			<span className={styles.name}>{shown.name}</span>
		</>
	);
	const tip = t("runsOn", shown.off ? t("nameOffline", shown.name) : shown.name, folder);
	if (onPick === undefined)
		return (
			<Tip side="top" text={tip}>
				<span className={styles.button} data-gd-run-on={shown.id}>
					{face}
				</span>
			</Tip>
		);
	return (
		<>
			<RunOnMenu
				at={choice}
				from={from}
				machines={usable}
				onOpen={findChange}
				onOther={change && (() => runCommand(CHANGE_LOCATION, () => change.handler.run(undefined), commandMenu))}
				onPick={onPick}
				place={project}
				session={session}
				title={t("runOn")}
				workspace={workspace}
				trigger={
					<button
						aria-label={`${t("runOn")}: ${tip}`}
						className={styles.button}
						data-gd-run-on={shown.id}
						ref={button}
						title={tip}
						type="button"
					>
						{face}
						<KeyboardArrowDownIcon />
					</button>
				}
			/>
			<ErrorLine text={error} />
		</>
	);
}

/** `place` if it is a project, not Pi itself: the folders of Pi's own sessions have nothing in common. */
function useProject(place: WorkspaceId | undefined): WorkspaceId | undefined {
	const held = useWorkspace(place, INFO);
	return held.kind === "ready" && held.held.data.info.kind !== Pi.name ? place : undefined;
}

export function SessionRunOn({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey | undefined;
}) {
	const where = useConversationLocation(session, conversation);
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
		<RunOnButton
			at={{ kind: "folder", location: chosen }}
			error={action.error}
			from="session"
			onPick={configure === undefined ? undefined : move}
			place={place}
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

const choiceKey = (choice: LocationChoiceOrNull) =>
	choice === null ? "" : choice.kind === "folder" ? keyOf(choice.location) : choice.machine;

function TellStart({ workspace, value, onChange }: Extract<LocationCommandProps, { kind: "start" }>) {
	const nearest = useNearestDefaults(workspace);
	const preset = nearest.kind === "ready" ? nearest.defaults?.location : undefined;
	// Every control of the screen ends as a new `value`: a pick is one that isn't the defaults read again.
	const before = useRef(value);
	useLayoutEffect(() => {
		const was = before.current;
		before.current = value;
		if (was === value || byClone(value) || (choiceKey(was) === choiceKey(value) && value === preset)) return;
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
	return start === undefined ? null : (
		<RunOnButton at={start.value} from="start" onPick={start.onChange} place={workspace} workspace={workspace} />
	);
}
