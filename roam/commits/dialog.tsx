// The Commit dialog: everything is read, and can be changed, before anything runs. It closes as the run starts.
import { Checkbox, Modal, SegmentedControl } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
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
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import styles from "./commits.module.css";
import {
	BODY_MAX,
	type Changes,
	type Draft,
	type Repository,
	type SessionCommits,
	TITLE_MAX,
	type UpTo,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { DialogOf, type Mode, type Review, ReviewOf, useCommits, useUpTo, WatchedRun } from "./page-state.ts";
import { ActionButton, Counts, Drafting, MoveMenu, PartName, Spinner, TextField, Tool } from "./parts.tsx";
import { branchName, moved, type Part, type Plan, partsOf, resolved } from "./plan.ts";
import { needsBranch, reachable, refusalOf } from "./reach.ts";

/** A commit's files show at once while they are few enough to take in. */
const FEW = 5;

/** The page's one dialog, for whichever session asked for it. */
export function CommitDialog() {
	const [session, open] = usePageSlot(DialogOf);
	// Only while open: its command scope is modal, and would keep every page's own commands out of reach.
	return session === "" ? null : <OpenDialog key={session} onClose={() => open("")} session={session} />;
}

function OpenDialog({ session, onClose }: { readonly session: SessionId; readonly onClose: () => void }) {
	const scope = useOverlayCommandScope();
	return (
		<Modal.Root onOpenChange={(open) => (open ? undefined : onClose())} open>
			<Modal.Portal>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport>
					<Modal.Popup className={styles.dialog} data-commits-dialog="" ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							<Loaded onClose={onClose} session={session} />
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

function Loaded({ session, onClose }: { readonly session: SessionId; readonly onClose: () => void }) {
	const held = useCommits(session);
	return held?.can.send === undefined ? (
		<Waiting onClose={onClose} />
	) : (
		<Dialog held={held} onClose={onClose} session={session} />
	);
}

function Waiting({ onClose, error }: { readonly onClose: () => void; readonly error?: string | undefined }) {
	const { t } = useMessages(messages);
	return (
		<>
			<header className={styles.head}>
				<Modal.Title className={styles.title}>{t("dialogTitle")}</Modal.Title>
				<span className={styles.gap} />
				<Tool label={t("close")} onClick={onClose}>
					<CloseIcon />
				</Tool>
			</header>
			<div className={styles.body}>
				{error === undefined ? <Drafting lines={["68%", "94%", "52%"]} /> : <ErrorLine text={error} />}
			</div>
		</>
	);
}

const NOTHING: Plan = { commits: [], left: [] };

function reviewOf(changes: Changes, draft: Draft | undefined): Review {
	const all = changes.files.map(({ path }) => path);
	const whole = { title: draft?.one.title ?? "", body: draft?.one.body ?? "" };
	const names = (some: readonly string[]) => resolved(changes.files, [{ changes: some }]).changes[0]!;
	return {
		changes,
		draft,
		mode: "one",
		plans: {
			one: all.length === 0 ? NOTHING : { commits: [{ id: "one", ...whole, changes: names(all) }], left: [] },
			split: {
				commits: (draft?.split ?? []).map((commit, at) => ({
					...commit,
					id: `split:${at}`,
					changes: names(commit.changes),
				})),
				left: [],
			},
		},
		pull: draft?.pull ?? { title: "", body: "" },
	};
}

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
	const [read, setRead] = useState(false);
	const reading = useAction(held);
	const drafting = useAction(held);
	const starting = useAction(held);

	const write = async (changes: Changes, instead: readonly string[]) => {
		const { snapshot, files, repository } = changes;
		if (files.length === 0 && refusalOf(repository, "pull", 0) !== undefined) return;
		const answer = await drafting.overlap((ctx) => send.draft({ snapshot, instead: [...instead] }, ctx));
		if (answer.kind !== "done") return;
		// A later reading of the changes has a draft of its own.
		setReview((now) => (now?.changes.snapshot === snapshot ? reviewOf(now.changes, answer.value) : now));
	};
	const load = useEffectEvent(async () => {
		const answer = await reading.run((ctx) => send.changes({}, ctx));
		if (answer.kind !== "done" || answer.value.kind === "none") return setRead(true);
		const { changes } = answer.value;
		const same = review?.draft !== undefined && review.changes.snapshot === changes.snapshot;
		setReview(same ? { ...review, changes } : reviewOf(changes, undefined));
		setRead(true);
		if (!same) await write(changes, []);
	});
	useEffect(() => void load(), []);

	if (!read || review === undefined)
		return <Waiting error={read ? (reading.error ?? t("noRepository")) : undefined} onClose={onClose} />;

	const { changes, mode, plans, pull, draft } = review;
	const fresh = draft?.branch ?? branchName(pull.title);
	const { files, repository } = changes;
	const plan = plans[mode];
	const busy = drafting.pending;
	const upTo = reachable(repository, chosen ?? settings.upTo, plan.commits.length);
	const pulls = upTo === "pull";
	const splits = plans.split.commits.length;
	const setPlan = (edit: (plan: Plan) => Plan) =>
		setReview((now) =>
			now === undefined ? now : { ...now, plans: { ...now.plans, [now.mode]: edit(now.plans[now.mode]) } },
		);
	const setPull = (change: Partial<Review["pull"]>) =>
		setReview((now) => (now === undefined ? now : { ...now, pull: { ...now.pull, ...change } }));
	const move = (part: Part, to: string) =>
		setPlan((now) => moved(now, part.changes, to, t("updateFile", part.file.path.split("/").at(-1)!)));
	const untitled = plan.commits.some(({ title }) => title.trim() === "") || (pulls && pull.title.trim() === "");
	const ready = !busy && upTo !== undefined && !untitled && repository.blocked === null;

	const run = async () => {
		if (!ready) return;
		const commits = plan.commits.map(({ title, body, changes: names }) => ({ title, body, changes: [...names] }));
		const started = await starting.run((ctx) =>
			send.start(
				{
					snapshot: changes.snapshot,
					commits,
					upTo,
					...(pulls ? { pull } : {}),
					branch: fresh,
				},
				ctx,
			),
		);
		if (started.kind !== "done") return;
		watch(started.value.run);
		onClose();
	};
	const added = files.reduce((sum, file) => sum + file.added, 0);
	const removed = files.reduce((sum, file) => sum + file.removed, 0);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Ctrl+Enter runs from any field inside.
		<div
			className={styles.review}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
				event.preventDefault();
				void run();
			}}
		>
			<header className={styles.head}>
				<Modal.Title className={styles.title}>
					{t(files.length === 0 && pulls ? "pullTitle" : "dialogTitle")}
				</Modal.Title>
				{files.length === 0 ? null : (
					<span className={styles.facts}>
						{t("files", files.length)} <Counts added={added} removed={removed} />
					</span>
				)}
				<span className={styles.gap} />
				{files.length > 0 || pulls ? (
					<Tool
						disabled={busy}
						label={t("again")}
						onClick={() => {
							const titles = [
								draft?.one.title,
								...(draft?.split ?? []).map(({ title }) => title),
								draft?.pull.title,
							];
							void write(
								changes,
								titles.flatMap((title) => (title === undefined || title === "" ? [] : [title])),
							);
						}}
					>
						<RefreshIcon />
					</Tool>
				) : null}
				<Tool label={t("close")} onClick={onClose}>
					<CloseIcon />
				</Tool>
			</header>
			<div aria-busy={busy} className={styles.body}>
				{splits > 1 && !busy ? (
					<SegmentedControl.Root<Mode>
						aria-label={t("how")}
						className={styles.mode}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) setReview((now) => (now === undefined ? now : { ...now, mode: next }));
						}}
						value={[mode]}
					>
						<SegmentedControl.Item value="one">{t("one")}</SegmentedControl.Item>
						<SegmentedControl.Item data-commits-split={splits} value="split">
							{t("split", splits)}
						</SegmentedControl.Item>
					</SegmentedControl.Root>
				) : null}
				{files.length === 0 && !pulls ? <p className={styles.quiet}>{t("noChanges")}</p> : null}
				{busy && files.length > 0 ? (
					<Drafting lines={["68%", "94%", "52%"]} />
				) : (
					<ol className={styles.commits} data-mode={mode} key={mode}>
						{plan.commits.map((commit, at) => (
							<CommitRow
								commit={commit}
								key={commit.id}
								onEdit={(change) =>
									setPlan((now) => ({
										...now,
										commits: now.commits.map((each) =>
											each.id === commit.id ? { ...each, ...change } : each,
										),
									}))
								}
								onMove={move}
								place={at + 1}
								plan={plan}
								review={review}
							/>
						))}
					</ol>
				)}
				{plan.left.length > 0 && !busy ? (
					<section className={styles.section} data-commits-left="">
						<h3>{t("left")}</h3>
						{partsOf(files, plan.left).map((part) => (
							<PartRow key={part.changes[0]} onMove={move} part={part} plan={plan} review={review} />
						))}
					</section>
				) : null}
				{pulls ? (
					<section className={files.length === 0 ? undefined : styles.section} data-commits-pull-text="">
						<h3>
							{t("pull")}
							<span className={styles.quiet}>
								<code>{needsBranch(repository) ? (busy ? "…" : fresh) : repository.branch}</code>{" "}
								{t("pullInto")} <code>{repository.base}</code>
							</span>
						</h3>
						{busy ? (
							<Drafting lines={["60%", "88%"]} />
						) : (
							<div className={styles.pullText}>
								<TextField
									kind="title"
									label={t("pullTitleLabel")}
									max={TITLE_MAX}
									onChange={(title) => setPull({ title })}
									placeholder={t("pullTitleHint")}
									value={pull.title}
								/>
								<TextField
									kind="body"
									label={t("pullBodyLabel")}
									max={BODY_MAX}
									onChange={(body) => setPull({ body })}
									placeholder={t("bodyHint")}
									value={pull.body}
								/>
							</div>
						)}
					</section>
				) : null}
				<ErrorLine text={drafting.error ?? starting.error} />
			</div>
			<footer className={styles.foot}>
				<FootNote
					branch={fresh}
					busy={busy}
					why={busy ? "" : (draft?.why ?? "")}
					repository={repository}
					upTo={upTo}
					wanted={chosen ?? settings.upTo}
				/>
				<span className={styles.gap} />
				{upTo === undefined ? null : (
					<ActionButton
						commits={plan.commits.length}
						disabled={!ready}
						onChoose={(next) => {
							setChosen(next);
							settings.choose?.(next);
						}}
						onRun={() => void run()}
						pending={starting.pending}
						repository={repository}
						upTo={upTo}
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
	busy,
}: {
	readonly repository: Repository;
	readonly upTo: UpTo | undefined;
	readonly wanted: UpTo;
	readonly why: string;
	/** The name a new branch would get. */
	readonly branch: string;
	readonly busy: boolean;
}) {
	const { t } = useMessages(messages);
	const { blocked, pull } = repository;
	if (blocked !== null) return <span className={styles.warning}>{t("blocked", blocked)}</span>;
	const refusal = upTo === wanted ? undefined : refusalOf(repository, wanted, 1);
	if (refusal === "noGh" || refusal === "signedOut" || refusal === "behind")
		return <span className={styles.warning}>{t(refusal)}</span>;
	if (why !== "") return <span className={styles.footText}>{why}</span>;
	if (upTo === undefined) return null;
	const fresh = upTo === "pull" && needsBranch(repository);
	if (fresh && busy) return <Spinner />;
	return (
		<span className={styles.footText}>
			{fresh ? t("newBranch") : pull !== null && upTo === "push" ? t("updates", pull.number) : t("on")}{" "}
			<code>{fresh ? branch : repository.branch === "" ? "HEAD" : repository.branch}</code>
		</span>
	);
}

type Move = (part: Part, to: string) => void;

function CommitRow({
	review,
	plan,
	commit,
	place,
	onEdit,
	onMove,
}: {
	readonly review: Review;
	readonly plan: Plan;
	readonly commit: Plan["commits"][number];
	readonly place: number;
	readonly onEdit: (change: { readonly title?: string; readonly body?: string }) => void;
	readonly onMove: Move;
}) {
	const { t } = useMessages(messages);
	const split = review.mode === "split";
	const parts = useMemo(() => partsOf(review.changes.files, commit.changes), [review.changes, commit.changes]);
	const [open, setOpen] = useState(parts.length < FEW);
	return (
		<li className={styles.commit} data-commits-commit={place}>
			{split ? <span className={styles.number}>{place}</span> : null}
			<div className={styles.message}>
				<TextField
					kind="title"
					label={t("commitTitle", place)}
					max={TITLE_MAX}
					onChange={(title) => onEdit({ title })}
					placeholder={t("titleHint")}
					value={commit.title}
				/>
				<TextField
					kind="body"
					label={t("commitBody", place)}
					max={BODY_MAX}
					onChange={(body) => onEdit({ body })}
					placeholder={t("bodyHint")}
					value={commit.body}
				/>
				{split ? null : (
					<button aria-expanded={open} className={styles.fold} onClick={() => setOpen(!open)} type="button">
						<ChevronRightIcon />
						{t("files", parts.length)}
					</button>
				)}
				{split || open ? (
					<div className={styles.parts}>
						{parts.map((part) => (
							<PartRow key={part.changes[0]} onMove={onMove} part={part} plan={plan} review={review} />
						))}
					</div>
				) : null}
			</div>
		</li>
	);
}

/** A file, or some of its lines: its check takes it out of the commit, its menu moves it to another. */
function PartRow({
	review,
	plan,
	part,
	onMove,
}: {
	readonly review: Review;
	readonly plan: Plan;
	readonly part: Part;
	readonly onMove: Move;
}) {
	const { t } = useMessages(messages);
	const first = part.changes[0]!;
	const at = plan.commits.find((commit) => commit.changes.includes(first));
	const last = at !== undefined && plan.commits.length === 1 && at.changes.length === part.changes.length;
	const back = () => {
		// Where the model had it, while that commit is still there.
		const origin = review.draft?.split.findIndex(({ changes }) =>
			changes.some((name) => name === first || name === part.file.path),
		);
		const home = plan.commits.find(({ id }) => id === `split:${origin}`) ?? plan.commits[0];
		return home?.id ?? "new";
	};
	return (
		<div className={styles.partRow}>
			<Checkbox.Root
				aria-label={t("include", part.file.path)}
				checked={at !== undefined}
				className={styles.check}
				disabled={last}
				onCheckedChange={(on) => onMove(part, on ? back() : "left")}
			>
				<Checkbox.Indicator>
					<CheckIcon />
				</Checkbox.Indicator>
			</Checkbox.Root>
			<PartName part={part} />
			<Counts added={part.added} removed={part.removed} />
			{review.mode === "split" ? (
				<MoveMenu at={at?.id} commits={plan.commits} onMove={(to) => onMove(part, to)} part={part} />
			) : null}
		</div>
	);
}
