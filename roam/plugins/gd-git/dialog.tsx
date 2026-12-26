// The Commit dialog: one line per commit, its files and its description folded under it. Everything is read, and can be
// changed or left out, before anything runs. It closes as the run starts.
import { Button, Checkbox, Modal, SegmentedControl } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	CallSplitIcon,
	CheckIcon,
	ChevronRightIcon,
	CloseIcon,
	ErrorLine,
	type Held,
	RefreshIcon,
	useAction,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import styles from "./commits.module.css";
import {
	BODY_MAX,
	type ChangedFile,
	type Changes,
	type Repository,
	type SessionCommits,
	type Split,
	TITLE_MAX,
	type UpTo,
} from "./contract.ts";
import { prefixFor } from "./kind.ts";
import { messages } from "./messages.ts";
import { useSmoothHeight } from "./motion.ts";
import {
	DialogOf,
	type Mode,
	REPOSITORY,
	type Review,
	ReviewOf,
	useCommits,
	useUpTo,
	WatchedRun,
	type Words,
} from "./page-state.ts";
import {
	ActionButton,
	Branch,
	Counts,
	Drafting,
	MoveMenu,
	PartName,
	PullIcon,
	Spinner,
	TextField,
	Tool,
} from "./parts.tsx";
import { type Commit, changesOf, kept, moved, type Part, partsOf, resolved } from "./plan.ts";
import { needsBranch, reachable, refusalOf } from "./reach.ts";
import { wordsOf } from "./review-words.ts";

/** The page's one dialog, for whichever session asked for it. */
export function CommitDialog() {
	const [session, open] = usePageSlot(DialogOf);
	// Only while open: its command scope is modal, and would keep every page's own commands out of reach.
	return session === "" ? null : <OpenDialog key={session} onClosed={() => open("")} session={session} />;
}

function OpenDialog({ session, onClosed }: { readonly session: SessionId; readonly onClosed: () => void }) {
	const scope = useOverlayCommandScope();
	const [open, setOpen] = useState(true);
	const close = () => setOpen(false);
	const start = useRef<HTMLDivElement>(null);
	return (
		<Modal.Root
			onOpenChange={setOpen}
			onOpenChangeComplete={(now) => {
				if (!now) onClosed();
			}}
			open={open}
		>
			<Modal.Portal>
				<Modal.Backdrop className={styles.backdrop} />
				<Modal.Viewport className={styles.viewport}>
					<Modal.Popup className={styles.dialog} data-commits-dialog="" initialFocus={start} ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							{/* The focus waits here, not on Close with its tooltip. */}
							<div className={styles.start} ref={start} tabIndex={-1}>
								<Loaded onClose={close} session={session} />
							</div>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Loaded({ session, onClose }: { readonly session: SessionId; readonly onClose: () => void }) {
	const held = useCommits(session, REPOSITORY);
	return held?.can.send === undefined ? (
		<Waiting onClose={onClose} />
	) : (
		<Dialog held={held} onClose={onClose} session={session} />
	);
}

function Head({
	title,
	onClose,
	children,
}: {
	readonly title: "dialogTitle" | "pullTitle";
	readonly onClose: () => void;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<header className={styles.head}>
			<Modal.Title className={styles.title}>{t(title)}</Modal.Title>
			{children}
			<Tool label={t("close")} onClick={onClose}>
				<CloseIcon />
			</Tool>
			<Modal.Description className={styles.disclosure}>{t("modelUse")}</Modal.Description>
		</header>
	);
}

function Waiting({
	onClose,
	error,
	onRetry,
}: {
	readonly onClose: () => void;
	readonly error?: string | undefined;
	readonly onRetry?: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<Head onClose={onClose} title="dialogTitle" />
			<div className={styles.body}>
				{error === undefined ? <Drafting lines="one" /> : <ErrorLine text={error} />}
			</div>
			<footer className={styles.foot}>
				{error === undefined ? (
					<Spinner />
				) : (
					<Button data-gd-solid="" density="compact" onClick={onRetry}>
						{t("retry")}
					</Button>
				)}
			</footer>
		</>
	);
}

const unwritten = (snapshot: string): Review => ({
	snapshot,
	draft: undefined,
	division: undefined,
	mode: "one",
	split: [],
	off: [],
	one: {},
	pull: {},
});

const commitsIn = ({ split, pieces }: Split, { files }: Changes): readonly Commit[] =>
	split.map((commit, at) => ({
		...commit,
		...pieces[at]!,
		id: `split:${at}`,
		changes: resolved(files, [commit]).changes[0]!,
	}));

function Dialog({
	session,
	held,
	onClose,
}: {
	readonly session: SessionId;
	readonly held: Held<typeof SessionCommits, readonly ["repository", "run"]>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const send = held.can.send!;
	const [review, setReview] = usePageSlot(ReviewOf, session);
	const [, watch] = usePageSlot(WatchedRun, session);
	const settings = useUpTo();
	const [chosen, setChosen] = useState<UpTo>();
	const [changes, setChanges] = useState<Changes | null>();
	const active = useRef(true);
	const reading = useAction(held);
	const drafting = useAction(held);
	const dividing = useAction(held);
	const starting = useAction(held);

	// A later reading of the changes has answers of its own.
	const answered = ({ snapshot }: Changes, change: Partial<Review>) => {
		if (active.current) setReview((now) => (now?.snapshot === snapshot ? { ...now, ...change } : now));
	};
	const write = async (changes: Changes, instead?: string[]) => {
		const { snapshot, files, repository } = changes;
		if (files.length === 0 && refusalOf(repository, "pull", 0) !== undefined) return;
		const answer = await drafting.overlap((ctx) => send.draft({ snapshot, instead: instead ?? [] }, ctx));
		if (answer.kind === "done")
			answered(changes, { draft: answer.value, ...(instead !== undefined && { one: {}, pull: {} }) });
	};
	const divide = async (changes: Changes, instead: readonly string[]) => {
		const { snapshot } = changes;
		const answer = await dividing.run((ctx) => send.split({ snapshot, instead: [...instead] }, ctx));
		if (answer.kind !== "done") return;
		const split = commitsIn(answer.value, changes);
		answered(changes, { division: answer.value, split, mode: split.length > 1 ? "split" : "one" });
	};
	const load = async () => {
		setChanges(undefined);
		const answer = await reading.run((ctx) => send.changes({}, ctx));
		if (!active.current || answer.kind !== "done") return;
		if (answer.value.kind === "none") return setChanges(null);
		const { changes } = answer.value;
		const same = review?.snapshot === changes.snapshot;
		if (!same) setReview(unwritten(changes.snapshot));
		setChanges(changes);
		if (!same || review.draft === undefined) await write(changes);
	};
	const first = useEffectEvent(load);
	useEffect(() => {
		active.current = true;
		void first();
		return () => {
			active.current = false;
		};
	}, []);

	if (!changes || review?.snapshot !== changes.snapshot)
		return <Waiting error={changes === null ? t("noRepository") : reading.error} onClose={onClose} onRetry={load} />;
	return (
		<ReviewForm
			changes={changes}
			dividing={dividing.pending}
			drafting={drafting.pending}
			error={drafting.error ?? dividing.error ?? starting.error}
			onChange={(change) => setReview((now) => (now === undefined ? now : { ...now, ...change(now) }))}
			onChoose={(upTo) => {
				setChosen(upTo);
				settings.choose?.(upTo);
			}}
			onClose={onClose}
			onRun={async (input) => {
				const started = await starting.run((ctx) => send.start({ snapshot: changes.snapshot, ...input }, ctx));
				if (started.kind !== "done") return;
				watch(started.value.run);
				onClose();
			}}
			onSplit={() => void divide(changes, [])}
			onWriteAgain={() => {
				const { draft, division, mode } = review;
				if (mode === "split") void divide(changes, division?.split.map(({ title }) => title) ?? []);
				else void write(changes, draft === undefined ? [] : [draft.one.title, draft.pull.title]);
			}}
			review={review}
			starting={starting.pending}
			wanted={chosen ?? settings.upTo}
		/>
	);
}

type RunInput = Omit<Parameters<NonNullable<Held<typeof SessionCommits>["can"]["send"]>["start"]>[0], "snapshot">;

function ReviewForm({
	changes,
	review,
	wanted,
	drafting,
	dividing,
	starting,
	error,
	onChange,
	onChoose,
	onSplit,
	onWriteAgain,
	onRun,
	onClose,
}: {
	readonly changes: Changes;
	readonly review: Review;
	/** How far the person usually goes. */
	readonly wanted: UpTo;
	/** Whether the words for one commit and the pull request are being written. */
	readonly drafting: boolean;
	/** Whether the changes are being sorted into commits. */
	readonly dividing: boolean;
	readonly starting: boolean;
	readonly error: string | undefined;
	readonly onChange: (change: (now: Review) => Partial<Review>) => void;
	readonly onChoose: (upTo: UpTo) => void;
	readonly onSplit: () => void;
	readonly onWriteAgain: () => void;
	readonly onRun: (input: RunInput) => Promise<void>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { mode, split, off, division } = review;
	const { files, repository } = changes;
	const words = useMemo(() => wordsOf(review), [review]);
	const all = useMemo(() => files.flatMap(changesOf), [files]);
	const splits = split.length > 1;
	const plan = mode === "split" ? split : [{ ...words.one, changes: all }];
	const commits = kept(plan, off);
	const upTo = reachable(repository, wanted, commits.length);
	const pulls = upTo === "pull";
	const untitled = commits.some(({ title }) => title.trim() === "") || (pulls && words.pull.title.trim() === "");
	const unsorted = mode === "split" ? dividing : drafting;
	const unwritten = unsorted || (pulls && drafting);
	const ready = !unwritten && !starting && upTo !== undefined && !untitled && repository.blocked === null;
	const run = () => {
		if (!ready) return;
		void onRun({
			commits: commits.map(({ title, body, changes: names }) => ({ title, body, changes: [...names] })),
			upTo,
			...(pulls ? { pull: words.pull } : {}),
			branch: words.branch,
		});
	};
	const include = (names: readonly string[], on: boolean) =>
		onChange((now) => {
			const others = now.off.filter((name) => !names.includes(name));
			return { off: on ? others : [...others, ...names] };
		});
	const form = useRef<HTMLDivElement>(null);
	// Ctrl+Enter runs also before any field is pressed.
	useEffect(() => {
		if (form.current?.contains(document.activeElement) === false) form.current.focus({ preventScroll: true });
	}, []);
	const body = useRef<HTMLDivElement>(null);
	useSmoothHeight(body, `${unsorted} ${mode} ${pulls} ${drafting}`);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Ctrl+Enter runs from any field inside.
		<div
			className={styles.review}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
				event.preventDefault();
				run();
			}}
			ref={form}
			tabIndex={-1}
		>
			<Head onClose={onClose} title={files.length === 0 && pulls ? "pullTitle" : "dialogTitle"}>
				{splits ? (
					<SegmentedControl.Root<Mode>
						aria-label={t("how")}
						className={styles.mode}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) onChange(() => ({ mode: next }));
						}}
						value={[mode]}
					>
						<SegmentedControl.Item value="one">{t("one")}</SegmentedControl.Item>
						<SegmentedControl.Item data-commits-split={split.length} value="split">
							{t("split", split.length)}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				) : division === undefined && all.length > 1 ? (
					<Button
						className={styles.split}
						data-commits-ask-split=""
						density="compact"
						hierarchy="tertiary"
						iconStart={dividing ? <Spinner /> : <CallSplitIcon />}
						onClick={onSplit}
						pending={dividing}
					>
						{t(dividing ? "splitting" : "askSplit")}
					</Button>
				) : null}
				{files.length > 0 || pulls ? (
					<Tool disabled={unsorted} label={t("again")} onClick={onWriteAgain}>
						<RefreshIcon />
					</Tool>
				) : null}
			</Head>
			<div aria-busy={unwritten} className={styles.body} data-pulls={pulls || undefined} ref={body}>
				{unsorted ? (
					<Drafting lines={mode} />
				) : (
					<>
						{files.length === 0 && !pulls ? <p className={styles.nothing}>{t("noChanges")}</p> : null}
						{files.length === 0 ? null : (
							<div className={styles.rows} key={mode}>
								{mode === "split" ? (
									split.map((commit, at) => (
										<CommitRow
											commit={commit}
											commits={split}
											files={files}
											key={commit.id}
											off={off}
											onEdit={(change) =>
												onChange((now) => ({
													split: now.split.map((each) =>
														each.id === commit.id ? { ...each, ...change } : each,
													),
												}))
											}
											onInclude={include}
											onMove={(part, to) =>
												onChange((now) => ({
													split: moved(
														now.split,
														part.changes,
														to,
														t(
															prefixFor(now.split.map(({ title }) => title)) === undefined
																? "updateFile"
																: "updateFileKind",
															part.file.path.split("/").at(-1)!,
														),
													),
												}))
											}
											place={at + 1}
										/>
									))
								) : (
									<WholeCommit
										changes={all}
										files={files}
										off={off}
										onEdit={(change) => onChange((now) => ({ one: { ...now.one, ...change } }))}
										onInclude={include}
										words={words.one}
									/>
								)}
							</div>
						)}
						{!pulls ? null : drafting ? (
							<Drafting lines="pull" />
						) : (
							<PullRow
								alone={files.length === 0}
								onEdit={(change) => onChange((now) => ({ pull: { ...now.pull, ...change } }))}
								words={words.pull}
							/>
						)}
					</>
				)}
				<ErrorLine text={error} />
			</div>
			<footer className={styles.foot}>
				<FootNote
					branch={words.branch}
					reading={unwritten ? files.length : undefined}
					repository={repository}
					upTo={upTo}
					wanted={wanted}
					why={division?.why ?? ""}
				/>
				{upTo === undefined && files.length === 0 ? null : (
					<ActionButton
						commits={upTo === undefined ? 1 : commits.length}
						disabled={!ready}
						drafting={unwritten}
						onChoose={onChoose}
						onRun={run}
						pending={starting}
						repository={repository}
						upTo={upTo ?? "commit"}
					/>
				)}
			</footer>
		</div>
	);
}

/** What stands in the way of what the person usually does, else why there is no split, else where the commits go. */
function FootNote({
	repository,
	upTo,
	wanted,
	why,
	branch,
	reading,
}: {
	readonly repository: Repository;
	readonly upTo: UpTo | undefined;
	readonly wanted: UpTo;
	readonly why: string;
	/** The name a new branch would get. */
	readonly branch: string;
	/** How many files the model reads now. */
	readonly reading: number | undefined;
}) {
	const { t } = useMessages(messages);
	const { blocked, pull } = repository;
	if (blocked !== null) return <span className={styles.warning}>{t("blocked", blocked)}</span>;
	const refusal = upTo === wanted ? undefined : refusalOf(repository, wanted, 1);
	if (refusal === "noGh" || refusal === "signedOut" || refusal === "behind")
		return <span className={styles.warning}>{t(refusal)}</span>;
	if (reading !== undefined)
		return (
			<output className={styles.footText}>
				<Spinner />
				{reading === 0 ? null : t("reading", reading)}
			</output>
		);
	if (why !== "") return <span className={styles.footText}>{why}</span>;
	const fresh = upTo === "pull" && needsBranch(repository);
	return (
		<span className={styles.footText}>
			{fresh ? t("newBranch") : pull !== null && upTo === "push" ? t("updates", pull.number) : t("on")}
			<Branch name={fresh ? branch : repository.branch === "" ? "HEAD" : repository.branch} />
		</span>
	);
}

type Include = (changes: readonly string[], on: boolean) => void;

/** Opens and closes what is folded under a line, and says how much that is. */
function Fold({
	open,
	onOpen,
	children,
}: {
	readonly open: boolean;
	readonly onOpen: (open: boolean) => void;
	readonly children: ReactNode;
}) {
	return (
		<button
			aria-expanded={open}
			className={styles.fold}
			data-commits-fold=""
			onClick={() => onOpen(!open)}
			type="button"
		>
			{children}
			<ChevronRightIcon />
		</button>
	);
}

/** What a line holds. It is drawn once first opened, so a hundred files cost nothing until then. */
function Folded({ open, children }: { readonly open: boolean; readonly children: ReactNode }) {
	const [met, meet] = useState(open);
	if (open && !met) meet(true);
	return (
		<div className={styles.folded} data-open={open || undefined}>
			<div inert={!open}>{met ? children : null}</div>
		</div>
	);
}

const countOf = (t: ReturnType<typeof messages.in>, here: number, all: number) =>
	here === all || here === 0 ? t("files", all) : t("filesOf", here, all);

function CommitRow({
	commit,
	commits,
	files,
	off,
	place,
	onEdit,
	onInclude,
	onMove,
}: {
	readonly commit: Commit;
	readonly commits: readonly Commit[];
	readonly files: readonly ChangedFile[];
	readonly off: readonly string[];
	readonly place: number;
	readonly onEdit: (change: Partial<Words>) => void;
	readonly onInclude: Include;
	readonly onMove: (part: Part, to: string) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const parts = useMemo(() => partsOf(files, commit.changes), [files, commit.changes]);
	const here = commit.changes.filter((change) => !off.includes(change));
	const on = here.length > 0;
	return (
		<section className={styles.commit} data-commits-commit={place} data-off={on ? undefined : ""}>
			<div className={styles.line}>
				<Check
					checked={here.length === commit.changes.length}
					label={t("includeCommit", commit.title || t("untitled"))}
					onChange={(next) => onInclude(commit.changes, next)}
					some={on && here.length < commit.changes.length}
				/>
				<TextField
					kind="title"
					label={t("commitTitle", place)}
					max={TITLE_MAX}
					onChange={(title) => onEdit({ title })}
					placeholder={t("titleHint")}
					value={commit.title}
				/>
				<Fold onOpen={setOpen} open={open}>
					{countOf(t, partsOf(files, here).length, parts.length)}
				</Fold>
			</div>
			<Folded open={open}>
				<div className={styles.under}>
					<TextField
						kind="body"
						label={t("commitBody", place)}
						max={BODY_MAX}
						onChange={(body) => onEdit({ body })}
						placeholder={t("bodyHint")}
						value={commit.body}
					/>
					{parts.map((part) => (
						<PartRow
							key={part.changes[0]}
							menu={<MoveMenu at={commit.id} commits={commits} onMove={(to) => onMove(part, to)} part={part} />}
							off={off}
							onInclude={onInclude}
							part={part}
						/>
					))}
				</div>
			</Folded>
		</section>
	);
}

/** Everything as one commit: its words, and the files folded under them. */
function WholeCommit({
	words,
	changes,
	files,
	off,
	onEdit,
	onInclude,
}: {
	readonly words: Words;
	readonly changes: readonly string[];
	readonly files: readonly ChangedFile[];
	readonly off: readonly string[];
	readonly onEdit: (change: Partial<Words>) => void;
	readonly onInclude: Include;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const parts = useMemo(() => partsOf(files, changes), [files, changes]);
	const here = partsOf(
		files,
		changes.filter((change) => !off.includes(change)),
	);
	return (
		<section className={styles.commit} data-commits-commit={1}>
			<div className={styles.line}>
				<span className={styles.node}>
					<span className={styles.dot} />
				</span>
				<TextField
					kind="title"
					label={t("commitTitle", 1)}
					max={TITLE_MAX}
					onChange={(title) => onEdit({ title })}
					placeholder={t("titleHint")}
					value={words.title}
				/>
				<Fold onOpen={setOpen} open={open}>
					{countOf(t, here.length, parts.length)}
				</Fold>
			</div>
			<div className={styles.under}>
				<TextField
					kind="body"
					label={t("commitBody", 1)}
					max={BODY_MAX}
					onChange={(body) => onEdit({ body })}
					placeholder={t("bodyHint")}
					value={words.body}
				/>
			</div>
			<Folded open={open}>
				<div className={styles.under}>
					{parts.map((part) => (
						<PartRow key={part.file.path} off={off} onInclude={onInclude} part={part} />
					))}
				</div>
			</Folded>
		</section>
	);
}

/** The pull request as one more line. */
function PullRow({
	words,
	alone,
	onEdit,
}: {
	readonly words: Words;
	/** Whether it is all there is to do. */
	readonly alone: boolean;
	readonly onEdit: (change: Partial<Words>) => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(alone);
	return (
		<section data-commits-pull-text="">
			<div className={styles.line}>
				<span className={styles.node}>
					<PullIcon />
				</span>
				<TextField
					kind="title"
					label={t("pullTitleLabel")}
					max={TITLE_MAX}
					onChange={(title) => onEdit({ title })}
					placeholder={t("pullTitleHint")}
					value={words.title}
				/>
				<Fold onOpen={setOpen} open={open}>
					{t("pull")}
				</Fold>
			</div>
			<Folded open={open}>
				<div className={styles.under}>
					<TextField
						kind="body"
						label={t("pullBodyLabel")}
						max={BODY_MAX}
						onChange={(body) => onEdit({ body })}
						placeholder={t("bodyHint")}
						value={words.body}
					/>
				</div>
			</Folded>
		</section>
	);
}

/** A file, or some of its lines. Unchecked it stays in its place, and uncommitted. */
function PartRow({
	part,
	off,
	menu,
	onInclude,
}: {
	readonly part: Part;
	readonly off: readonly string[];
	readonly menu?: ReactNode;
	readonly onInclude: Include;
}) {
	const { t } = useMessages(messages);
	const here = part.changes.filter((change) => !off.includes(change)).length;
	return (
		<div className={styles.partRow} data-off={here === 0 ? "" : undefined}>
			<Check
				checked={here === part.changes.length}
				label={t("include", part.file.path)}
				onChange={(on) => onInclude(part.changes, on)}
				small
				some={here > 0 && here < part.changes.length}
			/>
			<PartName part={part} />
			<Counts added={part.added} removed={part.removed} />
			{menu}
		</div>
	);
}

function Check({
	label,
	checked,
	some,
	small = false,
	onChange,
}: {
	readonly label: string;
	readonly checked: boolean;
	/** Whether only some of what it stands for is in. */
	readonly some: boolean;
	readonly small?: boolean;
	readonly onChange: (on: boolean) => void;
}) {
	return (
		<Checkbox.Root
			aria-label={label}
			checked={checked}
			className={styles.check}
			data-commits-check={small ? "file" : "commit"}
			indeterminate={some}
			onCheckedChange={onChange}
		>
			<Checkbox.Indicator keepMounted>
				<CheckIcon />
			</Checkbox.Indicator>
		</Checkbox.Root>
	);
}
