// Where a new session works, after T3 Code's workspace picker: the words after "on <machine>" in gd-ui's start line, and
// what a send does about them before it goes.
import { Button, IconButton, SearchableDropdown, Switch } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	AddIcon,
	CheckIcon,
	CloseIcon,
	ComputerIcon,
	KeyboardArrowDownIcon,
	Menu,
	slotOf,
	useAction,
	useErrorText,
	useHost,
	useMessages,
	usePageSlot,
	usePopup,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { type ComponentProps, useEffect, useEffectEvent } from "react";
import type { BeforeSend, StartWorkspaceHook } from "../../gd-ui/contract.web.ts";
import { messages } from "../messages.ts";
import { Spinner } from "../parts.tsx";
import type { BranchChoice, RepoBranches, WorktreeRecord, WorktreeSettings } from "./contract.ts";
import { BranchChip, BranchPointIcon, ForkRightIcon, MergeIcon, TreeFacts } from "./parts.tsx";
import {
	findManaged,
	folderChoice,
	type HeldWorktrees,
	type Managed,
	page,
	useListing,
	useManaged,
	useManagedWorktree,
	useRecords,
	useShortPath,
	useWorktreeSettings,
	useWorktreesAt,
	worktreeChoice,
} from "./state.tsx";
import styles from "./worktrees.module.css";

type Choice = {
	/** Unset until the person picks: the settings' default. */
	readonly mode?: "local" | "new" | "existing";
	readonly baseBranch?: string;
	readonly fromOrigin?: boolean;
	readonly worktreeId?: string;
	/** The repository it was picked in, by `sourceKey`: it holds for that one only. */
	readonly repo?: string;
};

const Choices = page.pageSlot<Choice>("start-choice", { initial: {} });
/** The branches of the folder a new worktree would be made from, by `repoKey`. */
const Repos = page.pageSlot<RepoBranches | undefined>("repo-branches", { initial: undefined });

const repoKey = (at: Location) => `${at.machine}\n${at.folder}`;
const sourceKey = (source: Location, repo: RepoBranches) => `${source.machine}\n${repo.repoRoot}`;

/** The worktrees made from the repository of `source`. */
const treesOf = (worktrees: readonly WorktreeRecord[], source: Location, repo: RepoBranches) =>
	worktrees.filter(({ machine, repoRoot }) => machine === source.machine && repoRoot === repo.repoRoot);

/** The checkout a worktree is made from: the folder itself, or the main checkout of the worktree it is. */
const sourceOf = (at: Location, managed: Managed | undefined): Location =>
	managed === undefined ? at : { machine: at.machine, folder: managed.record.repoRoot };

const modeOf = (choice: Choice, managed: Managed | undefined, settings: WorktreeSettings) =>
	choice.mode ?? (managed !== undefined ? "existing" : settings.defaultMode === "worktree" ? "new" : "local");

function baseOf(choice: Choice, repo: RepoBranches) {
	const base = choice.baseBranch ?? (repo.defaultBranch || repo.currentBranch);
	const branch = repo.branches.find(({ name }) => name === base);
	const fromOrigin = branch?.hasRemote === true && (!branch.hasLocal || (choice.fromOrigin ?? true));
	return { base, branch, fromOrigin };
}

/** Read again each time the line shows the folder: branches move under it. */
function useRepo(held: HeldWorktrees | undefined, at: Location | undefined): RepoBranches | undefined {
	const key = at === undefined ? "" : repoKey(at);
	const [repo, setRepo] = usePageSlot(Repos, key);
	const read = held?.can.read;
	const action = useAction(held);
	const look = useEffectEvent(() => {
		if (read === undefined || at === undefined) return;
		void action
			.overlap((ctx) => read.branches({ location: at }, ctx))
			.then((result) => {
				if (result.kind === "done") setRepo(result.value);
			});
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the folder.
	useEffect(() => look(), [key, read === undefined]);
	return at === undefined ? undefined : repo;
}

type InlineProps = ComponentProps<StartWorkspaceHook["InlineControl"]>;

function InlineControl(props: InlineProps) {
	const { workspace, location, phase } = props;
	const [, setChoice] = usePageSlot(Choices, workspace);
	// A pick holds for this start screen.
	useEffect(() => () => setChoice({}), [setChoice]);
	if (phase.kind === "creating") return <Creating {...props} step={phase.step} />;
	if (phase.kind === "error") return <Failed {...props} detail={phase.detail} message={phase.message} />;
	return location?.kind === "folder" ? <Phrase {...props} at={location.location} /> : null;
}

function Creating({ step, onCancel }: InlineProps & { readonly step: string }) {
	const { t } = useMessages(messages);
	return (
		<span className={styles.says} data-git-start="creating">
			<span className={styles.saysRow}>
				<Spinner />
				<output>
					<strong>{step}</strong>
				</output>
				<Button
					className={styles.button}
					data-git-start-cancel=""
					density="compact"
					hierarchy="tertiary"
					onClick={onCancel}
				>
					{t("cancel")}
				</Button>
			</span>
		</span>
	);
}

function Failed({
	message,
	detail,
	workspace,
	location,
	onLocationChange,
	onRetry,
	onWorkLocally,
	onDismissError,
}: InlineProps & { readonly message: string; readonly detail: string | undefined }) {
	const { t } = useMessages(messages);
	const [, setChoice] = usePageSlot(Choices, workspace);
	const managed = useManaged(location?.kind === "folder" ? location.location : undefined);
	const locally = () => {
		setChoice({ mode: "local" });
		if (managed !== undefined && location?.kind === "folder")
			onLocationChange(folderChoice(sourceOf(location.location, managed)));
		onWorkLocally?.();
	};
	return (
		<span className={styles.says} data-git-start="error" role="alert">
			<span className={styles.saysRow}>
				<WarningIcon />
				<span>{message}</span>
				<Button
					className={styles.button}
					data-git-start-retry=""
					density="compact"
					hierarchy="secondary"
					onClick={onRetry}
				>
					{t("retry")}
				</Button>
				<Button
					className={styles.button}
					data-git-start-locally=""
					density="compact"
					hierarchy="tertiary"
					onClick={locally}
				>
					{t("workLocally")}
				</Button>
				<IconButton
					aria-label={t("backToChoices")}
					className={styles.icon}
					data-git-start-dismiss=""
					hierarchy="tertiary"
					onClick={onDismissError}
					title={t("backToChoices")}
				>
					<CloseIcon />
				</IconButton>
			</span>
			{detail === undefined ? null : <span className={styles.why}>{detail}</span>}
			<span className={styles.tell}>{t("keptHint")}</span>
		</span>
	);
}

/** "in checkout", "in new worktree from origin/main", or "in <branch>". Nothing outside a git repository. */
function Phrase({ workspace, at, onLocationChange }: InlineProps & { readonly at: Location }) {
	const { t } = useMessages(messages);
	const held = useWorktreesAt(workspace);
	const all = held?.data.worktrees;
	const managed = useManaged(at);
	const source = sourceOf(at, managed);
	const repo = useRepo(held, source);
	const settings = useWorktreeSettings(workspace);
	const [choice, setChoice] = usePageSlot(Choices, workspace);
	const popup = usePopup();
	const mode = modeOf(choice, managed, settings);
	const id = choice.mode === "existing" ? choice.worktreeId : managed?.record.id;
	const listing = useListing(
		popup.open || (mode === "existing" && id !== undefined) ? workspace : undefined,
		popup.open ? undefined : id,
	);
	const short = useShortPath(workspace, source.machine);
	const picking = repo === undefined ? undefined : sourceKey(source, repo);
	useEffect(() => {
		if (picking !== undefined)
			setChoice((before) => (before.repo === undefined || before.repo === picking ? before : {}));
	}, [picking, setChoice]);
	if (repo === undefined || !repo.isGitRepo || held === undefined || all === undefined) return null;

	const trees = treesOf(all, source, repo);
	const tree = mode === "existing" ? trees.find((each) => each.id === id) : undefined;
	const pick = (change: Choice) => setChoice((before) => ({ ...before, ...change, repo: sourceKey(source, repo) }));
	const info = (record: WorktreeRecord) => listing.infos?.find((each) => each.record.id === record.id);
	const { base, fromOrigin } = baseOf(choice, repo);
	const from = fromOrigin ? `origin/${base}` : base;
	const word =
		mode === "new" ? t("newWorktreeWord") : mode === "existing" && tree !== undefined ? tree.branch : t("checkout");
	const local = () => {
		pick({ mode: "local" });
		if (managed !== undefined) onLocationChange(folderChoice(source));
	};
	const tick = (chosen: boolean) => <span className={styles.tick}>{chosen ? <CheckIcon /> : null}</span>;
	return (
		<span className={styles.where} data-git-start={mode}>
			<span className={styles.joins}>{t("startIn")}</span>
			<Menu.Root popup={popup}>
				<Menu.Trigger
					render={
						<button
							aria-label={`${t("whereTitle")}: ${word}`}
							className={styles.word}
							data-git-start-where=""
							type="button"
						>
							<span className={styles.wordText}>{word}</span>
							<KeyboardArrowDownIcon />
						</button>
					}
				/>
				<Menu.Portal>
					<Menu.Positioner align="center" sideOffset={6}>
						<Menu.Popup className={styles.popup} data-git-start-menu="">
							<Menu.Group>
								<Menu.GroupLabel className={styles.title}>{t("whereTitle")}</Menu.GroupLabel>
								<Menu.Item data-git-start-local="" icon={<ComputerIcon />} onClick={local}>
									<span className={styles.item}>
										<span className={styles.words}>
											<span>{t("currentCheckout")}</span>
											<span className={styles.sub}>{short(source.folder)}</span>
										</span>
										<span className={styles.end}>
											<span>
												{repo.currentBranch || t("noBranch")}
												{" · "}
												{repo.dirty ? <span className={styles.warm}>{t("changedFiles")}</span> : t("clean")}
											</span>
											{tick(mode === "local")}
										</span>
									</span>
								</Menu.Item>
								{held.can.use === undefined ? null : (
									<Menu.Item data-git-start-new="" icon={<AddIcon />} onClick={() => pick({ mode: "new" })}>
										<span className={styles.item}>
											<span className={styles.words}>
												<span>{t("newWorktree")}</span>
												<span className={styles.sub}>{t("separateCopy", from)}</span>
											</span>
											<span className={styles.end}>{tick(mode === "new")}</span>
										</span>
									</Menu.Item>
								)}
							</Menu.Group>
							{trees.length === 0 ? null : (
								<>
									<Menu.Separator />
									<Menu.Group className={styles.list}>
										<Menu.GroupLabel className={styles.title}>{t("existingTitle")}</Menu.GroupLabel>
										{trees.map((record) => (
											<Menu.Item
												data-git-start-tree={record.branch}
												icon={info(record)?.pull?.merged ? <MergeIcon /> : <ForkRightIcon />}
												key={record.id}
												onClick={() => pick({ mode: "existing", worktreeId: record.id })}
												title={record.path}
											>
												<span className={styles.item}>
													<BranchChip branch={record.branch} />
													<span className={styles.end}>
														<TreeFacts info={info(record)} record={record} />
														{tick(tree?.id === record.id)}
													</span>
												</span>
											</Menu.Item>
										))}
									</Menu.Group>
								</>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{mode === "new" ? (
				<span className={styles.unfold}>
					<span className={styles.joins}>{t("startFrom")}</span>
					<BaseBranch
						base={base}
						branches={repo.branches}
						fromOrigin={fromOrigin}
						onBase={(baseBranch) => pick({ mode: "new", baseBranch })}
						onFromOrigin={(next) => pick({ mode: "new", fromOrigin: next })}
					/>
				</span>
			) : tree === undefined ? null : (
				<span className={`${styles.unfold} ${styles.also}`}>
					<TreeFacts info={info(tree)} record={tree} />
				</span>
			)}
		</span>
	);
}

function BaseBranch({
	base,
	branches,
	fromOrigin,
	onBase,
	onFromOrigin,
}: {
	readonly base: string;
	readonly branches: readonly BranchChoice[];
	readonly fromOrigin: boolean;
	readonly onBase: (name: string) => void;
	readonly onFromOrigin: (next: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const picked = branches.find(({ name }) => name === base);
	const hasRemote = picked?.hasRemote ?? false;
	const onlyRemote = picked?.hasLocal === false;
	const facts = (name: string) => {
		const branch = branches.find((each) => each.name === name);
		if (branch === undefined) return "";
		const { hasLocal, hasRemote, remoteAhead, remoteBehind, isDefault } = branch;
		const remote = !hasLocal
			? t("remoteOnly")
			: !hasRemote
				? t("notOnOrigin")
				: remoteAhead > 0
					? t("originAhead", remoteAhead)
					: remoteBehind > 0
						? t("notPushed", remoteBehind)
						: t("upToDate");
		return isDefault ? `${t("isDefault")} · ${remote}` : remote;
	};
	return (
		<SearchableDropdown.Root
			items={branches.map(({ name }) => name)}
			onValueChange={(name) => {
				if (name !== null) onBase(name);
			}}
			value={base}
		>
			<SearchableDropdown.Trigger
				aria-label={t("baseTitle")}
				className={styles.word}
				data-git-start-base={base}
				variant="ghost"
			>
				<span className={styles.wordText}>
					{fromOrigin ? <span className={styles.origin}>origin/</span> : null}
					{base}
				</span>
				<KeyboardArrowDownIcon />
			</SearchableDropdown.Trigger>
			<SearchableDropdown.Portal>
				<SearchableDropdown.Positioner align="start" sideOffset={6}>
					<SearchableDropdown.Popup
						aria-label={t("baseTitle")}
						className={styles.popup}
						data-git-start-branches=""
					>
						<SearchableDropdown.InputGroup>
							<SearchableDropdown.Input placeholder={t("searchBranches")} />
						</SearchableDropdown.InputGroup>
						<SearchableDropdown.Empty className={styles.empty}>{t("noMatch")}</SearchableDropdown.Empty>
						<SearchableDropdown.List className={styles.list}>
							{(name: string) => (
								<SearchableDropdown.Item key={name} value={name}>
									<span className={styles.item}>
										<BranchPointIcon />
										<span className={styles.name}>{name}</span>
										<span className={styles.end}>{facts(name)}</span>
									</span>
									<SearchableDropdown.ItemIndicator />
								</SearchableDropdown.Item>
							)}
						</SearchableDropdown.List>
						{/* biome-ignore lint/a11y/noLabelWithoutControl: the switch is the label's control. */}
						<label className={styles.foot}>
							<span>
								<span>{t("fromRemote")}</span>
								<span className={styles.sub}>
									{!hasRemote
										? t("branchNotOnOrigin", base)
										: onlyRemote
											? t("onlyOnOrigin", base)
											: fromOrigin
												? t("fetchesFirst", base)
												: t("usesLocal", base)}
								</span>
							</span>
							<Switch.Root
								checked={fromOrigin}
								className={styles.switch}
								data-git-start-remote=""
								disabled={!hasRemote || onlyRemote}
								onCheckedChange={onFromOrigin}
							>
								<Switch.Thumb />
							</Switch.Root>
						</label>
					</SearchableDropdown.Popup>
				</SearchableDropdown.Positioner>
			</SearchableDropdown.Portal>
		</SearchableDropdown.Root>
	);
}

function useBeforeSend(workspace: WorkspaceId): BeforeSend | undefined {
	const { t } = useMessages(messages);
	const held = useWorktreesAt(workspace);
	const settings = useWorktreeSettings(workspace);
	const records = useRecords();
	const host = useHost();
	const errorText = useErrorText();
	if (held === undefined) return undefined;
	const { worktrees } = held.data;
	const { read, use } = held.can;
	return async ({ location, context, onLocationChange, onPhase }) => {
		if (location?.kind !== "folder") return undefined;
		const at = location.location;
		// Read at the send, not at the render: Work locally changes it and sends again at once.
		const choices = slotOf(host, Choices, workspace);
		const stored = choices.read();
		const managed = findManaged(records, at);
		const source = sourceOf(at, managed);
		const repoOfSource = async () =>
			slotOf(host, Repos, repoKey(source)).read() ?? (await read?.branches({ location: source }, context));
		// A send can come before the line reset a pick made for another repository.
		const picked = stored.repo === undefined ? undefined : await repoOfSource();
		const holds = stored.repo === undefined || (picked !== undefined && stored.repo === sourceKey(source, picked));
		const choice: Choice = holds ? stored : {};
		const mode = modeOf(choice, managed, settings);
		const move = (next: ReturnType<typeof folderChoice>) => {
			onLocationChange(next);
			return { location: next };
		};
		if (mode === "local") return managed === undefined ? undefined : move(folderChoice(source));
		if (mode === "existing") {
			const id = choice.mode === "existing" ? choice.worktreeId : managed?.record.id;
			if (id === managed?.record.id) return undefined;
			const repo = picked ?? (await repoOfSource());
			const record = repo && treesOf(worktrees, source, repo).find((each) => each.id === id);
			if (record === undefined) {
				onPhase({ kind: "error", message: t("treeGone") });
				throw new Error(t("treeGone"));
			}
			return { ...move(worktreeChoice(record)), worktreeId: record.id };
		}
		if (read === undefined || use === undefined) return undefined;
		const repo = picked ?? (await repoOfSource());
		if (!repo?.isGitRepo) return undefined;
		const { base, fromOrigin } = baseOf(choice, repo);
		onPhase({ kind: "creating", step: fromOrigin ? t("fetching", base) : t("creating") });
		try {
			const { worktree } = await use.create(
				{ location: source, ...(base === "" ? {} : { baseBranch: base }), startFromOrigin: fromOrigin },
				context,
			);
			// A send that fails after this takes the same worktree again.
			choices.set({ mode: "existing", worktreeId: worktree.id, repo: sourceKey(source, repo) });
			return { ...move(worktreeChoice(worktree)), worktreeId: worktree.id };
		} catch (error) {
			if (!context.abortSignal?.aborted)
				onPhase({ kind: "error", message: t("createFailed"), detail: errorText(error) });
			throw error;
		}
	};
}

export const startWorkspaceHook = (id: string): StartWorkspaceHook => ({
	id,
	InlineControl,
	useBeforeSend,
	useManagedWorktree,
});
