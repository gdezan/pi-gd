// A project's folders, by machine: which one new sessions start in, what each has checked out, adding and removing.
import { Radio } from "@earendil-works/elanor-react";
import { type Context, lastName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChevronRightIcon,
	CloseIcon,
	CloudOffIcon,
	ComputerIcon,
	EditSquareIcon,
	ErrorLine,
	Menu,
	MoreHorizIcon,
	useAction,
	useMakeIn,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ContentCopyIcon } from "../icons.tsx";
import { messages } from "../messages.ts";
import { keyOf, type MachineSeen, useMachineList } from "../session-feeds.tsx";
import { CloneLine, CloneProblem, CloneSign, running, Said, saidOf, useProgress } from "./clone-body.tsx";
import type { Clone } from "./contract.ts";
import styles from "./folders.module.css";
import { Frame, useFolderPage, useShort } from "./frame.tsx";
import { useSmoothHeight } from "./motion.ts";
import { openAdd } from "./open.ts";
import panel from "./panel.module.css";
import { Act, cx, Path, Solid, Spinner } from "./parts.tsx";
import {
	type LookedAt,
	type ProjectFolder,
	type ProjectFolders,
	pending,
	useFolders,
	useFound,
	useLook,
	useNewSession,
} from "./use-folders.tsx";

/** How long a removal can be undone. */
const UNDO_MS = 6000;
/** After a menu gave the focus back. */
const FOCUS_MS = 180;

export function FoldersDialog({
	place,
	opener,
	onClose,
}: {
	readonly place: WorkspaceId;
	readonly opener: HTMLElement | null;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const folders = useFolders(place);
	const page = useFolderPage(place);
	return (
		<Frame hidden={page.choosing} onClose={onClose} opener={opener} title={t("foldersOf", folders?.name ?? "")}>
			{(close) => (
				<>
					{folders?.feeds}
					{folders === undefined ? (
						<div className={panel.body}>
							<Spinner />
						</div>
					) : (
						<Folders choose={page.choose} close={close} folders={folders} />
					)}
				</>
			)}
		</Frame>
	);
}

type Removed = Location & { readonly path: string };

function Folders({
	folders,
	choose,
	close,
}: {
	readonly folders: ProjectFolders;
	readonly choose: ReturnType<typeof useFolderPage>["choose"];
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const { place, calls, own, all, removed, clones } = folders;
	const machines = useMachineList(place) ?? [];
	const { found, remote } = useFound(folders);
	const looked = useLook(folders, [...all, ...removed]);
	const action = useAction(calls);
	const setDefault = useSetDefault(place);
	const newSession = useNewSession(place);
	const body = useRef<HTMLDivElement>(null);
	const [undo, setUndo] = useState<Removed>();
	const undoButton = useRef<HTMLButtonElement>(null);
	// The row whose menu takes the focus back once it is there again.
	const [back, setBack] = useState<string>();

	const copying = clones.filter(pending);
	const busy = new Set(copying.map(keyOf));
	const groups = machines
		.map((machine) => {
			const on = (each: Location) => each.machine === machine.id;
			const listed = all.filter((each) => on(each) && !busy.has(keyOf(each)));
			const under = copying.filter(on);
			const taken = new Set([...listed, ...under].map(keyOf));
			// A folder taken off is shown as found again, while it is still there.
			const gone = removed.flatMap((each) => {
				const is = looked.get(keyOf(each));
				return on(each) && is?.exists === true ? [{ ...each, branch: is.branch }] : [];
			});
			const seen = [...found.filter(on), ...gone].filter(
				(each, at, list) => !taken.has(keyOf(each)) && list.findIndex((o) => keyOf(o) === keyOf(each)) === at,
			);
			return { machine, listed, under, seen };
		})
		.filter(({ listed, under, seen }) => listed.length + under.length + seen.length > 0);
	useSmoothHeight(body, groups.map((each) => `${each.listed.length},${each.under.length},${each.seen.length}`).join());

	const lacking = machines.find(
		(each) => each.usable && !each.off && ![...all, ...copying].some(({ machine }) => machine === each.id),
	);

	useEffect(() => {
		if (undo === undefined) return;
		// The removed row took the focus with it; the dialog places it elsewhere first.
		const focus = setTimeout(() => undoButton.current?.focus(), FOCUS_MS);
		const timer = setTimeout(() => setUndo(undefined), UNDO_MS);
		return () => {
			clearTimeout(focus);
			clearTimeout(timer);
		};
	}, [undo]);
	const restored = back !== undefined && all.some((each) => keyOf(each) === back);
	useEffect(() => {
		if (!restored) return;
		body.current?.querySelector<HTMLElement>(`[data-gd-folder="${CSS.escape(back!)}"] [aria-haspopup]`)?.focus();
		setBack(undefined);
	}, [restored, back]);

	const remove = async (at: Location, path: string) => {
		if (calls === undefined) return;
		const done = await action.run(async (ctx) => {
			await calls.remove({ machine: at.machine, folder: at.folder }, ctx);
			for (const clone of clones)
				if (clone.machine === at.machine && clone.saved === at.folder && !running(clone))
					await calls.dismiss({ id: clone.id }, ctx);
		});
		if (done.kind === "done") setUndo({ machine: at.machine, folder: at.folder, path });
	};
	const add = (at: Location) => {
		if (calls !== undefined) void action.overlap((ctx) => calls.add({ machine: at.machine, folder: at.folder }, ctx));
	};

	const value = own === undefined ? "" : keyOf(own);
	return (
		<>
			<div className={panel.body} ref={body}>
				<Radio.Group
					aria-label={t("startHere")}
					onValueChange={(next) => {
						const at = all.find((each) => keyOf(each) === next);
						if (at === undefined || setDefault === undefined) return;
						void action.overlap(async (ctx) => {
							// The default may be listed only as such: saved first, while it still is one, it stays also with its
							// machine off. A missing one can't be.
							if (own !== undefined && looked.get(keyOf(own))?.exists !== false)
								await calls?.add({ machine: own.machine, folder: own.folder }, ctx);
							await setDefault({ machine: at.machine, folder: at.folder }, ctx);
						});
					}}
					readOnly={setDefault === undefined}
					value={value}
				>
					{groups.map(({ machine, listed, under, seen }) => (
						<Group
							key={machine.id}
							machine={machine}
							place={place}
							rows={(short) => (
								<>
									{listed.map((folder) => (
										<SavedRow
											changes={looked.get(keyOf(folder))}
											clone={clones.find(
												(each) =>
													each.machine === folder.machine &&
													each.saved === folder.folder &&
													(running(each) || each.failed.length > 0),
											)}
											folder={folder}
											folders={folders}
											key={keyOf(folder)}
											machine={machine}
											onNewSession={
												newSession &&
												(() => {
													close();
													newSession(folder);
												})
											}
											onRemove={calls && (() => void remove(folder, short(folder.folder)))}
											path={short(folder.folder)}
										/>
									))}
									{under.map((clone) => (
										<CloneRow
											clone={clone}
											folders={folders}
											key={clone.id}
											machine={machine}
											path={short(clone.folder)}
										/>
									))}
									{seen.map((folder) => (
										<div className={styles.folderRow} data-gd-folder={keyOf(folder)} key={keyOf(folder)}>
											<span className={styles.sign} />
											<span className={styles.about}>
												<Path path={short(folder.folder)} />
												{folder.branch === "" ? null : (
													<span className={styles.state}>
														<span className={styles.branch} title={folder.branch}>
															{folder.branch}
														</span>
													</span>
												)}
											</span>
											<span className={styles.quiet}>{t("notAdded")}</span>
											{calls === undefined ? null : (
												<Act onClick={() => add(folder)} outlined>
													{t("add")}
												</Act>
											)}
										</div>
									))}
								</>
							)}
						/>
					))}
				</Radio.Group>
				<ErrorLine text={action.error} />
				{/* Said at the start, a second attempt and the end. */}
				<Said
					text={clones
						.map((clone) =>
							saidOf(t, clone, folders.name, machines.find((each) => each.id === clone.machine)?.name ?? ""),
						)
						.join(". ")}
				/>
			</div>
			<footer className={cx(panel.foot, styles.foot)} data-says="">
				{undo === undefined ? (
					<span className={panel.footText}>{t("startHere")}</span>
				) : (
					<output className={cx(panel.footText, styles.undo)}>
						<span title={undo.folder}>{t("removedFolder", undo.path)}</span>
						<Act
							onClick={() => {
								add(undo);
								setBack(keyOf(undo));
								setUndo(undefined);
							}}
							ref={undoButton}
						>
							{t("undo")}
						</Act>
					</output>
				)}
				<span className={styles.footActs}>
					{choose === undefined || calls === undefined ? null : (
						<Menu.Root>
							<Menu.Trigger render={<Act />}>{t("addFolder")}</Menu.Trigger>
							<Menu.Portal>
								<Menu.Positioner align="end" sideOffset={4}>
									<Menu.Popup className={panel.menu}>
										{machines
											.filter((each) => each.usable)
											.map((machine) => (
												<Menu.Item
													disabled={machine.off}
													icon={machine.off ? <CloudOffIcon /> : <ComputerIcon />}
													key={machine.id}
													onClick={() => choose(machine, lastName(own?.folder ?? ""), add)}
												>
													{machine.off ? `${machine.name} · ${t("offline")}` : machine.name}
												</Menu.Item>
											))}
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					)}
					{remote === true && lacking !== undefined && calls !== undefined ? (
						<Solid onClick={() => openAdd({ place, from: "folders", asked: null })}>{t("addMachine")}</Solid>
					) : null}
				</span>
			</footer>
		</>
	);
}

/** Writes the project's default folder where Pi Roam keeps it, its session defaults; `undefined` for who may not. */
function useSetDefault(place: WorkspaceId) {
	const nearest = useNearestDefaults(place);
	const ready = nearest.kind === "ready" ? nearest : undefined;
	const own = ready?.home === place ? ready.thing : undefined;
	const hold = useThing(SessionDefaultsKind, place, own, NONE);
	const edit = hold.kind === "ready" ? hold.held.can.edit : undefined;
	const makeIn = useMakeIn();
	const inherited = ready !== undefined && own === undefined ? ready.defaults : undefined;
	if (edit === undefined && inherited === undefined) return undefined;
	return async (at: Location, ctx: Context) => {
		const location = { kind: "folder", location: at } as const;
		if (edit !== undefined) await edit.setFields({ location }, ctx);
		else
			await makeIn(
				place,
				SessionDefaultsKind,
				{ name: "Session defaults", input: { defaults: { ...inherited!, location } } },
				ctx,
			);
	};
}
const NONE = [] as const;

function Group({
	machine,
	place,
	rows,
}: {
	readonly machine: MachineSeen;
	readonly place: WorkspaceId;
	readonly rows: (short: (folder: string) => string) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const short = useShort(place, machine.id);
	return (
		<section className={styles.group}>
			<h3 className={styles.groupName}>
				{machine.off ? <CloudOffIcon /> : <ComputerIcon />}
				{machine.off ? `${machine.name} · ${t("offline")}` : machine.name}
			</h3>
			{rows(short)}
		</section>
	);
}

/** Git's words and what can be done about a clone, under its row. */
function Under({
	open,
	clone,
	machine,
	children,
}: {
	readonly open: boolean;
	readonly clone: Clone;
	readonly machine: MachineSeen;
	readonly children: ReactNode;
}) {
	return (
		<div className={panel.folded} data-open={open ? "" : undefined}>
			<div inert={!open}>
				<div className={styles.underRow}>
					<CloneProblem clone={clone} machine={machine.name} />
					<div className={styles.acts}>{children}</div>
				</div>
			</div>
		</div>
	);
}

function RowMenu({ path, children }: { readonly path: string; readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<Menu.Root>
			<Menu.Trigger render={<button aria-label={t("folderActions", path)} className={styles.more} type="button" />}>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup className={panel.menu}>{children}</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function CopyPath({ folder }: { readonly folder: string }) {
	const { t } = useMessages(messages);
	return (
		<Menu.Item icon={<ContentCopyIcon />} onClick={() => void navigator.clipboard?.writeText(folder)}>
			{t("copyPath")}
		</Menu.Item>
	);
}

function Fold({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
	return (
		<button aria-expanded={open} className={panel.fold} onClick={onToggle} type="button">
			{children}
			<ChevronRightIcon />
		</button>
	);
}

function SavedRow({
	folder,
	folders,
	machine,
	path,
	changes,
	clone,
	onRemove,
	onNewSession,
}: {
	readonly folder: ProjectFolder;
	readonly folders: ProjectFolders;
	readonly machine: MachineSeen;
	readonly path: string;
	readonly changes: LookedAt | undefined;
	/** A copy of the files that failed, under way or with some that still fail. */
	readonly clone: Clone | undefined;
	readonly onRemove: (() => void) | undefined;
	readonly onNewSession: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const { calls } = folders;
	const action = useAction(calls);
	const [open, setOpen] = useState(false);
	const missing = changes?.exists === false;
	const again = clone !== undefined && running(clone);
	const failed = clone !== undefined && !running(clone);
	const branch = changes?.branch || folder.branch;
	return (
		<div>
			<div
				className={styles.folderRow}
				data-gd-folder={keyOf(folder)}
				data-off={machine.off || missing ? "" : undefined}
			>
				<Radio.Root
					aria-label={t("startIn", path, machine.name)}
					className={styles.radio}
					disabled={missing || machine.off}
					value={keyOf(folder)}
				>
					<Radio.Indicator />
				</Radio.Root>
				<span className={styles.about}>
					<Path path={path} />
					{missing ? (
						<span className={cx(styles.quiet, styles.warm)}>{t("folderMissing")}</span>
					) : branch === "" ? null : (
						<span className={styles.state}>
							<span className={styles.branch} title={branch}>
								{branch}
							</span>
							{changes !== undefined && changes.changed > 0 && !machine.off ? (
								<span className={styles.quiet}>{t("filesChanged", changes.changed)}</span>
							) : null}
						</span>
					)}
				</span>
				{again ? <CloneLine clone={clone} label={t("copyingTo", machine.name)} /> : null}
				{failed ? (
					<Fold onToggle={() => setOpen(!open)} open={open}>
						<span className={styles.warm}>{t("rowCopyFailed", machine.name)}</span>
					</Fold>
				) : null}
				{folder.isDefault ? <span className={styles.quiet}>{t("isDefault")}</span> : null}
				<RowMenu path={path}>
					{onNewSession === undefined || machine.off || missing ? null : (
						<Menu.Item icon={<EditSquareIcon />} onClick={onNewSession}>
							{t("sessionHere")}
						</Menu.Item>
					)}
					<CopyPath folder={folder.folder} />
					{onRemove === undefined ? null : (
						<>
							<Menu.Separator />
							<Menu.Item disabled={folder.isDefault} icon={<CloseIcon />} onClick={onRemove}>
								{folder.isDefault ? (
									<span className={styles.twoLines}>
										{t("removeFromProject")}
										<small>{t("keepDefault")}</small>
									</span>
								) : (
									t("removeFromProject")
								)}
							</Menu.Item>
						</>
					)}
				</RowMenu>
			</div>
			{clone === undefined ? null : (
				<Under clone={clone} machine={machine} open={open && failed}>
					{calls === undefined ? null : (
						<>
							<Act onClick={() => void action.run((ctx) => calls.dismiss({ id: clone.id }, ctx))}>
								{t("dismiss")}
							</Act>
							<Act
								disabled={machine.off}
								main
								onClick={() => void action.run((ctx) => calls.rerun({ id: clone.id }, ctx))}
							>
								{t("tryAgain")}
							</Act>
						</>
					)}
					<ErrorLine text={action.error} />
				</Under>
			)}
		</div>
	);
}

/** A clone on its way: in the list, but no folder yet. */
function CloneRow({
	clone,
	folders,
	machine,
	path,
}: {
	readonly clone: Clone;
	readonly folders: ProjectFolders;
	readonly machine: MachineSeen;
	readonly path: string;
}) {
	const { t } = useMessages(messages);
	const { calls } = folders;
	const action = useAction(calls);
	const [open, setOpen] = useState(false);
	const progress = useProgress(clone);
	const under = running(clone);
	// Cancel goes with the run: Retry takes its focus.
	const cancelled = useRef(false);
	const retry = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (clone.state === "cancelled" && cancelled.current) retry.current?.focus();
	}, [clone.state]);
	const act = (method: "cancel" | "rerun" | "dismiss") =>
		void action.run(async (ctx) => {
			await calls![method]({ id: clone.id }, ctx);
		});
	const remove = (
		<Menu.Item icon={<CloseIcon />} onClick={() => act("dismiss")}>
			{t("removeFromProject")}
		</Menu.Item>
	);
	return (
		<div>
			<div className={styles.folderRow} data-gd-clone={clone.state} data-gd-folder={keyOf(clone)}>
				<span className={styles.sign}>
					<CloneSign clone={clone} />
				</span>
				<span className={styles.about}>
					<Path path={path} />
				</span>
				{under ? (
					<>
						<CloneLine clone={clone} label={t("cloningTo", folders.name, machine.name)} />
						{progress.copying || calls === undefined ? null : (
							<Act
								aria-disabled={clone.state === "cancelling"}
								onClick={() => {
									cancelled.current = true;
									if (clone.state === "running") act("cancel");
								}}
							>
								{t("cancel")}
							</Act>
						)}
					</>
				) : clone.state === "cancelled" ? (
					<>
						<span className={styles.quiet}>{t("cloneCancelled")}</span>
						{calls === undefined ? null : (
							<Act disabled={machine.off} onClick={() => act("rerun")} ref={retry}>
								{t("retry")}
							</Act>
						)}
					</>
				) : (
					<Fold onToggle={() => setOpen(!open)} open={open}>
						{t("cloneFailed")}
					</Fold>
				)}
				{under || calls === undefined ? null : (
					<RowMenu path={path}>
						<CopyPath folder={clone.folder} />
						<Menu.Separator />
						{remove}
					</RowMenu>
				)}
			</div>
			{clone.state !== "failed" ? null : (
				<Under clone={clone} machine={machine} open={open}>
					{calls === undefined ? null : (
						<>
							<Act onClick={() => act("dismiss")}>{t("removeFromProject")}</Act>
							<Act disabled={machine.off} main onClick={() => act("rerun")}>
								{t("retry")}
							</Act>
						</>
					)}
				</Under>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}
