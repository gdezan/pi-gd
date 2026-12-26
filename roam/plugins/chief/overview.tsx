// The overview beside a chat: every thread of the project as a worklist, whichever Chief started it, and below it what
// the project's Chiefs know. The parts a thread is answered and reviewed with are the transcript's too.
import { Field, Fieldset, TextArea } from "@earendil-works/elanor-react";
import {
	formatTime,
	idOf,
	type SessionId,
	type ThingId,
	ThingPlace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	AddIcon,
	type Command,
	ConfirmPopover,
	ErrorLine,
	KeyboardArrowDownIcon,
	useAction,
	useCommand,
	useHeld,
	useLinks,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
	type SessionPartProps,
	type SideCommandsProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import styles from "./chief.module.css";
import type { ChiefTask, ProjectDecision, ProjectDocLink, ProjectMemory } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import {
	BoardPane,
	type ChiefBoard,
	groupOf,
	groupsOf,
	type HeldBoard,
	isOn,
	OverviewPane,
	offerOverview,
	openBoard,
	openOverview,
	queueOwner,
	standingOf,
	undoOf,
	useChiefBoard,
	useDraft,
	useHeaderBoard,
	useLastDone,
	useModelName,
	useUnfolded,
	waitingIn,
} from "./page-state.ts";
import {
	Act,
	BranchChip,
	Brief,
	Fold,
	HeaderButton,
	Main,
	NoBoard,
	NoTasks,
	OpenThread,
	passesFocus,
	Sign,
	StateSign,
	TaskTime,
	useOpenThread,
	useTaskLine,
	Words,
} from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";
import {
	AddTickets,
	type SaveTicket,
	StandingSign,
	StartNow,
	TicketEditor,
	UnsavedTicket,
	useStandingWords,
	useTicketExit,
} from "./ticket.tsx";

export const OpenChiefOverview: Command = {
	id: chiefPlugin.id("open-overview"),
	title: messages.message("chiefOverview"),
	icon: ChiefIcon,
};

const UNDO_MS = 8_000;
const DAY_MS = 86_400_000;

export type TaskProps = {
	readonly task: ChiefTask;
	readonly held: HeldBoard;
	/** Folds the task once it is dealt with. */
	readonly onDone: () => void;
	/** `card`: in the transcript, where a press on a numbered choice answers at once. */
	readonly place: "pane" | "card";
};

/** The question a thread waits with, and its choices or the person's own words. */
function Decision({ task, held, onDone, place }: TaskProps) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useDraft(task.id);
	const [, setDone] = useLastDone();
	const action = useAction(held);
	const name = useId();
	const { use } = held.can;
	const report = task.latestReport;
	const options = report?.options ?? [];
	const inWords = options.length === 0 || draft.mode === "answer";
	const picks = ({ label, recommended }: (typeof options)[number]) =>
		report?.recommendedOption === undefined ? recommended === true : label === report.recommendedOption;
	const picked = draft.picked ?? options.find(picks)?.label;
	const text = draft.text.trim();
	const answer = async (choice: string, customText?: string) => {
		if (use === undefined) return;
		const result = await action.run((ctx) =>
			use.answerDecision({ taskId: task.id, choice, ...(customText === undefined ? {} : { customText }) }, ctx),
		);
		if (result.kind !== "done") return;
		setDraft({ text: "" });
		setDone({ task: task.id, at: Date.now() });
		onDone();
	};
	const submitWords = () => {
		if (text !== "") void answer("", text);
	};
	return (
		<>
			<div className={styles.question} data-selectable="">
				<p className={styles.strong}>{report?.question ?? report?.outcome}</p>
				{report?.questionDetail === undefined ? null : <p className={styles.quiet}>{report.questionDetail}</p>}
			</div>
			{inWords ? (
				use === undefined ? null : (
					<Words
						focus={draft.mode === "answer"}
						hint={t("tellThread")}
						onChange={(next) => setDraft({ ...draft, text: next })}
						onSubmit={submitWords}
						value={draft.text}
					/>
				)
			) : place === "card" ? (
				<div className={styles.choices}>
					{options.map((option, at) => (
						<button
							className={styles.choice}
							data-chief-option={at + 1}
							data-recommended={picks(option) ? "" : undefined}
							disabled={use === undefined || action.pending}
							key={option.label}
							onClick={() => void answer(option.label)}
							type="button"
						>
							<b>{at + 1}</b>
							<span className={styles.strong}>
								{option.label}
								{picks(option) ? <span className={styles.pick}>{t("chiefsPick")}</span> : null}
							</span>
							{option.detail === undefined ? null : <span className={styles.fact}>{option.detail}</span>}
						</button>
					))}
				</div>
			) : (
				<div aria-label={report?.question ?? task.title} className={styles.options} role="radiogroup">
					{options.map((option, at) => (
						<label className={styles.option} data-chief-option={at + 1} key={option.label}>
							<input
								checked={picked === option.label}
								disabled={use === undefined}
								name={name}
								onChange={() => setDraft({ ...draft, picked: option.label })}
								type="radio"
								value={option.label}
							/>
							<span className={styles.strong}>
								{option.label}
								{picks(option) ? <span className={styles.pick}>{t("chiefsPick")}</span> : null}
							</span>
							{option.detail === undefined ? null : <span className={styles.fact}>{option.detail}</span>}
						</label>
					))}
				</div>
			)}
			{report?.reason === undefined ? null : <p className={styles.fact}>{t("chiefsReason", report.reason)}</p>}
			{report?.holdsUp === undefined ? null : (
				<span className={styles.chip} data-chief-holds-up="" data-warm="">
					{t("holdsUp", report.holdsUp)}
				</span>
			)}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{use === undefined ? null : (
					<>
						{inWords ? (
							<Main data-chief-submit="" disabled={text === ""} onClick={submitWords} pending={action.pending}>
								{t("submit")}
							</Main>
						) : place === "pane" ? (
							<Main
								data-chief-submit=""
								disabled={picked === undefined}
								onClick={() => void answer(picked!)}
								pending={action.pending}
							>
								{t("submit")}
							</Main>
						) : null}
						{options.length === 0 ? null : (
							<Act
								data-chief-in-words=""
								look={place === "card" && !inWords ? "line" : "plain"}
								onClick={() => setDraft(inWords ? { text: "" } : { mode: "answer", text: "" })}
							>
								{t(inWords ? "backToChoices" : "answerInWords")}
							</Act>
						)}
					</>
				)}
				{place === "card" ? <OpenThread task={task} /> : null}
			</div>
		</>
	);
}

/** What a thread says it did and what shows it, to accept or to send back. */
function Review({ task, held, onDone, place }: TaskProps) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useDraft(task.id);
	const [, setDone] = useLastDone();
	const action = useAction(held);
	const { use } = held.can;
	const report = task.latestReport;
	const returning = draft.mode === "return";
	const text = draft.text.trim();
	const settle = (undoable: boolean) => {
		setDraft({ text: "" });
		setDone(undoable ? { task: task.id, at: Date.now() } : undefined);
		onDone();
	};
	const accept = async () => {
		const result = await action.run((ctx) => use!.accept({ taskId: task.id }, ctx));
		if (result.kind === "done") settle(true);
	};
	const giveBack = async () => {
		if (text === "") return;
		const result = await action.run((ctx) => use!.returnForFixes({ taskId: task.id, note: text }, ctx));
		if (result.kind === "done") settle(false);
	};
	const added = report?.diffAdded ?? 0;
	const removed = report?.diffRemoved ?? 0;
	const lines = added > 0 || removed > 0;
	return (
		<>
			<div className={styles.report} data-selectable="">
				{report?.outcome === undefined ? null : <p>{report.outcome}</p>}
				{report?.commits || report?.testsPassed || lines ? (
					<div className={styles.proof} data-chief-proof="">
						{report?.commits || lines ? (
							<span>
								<Sign name="commit" />
								{t("commits", report?.commits ?? 0)}
								{lines ? (
									<span className={styles.lines}>
										<span data-added="">+{added}</span> <span data-removed="">−{removed}</span>
									</span>
								) : null}
							</span>
						) : null}
						{report?.testsPassed ? (
							<span>
								<Sign name="test" />
								{t("testsPassed", report.testsPassed)}
							</span>
						) : null}
					</div>
				) : null}
				{report?.evidence === undefined ? null : <p className={styles.quiet}>{report.evidence}</p>}
				{report?.notVerified === undefined ? null : (
					<p className={styles.warning} data-chief-not-verified="">
						<strong>{t("notVerified")}</strong> {report.notVerified}
					</p>
				)}
				{report?.followUps === undefined || report.followUps.length === 0 ? null : (
					<div className={styles.quiet}>
						<strong>{t("followUps")}</strong>
						<ul>
							{report.followUps.map((each) => (
								<li key={each}>{each}</li>
							))}
						</ul>
					</div>
				)}
			</div>
			{returning && use !== undefined ? (
				<Words
					focus
					hint={t("whatToFix")}
					onChange={(next) => setDraft({ ...draft, text: next })}
					onSubmit={() => void giveBack()}
					value={draft.text}
				/>
			) : null}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{use === undefined ? null : returning ? (
					<>
						<Main
							data-chief-return-send=""
							disabled={text === ""}
							onClick={() => void giveBack()}
							pending={action.pending}
						>
							{t("returnForFixes")}
						</Main>
						<Act data-chief-return-cancel="" onClick={() => setDraft({ text: "" })}>
							{t("cancel")}
						</Act>
					</>
				) : (
					<>
						<Main data-chief-accept="" onClick={() => void accept()} pending={action.pending}>
							{t("accept")}
						</Main>
						<Act data-chief-return="" look="line" onClick={() => setDraft({ mode: "return", text: "" })}>
							{t("returnForFixes")}
						</Act>
					</>
				)}
				{place === "card" ? <OpenThread task={task} /> : null}
			</div>
		</>
	);
}

/** Takes the last answer or acceptance back, while the board still knows what was before it. */
export function UndoAct({
	task,
	held,
	look = "plain",
}: {
	readonly task: ChiefTask;
	readonly held: HeldBoard;
	readonly look?: "line" | "plain";
}) {
	const { t } = useMessages(messages);
	const [, setDone] = useLastDone();
	const action = useAction(held);
	const undo = undoOf(task);
	const { use } = held.can;
	if (undo === undefined || use === undefined) return null;
	return (
		<>
			<Act
				data-chief-undo={task.id}
				disabled={action.pending}
				look={look}
				onClick={async () => {
					const call = { taskId: task.id };
					const result = await action.run((ctx) =>
						undo === "accept" ? use.undoAccept(call, ctx) : use.undoDecision(call, ctx),
					);
					if (result.kind === "done") setDone(undefined);
				}}
			>
				{t("undo")}
			</Act>
			<ErrorLine text={action.error} />
		</>
	);
}

export function useAnswerWords(): (task: ChiefTask) => string | undefined {
	const { t } = useMessages(messages);
	return (task) => {
		const answer = task.decisionAnswer;
		switch (undoOf(task)) {
			case "accept":
				return t("accepted");
			case "answer":
				return t("answered", answer!.choice || (answer!.customText ?? ""));
			default:
				return undefined;
		}
	};
}

/** A thread that works, or that failed: what it was told, what it does, and a word to it. */
function Work({ task, held, place }: TaskProps) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const answered = useAnswerWords()(task);
	const [draft, setDraft] = useDraft(task.id);
	const action = useAction(held);
	const { use } = held.can;
	const text = draft.text.trim();
	const send = async () => {
		if (text === "" || use === undefined) return;
		const result = await action.run((ctx) => use.sendToChild({ taskId: task.id, text }, ctx));
		if (result.kind === "done") setDraft({ text: "" });
	};
	return (
		<>
			<Brief task={task} />
			{task.reviewNote === undefined ? null : (
				<p className={styles.quiet}>
					<strong>{t("whatToFix")}</strong> {task.reviewNote}
				</p>
			)}
			{answered === undefined ? null : (
				<div className={styles.acts}>
					<span className={styles.quiet}>{answered}</span>
					<UndoAct held={held} task={task} />
				</div>
			)}
			<p className={styles.activity} data-chief-activity="">
				<StateSign task={task} />
				{line(task)}
			</p>
			{task.execution === "subagents_working" && task.activityLine !== undefined ? (
				<p className={styles.quiet}>{task.activityLine}</p>
			) : null}
			{use === undefined || task.childSession === null ? null : (
				<form
					className={styles.message}
					onSubmit={(event) => {
						event.preventDefault();
						void send();
					}}
				>
					<input
						aria-label={t("tellThread")}
						className={styles.input}
						data-chief-message=""
						onChange={(event) => setDraft({ text: event.target.value })}
						placeholder={t("tellThread")}
						value={draft.text}
					/>
					<Act data-chief-send="" disabled={text === "" || action.pending} look="line" onClick={() => void send()}>
						{t("send")}
					</Act>
				</form>
			)}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{place === "card" ? <OpenThread look="line" task={task} /> : null}
				{use === undefined ? null : (
					<ConfirmPopover
						act={t("stopThread")}
						data={{ "data-chief-cancel-confirm": "" }}
						onConfirm={async (ctx) => {
							await use.cancel({ taskId: task.id }, ctx);
						}}
						text={task.title}
						title={t("stopThread")}
						trigger={
							<button className={styles.act} data-chief-cancel="" data-look="plain" type="button">
								{t("stopThread")}
							</button>
						}
					/>
				)}
			</div>
		</>
	);
}

function Settled({ task, held }: TaskProps) {
	const { t } = useMessages(messages);
	const outcome = task.latestReport?.outcome;
	return (
		<>
			<p className={styles.quiet}>
				{task.resolvedReason ??
					outcome ??
					t(
						task.workState === "cancelled"
							? "stateCancelled"
							: task.acceptedAt === null
								? "stateResolved"
								: "accepted",
					)}
			</p>
			<UndoAct held={held} look="line" task={task} />
		</>
	);
}

/** A number answers an open question with that choice, but not while words are written. */
export function pickByNumber(event: KeyboardEvent<HTMLElement>) {
	if (event.altKey || event.ctrlKey || event.metaKey || !/^[1-9]$/.test(event.key)) return;
	if ((event.target as Element).matches("textarea, input")) return;
	const choice = event.currentTarget.querySelector<HTMLElement>(`button[data-chief-option="${event.key}"]`);
	if (choice === null) return;
	event.preventDefault();
	choice.click();
}

/** What a task unfolds to. */
export const TaskBody = (props: TaskProps) => (
	<>
		<UnsavedTicket task={props.task} />
		<TaskNow {...props} />
	</>
);

function TaskNow(props: TaskProps) {
	switch (props.task.workState) {
		case "needs_you":
			return <Decision {...props} />;
		case "ready":
			return <Review {...props} />;
		case "resolved":
		case "cancelled":
			return <Settled {...props} />;
		default:
			return <Work {...props} />;
	}
}

type Place = {
	readonly held: HeldBoard;
	readonly workspace: WorkspaceId;
	/** The session beside it. */
	readonly session: SessionId;
	readonly unfolded: string;
	readonly saveTicket: RefObject<SaveTicket | null>;
	readonly unfold: (id: string) => void;
};

function TaskRow({ task, held, workspace, session, unfolded, unfold }: Place & { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const line = useTaskLine();
	const modelName = useModelName(workspace, "own");
	const claiming = useAction(held);
	const { use } = held.can;
	const open = unfolded === task.id;
	const group = groupOf(task);
	const own = task.ownerChief === session;
	const owner = own ? undefined : t("ownedBy", task.ownerChiefName ?? t("unnamedChief"));
	const claims = use !== undefined && !own && isOn(held.data.board, session);
	return (
		<section
			className={styles.row}
			data-card={group === "needs" || group === "ready" ? "" : undefined}
			data-chief-state={task.workState}
			data-chief-task={task.id}
			data-open={open ? "" : undefined}
		>
			<button
				aria-expanded={open}
				className={styles.rowMain}
				data-chief-unfold=""
				onClick={() => unfold(open ? "" : task.id)}
				type="button"
			>
				<StateSign task={task} />
				<span className={styles.names}>
					<strong>{task.title}</strong>
					{group === "resolved" && owner === undefined ? null : (
						<span className={styles.fact}>
							{owner === undefined ? null : <span data-chief-owner="">{owner}</span>}
							{owner !== undefined && group !== "resolved" ? " · " : null}
							{group === "resolved" ? null : line(task)}
						</span>
					)}
				</span>
				<TaskTime task={task} />
				<KeyboardArrowDownIcon />
			</button>
			<Fold open={open}>
				<div className={styles.body}>
					<TaskBody held={held} onDone={() => unfold("")} place="pane" task={task} />
					{claims && group !== "resolved" ? (
						<div className={styles.acts}>
							<Act
								data-chief-claim=""
								disabled={claiming.pending}
								look="line"
								onClick={() => void claiming.run((ctx) => use.claim({ taskId: task.id, session }, ctx))}
							>
								{t("claim")}
							</Act>
							<span className={styles.fact}>{owner}</span>
						</div>
					) : null}
					<ErrorLine text={claiming.error} />
					<div className={styles.meta}>
						{task.branch === null ? null : <BranchChip branch={task.branch} />}
						{task.model === null ? null : <span className={styles.fact}>{modelName(task.model)}</span>}
						{task.attempts.length > 1 ? (
							<span className={styles.fact}>{t("attempts", task.attempts.length)}</span>
						) : null}
						<OpenThread task={task} />
					</div>
				</div>
			</Fold>
		</section>
	);
}

const passTicketFocus = passesFocus('[data-chief-state="queued"]');

/** A ticket, which starts from its row or unfolds to what it can be changed to. */
function QueuedRow({ task, held, session, unfolded, unfold, saveTicket }: Place & { readonly task: ChiefTask }) {
	const { t } = useMessages(messages);
	const words = useStandingWords();
	const standing = standingOf(held.data.board, task);
	const open = unfolded === task.id;
	const facts = [
		standing.kind === "blocked" ? t("waitsOn", standing.by) : words(standing),
		task.ownerChief === session ? "" : t("ownedBy", task.ownerChiefName ?? t("unnamedChief")),
	];
	return (
		<section
			className={styles.row}
			data-chief-standing={standing.kind}
			data-chief-state="queued"
			data-chief-task={task.id}
			data-open={open ? "" : undefined}
			ref={passTicketFocus}
		>
			<div className={styles.rowWithAct}>
				<button
					aria-expanded={open}
					className={styles.rowMain}
					data-chief-unfold=""
					onClick={() => unfold(open ? "" : task.id)}
					type="button"
				>
					<StandingSign standing={standing} />
					<span className={styles.names}>
						<strong>{task.title}</strong>
						<span className={styles.fact}>{facts.filter(Boolean).join(" · ")}</span>
					</span>
					<span />
					<KeyboardArrowDownIcon />
				</button>
				{open ? null : <StartNow held={held} task={task} />}
			</div>
			<Fold open={open}>
				<div className={styles.body}>
					<TicketEditor held={held} saveRef={open ? saveTicket : null} task={task} />
				</div>
			</Fold>
		</section>
	);
}

/** What waits, and a place to add to it. */
function Queue({
	tasks,
	inProject,
	...place
}: Place & { readonly tasks: readonly ChiefTask[]; readonly inProject: boolean }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const { held, session } = place;
	const owner = held.can.use === undefined ? undefined : queueOwner(held.data.board, session, inProject);
	if (tasks.length === 0 && owner === undefined) return null;
	return (
		<div data-chief-section="queued">
			<h3 className={styles.section} data-chief-head="" tabIndex={-1}>
				{t("queued")} <span>{tasks.length}</span>
			</h3>
			{tasks.map((task) => (
				<QueuedRow key={task.id} task={task} {...place} />
			))}
			{owner === undefined ? null : adding ? (
				<div className={styles.adding}>
					<AddTickets held={held} owner={owner}>
						<Act data-chief-new-close="" onClick={() => setAdding(false)}>
							{t("close")}
						</Act>
					</AddTickets>
				</div>
			) : (
				<button className={styles.addRow} data-chief-add="ticket" onClick={() => setAdding(true)} type="button">
					<AddIcon />
					{t("addToQueue")}
				</button>
			)}
		</div>
	);
}

type Asked = { readonly name: string; readonly label: string; readonly needed?: boolean; readonly value?: string };

/** A few words written in place; it closes once they are saved. */
function Form({
	fields,
	save,
	onClose,
	name,
	title,
}: {
	readonly name: string;
	readonly title: string;
	readonly fields: readonly Asked[];
	readonly save: (values: Readonly<Record<string, string>>) => Promise<string | undefined>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
		Object.fromEntries(fields.map((field) => [field.name, field.value ?? ""])),
	);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	const first = useRef<HTMLTextAreaElement>(null);
	useEffect(() => first.current?.focus({ preventScroll: true }), []);
	const complete = fields.every((field) => field.needed !== true || values[field.name]?.trim());
	const submit = async () => {
		if (!complete || pending) return;
		setPending(true);
		const failed = await save(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()])));
		setPending(false);
		if (failed === undefined) onClose();
		else setError(failed);
	};
	return (
		<Fieldset.Root className={styles.form} data-chief-form={name}>
			<Fieldset.Legend className={styles.legend}>{title}</Fieldset.Legend>
			{fields.map((field, at) => (
				<Field.Root className={styles.field} key={field.name}>
					<Field.Label className={styles.label}>{field.label}</Field.Label>
					<TextArea
						className={styles.area}
						data-chief-field={field.name}
						onValueChange={(value) => setValues({ ...values, [field.name]: value })}
						ref={at === 0 ? first : undefined}
						rows={1}
						value={values[field.name]}
					/>
				</Field.Root>
			))}
			<ErrorLine text={error} />
			<div className={styles.acts}>
				<Main data-chief-save="" disabled={!complete} onClick={() => void submit()} pending={pending}>
					{t("save")}
				</Main>
				<Act data-chief-form-close="" onClick={onClose}>
					{t("cancel")}
				</Act>
			</div>
		</Fieldset.Root>
	);
}

/** Runs a call and answers why it failed, for a form to say it. */
function useSave(held: HeldBoard) {
	const action = useAction(held);
	return async (call: Parameters<typeof action.overlap>[0]): Promise<string | undefined> => {
		const result = await action.overlap(call);
		return result.kind === "failed" ? result.error : undefined;
	};
}

function Shelf({
	name,
	title,
	count,
	open,
	onToggle,
	children,
}: {
	readonly name: "memory" | "decision" | "document";
	readonly title: string;
	readonly count: ReactNode;
	readonly open: boolean;
	readonly onToggle: () => void;
	readonly children: ReactNode;
}) {
	return (
		<section className={styles.row} data-chief-shelf={name} data-open={open ? "" : undefined}>
			<button
				aria-expanded={open}
				className={styles.rowMain}
				data-chief-head=""
				data-chief-unfold=""
				onClick={onToggle}
				type="button"
			>
				<Sign name={name} />
				<span className={styles.names}>
					<strong>{title}</strong>
				</span>
				<span className={styles.time}>{count}</span>
				<KeyboardArrowDownIcon />
			</button>
			<Fold open={open}>
				<div className={styles.body}>{children}</div>
			</Fold>
		</section>
	);
}

/** The thread something was learned or decided in, opened by its name. */
function Source({
	held,
	task,
	title,
	words,
}: {
	readonly held: HeldBoard;
	readonly task: string | undefined;
	readonly title: string | undefined;
	readonly words: (source: string) => string;
}) {
	const open = useOpenThread();
	const from = task === undefined ? undefined : held.data.board.tasks[task];
	const name = title ?? from?.title;
	if (name === undefined) return null;
	const session = from?.childSession ?? null;
	return session === null ? (
		<span className={styles.fact}>{words(name)}</span>
	) : (
		<button className={styles.link} data-chief-source="" onClick={() => open(session)} type="button">
			{words(name)}
		</button>
	);
}

const passMemoryFocus = passesFocus("[data-chief-memory]");

function MemoryRow({ memory, held }: { readonly memory: ProjectMemory; readonly held: HeldBoard }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { edit } = held.can;
	const call = { memoryId: memory.id };
	const proposed = memory.status === "proposed";
	return (
		<div
			className={styles.entry}
			data-chief-memory={memory.id}
			data-proposed={proposed ? "" : undefined}
			ref={passMemoryFocus}
		>
			<p>
				{proposed ? <i className={styles.dot} data-state="needs" /> : null}
				<strong>{memory.topic}</strong>
			</p>
			<p>{memory.text}</p>
			<div className={styles.acts}>
				<Source
					held={held}
					task={memory.sourceTaskId}
					title={memory.sourceTitle}
					words={(source) => t(proposed ? "proposedBy" : "learnedIn", source)}
				/>
				{edit === undefined ? null : proposed ? (
					<>
						<Act
							data-chief-promote=""
							disabled={action.pending}
							look="line"
							onClick={() => void action.run((ctx) => edit.promoteMemory(call, ctx))}
						>
							{t("promote")}
						</Act>
						<Act
							data-chief-dismiss=""
							disabled={action.pending}
							onClick={() => void action.run((ctx) => edit.dismissMemory(call, ctx))}
						>
							{t("dismiss")}
						</Act>
					</>
				) : (
					<ConfirmPopover
						act={t("deleteMemory")}
						data={{ "data-chief-delete-memory-confirm": "" }}
						onConfirm={async (ctx) => {
							await edit.deleteMemory(call, ctx);
						}}
						text={memory.topic}
						title={t("deleteMemory")}
						trigger={
							<button className={styles.act} data-chief-delete="" data-look="plain" type="button">
								{t("delete")}
							</button>
						}
					/>
				)}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

export function Memories({ held }: { readonly held: HeldBoard }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const save = useSave(held);
	const { memories } = held.data.board;
	const { use } = held.can;
	const sorted = [
		...memories.filter(({ status }) => status === "proposed"),
		...memories.filter(({ status }) => status === "curated"),
	];
	return (
		<>
			{sorted.length === 0 ? <p className={styles.quiet}>{t("noMemory")}</p> : null}
			{sorted.map((memory) => (
				<MemoryRow held={held} key={memory.id} memory={memory} />
			))}
			{use === undefined ? null : adding ? (
				<Form
					fields={[
						{ name: "topic", label: t("topic"), needed: true },
						{ name: "text", label: t("memoryText"), needed: true },
					]}
					name="memory"
					onClose={() => setAdding(false)}
					save={({ topic = "", text = "" }) => save((ctx) => use.saveMemory({ topic, text }, ctx))}
					title={t("addMemory")}
				/>
			) : (
				<div className={styles.acts}>
					<Act data-chief-add="memory" look="line" onClick={() => setAdding(true)}>
						{t("addMemory")}
					</Act>
				</div>
			)}
		</>
	);
}

function DecisionRow({ decision, held }: { readonly decision: ProjectDecision; readonly held: HeldBoard }) {
	const { t } = useMessages(messages);
	const [replacing, setReplacing] = useState(false);
	const save = useSave(held);
	const { edit } = held.can;
	const old = decision.supersededBy !== undefined;
	return (
		<div className={styles.entry} data-chief-decision={decision.id} data-superseded={old ? "" : undefined}>
			<p className={styles.quiet}>{decision.question}</p>
			<p className={styles.strong}>{decision.choice}</p>
			{decision.reason === undefined ? null : <p className={styles.quiet}>{decision.reason}</p>}
			{replacing && edit !== undefined ? (
				<Form
					fields={[
						{ name: "choice", label: t("choice"), needed: true },
						{ name: "reason", label: t("reason") },
					]}
					name="replace"
					onClose={() => setReplacing(false)}
					save={({ choice = "", reason = "" }) =>
						save((ctx) =>
							edit.supersedeDecision({ decisionId: decision.id, choice, ...(reason ? { reason } : {}) }, ctx),
						)
					}
					title={t("supersede")}
				/>
			) : (
				<div className={styles.acts}>
					<Source
						held={held}
						task={decision.sourceTaskId}
						title={decision.sourceTitle}
						words={(source) => t("decidedIn", source)}
					/>
					{old || edit === undefined ? null : (
						<Act data-chief-replace="" onClick={() => setReplacing(true)}>
							{t("supersede")}
						</Act>
					)}
				</div>
			)}
		</div>
	);
}

export function Decisions({ held }: { readonly held: HeldBoard }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const [old, setOld] = useState(false);
	const save = useSave(held);
	const { use } = held.can;
	const newest = held.data.board.decisions.toSorted((a, b) => b.at - a.at);
	const active = newest.filter(({ supersededBy }) => supersededBy === undefined);
	const replaced = newest.filter(({ supersededBy }) => supersededBy !== undefined);
	return (
		<>
			{active.length === 0 ? <p className={styles.quiet}>{t("noDecisions")}</p> : null}
			{active.map((decision) => (
				<DecisionRow decision={decision} held={held} key={decision.id} />
			))}
			{adding && use !== undefined ? (
				<Form
					fields={[
						{ name: "question", label: t("question"), needed: true },
						{ name: "choice", label: t("choice"), needed: true },
						{ name: "reason", label: t("reason") },
					]}
					name="decision"
					onClose={() => setAdding(false)}
					save={({ question = "", choice = "", reason = "" }) =>
						save((ctx) => use.recordDecision({ question, choice, ...(reason ? { reason } : {}) }, ctx))
					}
					title={t("recordDecision")}
				/>
			) : null}
			<div className={styles.acts}>
				{use === undefined || adding ? null : (
					<Act data-chief-add="decision" look="line" onClick={() => setAdding(true)}>
						{t("recordDecision")}
					</Act>
				)}
				{replaced.length === 0 ? null : (
					<Act data-chief-superseded="" expanded={old} onClick={() => setOld(!old)}>
						{`${t("superseded")} ${replaced.length}`}
					</Act>
				)}
			</div>
			{old ? replaced.map((decision) => <DecisionRow decision={decision} held={held} key={decision.id} />) : null}
		</>
	);
}

const PLACE = ["workspace"] as const;

/** Opens beside the chat where there is a pane for it, else on its own page. */
function useOpenDocument(thing: ThingId): (() => void) | undefined {
	const side = useSessionSide();
	const links = useLinks();
	const place = useHeld(ThingPlace, side === undefined ? { thing } : undefined, PLACE);
	if (side !== undefined) return () => side.open(thing);
	const workspace = place.kind === "ready" ? place.held.data.workspace : "";
	return workspace === "" ? undefined : () => links.open({ kind: "thing", workspace, thing });
}

function DocumentRow({ link, held }: { readonly link: ProjectDocLink; readonly held: HeldBoard }) {
	const { t } = useMessages(messages);
	const open = useOpenDocument(link.thingId as ThingId);
	const action = useAction(held);
	const { edit } = held.can;
	return (
		<>
			<div className={styles.line} data-chief-document={link.thingId}>
				<button
					className={styles.lineMain}
					data-chief-document-open=""
					disabled={open === undefined}
					onClick={open}
					type="button"
				>
					<Sign name="document" />
					<span>{link.title}</span>
					{link.note === undefined ? null : <span className={styles.fact}>{link.note}</span>}
				</button>
				{edit === undefined ? null : (
					<Act
						data-chief-detach=""
						disabled={action.pending}
						onClick={() => void action.run((ctx) => edit.detachDoc({ thingId: link.thingId }, ctx))}
					>
						{t("detach")}
					</Act>
				)}
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

function AttachDocument({
	held,
	workspace,
	onClose,
}: Pick<Place, "held" | "workspace"> & { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: DocumentKind });
	const action = useAction(held);
	const { use } = held.can;
	const attached = new Set(held.data.board.docs.map(({ thingId }) => thingId));
	const rows =
		listed.kind === "ready" ? listed.rows.filter((row) => !attached.has(idOf(DocumentKind, row) ?? "")) : [];
	return (
		<div className={styles.form} data-chief-form="document">
			{listed.kind === "ready" && rows.length === 0 ? <p className={styles.quiet}>{t("noDocuments")}</p> : null}
			{rows.map((row) => (
				<button
					className={styles.lineMain}
					data-chief-attach-pick={row.name}
					disabled={action.pending}
					key={row.thing}
					onClick={async () => {
						const result = await action.run((ctx) =>
							use!.attachDoc({ thingId: row.thing, title: row.name || t("documents") }, ctx),
						);
						if (result.kind === "done") onClose();
					}}
					type="button"
				>
					<Sign name="document" />
					<span>{row.name}</span>
				</button>
			))}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				<Act data-chief-form-close="" onClick={onClose}>
					{t("cancel")}
				</Act>
			</div>
		</div>
	);
}

export function Documents({ held, workspace }: Pick<Place, "held" | "workspace">) {
	const { t } = useMessages(messages);
	const [attaching, setAttaching] = useState(false);
	const { docs } = held.data.board;
	return (
		<>
			{docs.length === 0 && !attaching ? <p className={styles.quiet}>{t("noDocuments")}</p> : null}
			{docs.length === 0 ? null : (
				<div>
					{docs.map((link) => (
						<DocumentRow held={held} key={link.thingId} link={link} />
					))}
				</div>
			)}
			{held.can.use === undefined ? null : attaching ? (
				<AttachDocument held={held} onClose={() => setAttaching(false)} workspace={workspace} />
			) : (
				<div className={styles.acts}>
					<Act data-chief-add="document" look="line" onClick={() => setAttaching(true)}>
						{t("attachDocument")}
					</Act>
				</div>
			)}
		</>
	);
}

/** Says that a Chief's threads report without waking it, and ends that. */
export function HoldLine({ held, session }: { readonly held: HeldBoard; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { use } = held.can;
	const chief = held.data.board.chiefs[session];
	const until = chief?.holdUntil ?? null;
	if (chief?.on !== true || until === null || until <= Date.now()) return null;
	return (
		<div className={styles.hold} data-chief-hold="">
			<Sign name="paused" />
			<span>
				{until - Date.now() > DAY_MS ? t("onHold") : t("onHoldUntil", formatTime(until))}
				{chief.holdReason === undefined ? null : <span className={styles.fact}>{chief.holdReason}</span>}
			</span>
			{use === undefined ? null : (
				<Act
					data-chief-hold-end=""
					disabled={action.pending}
					look="line"
					onClick={() => void action.run((ctx) => use.holdUpdates({ session, until: null }, ctx))}
				>
					{t("endHold")}
				</Act>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What was just answered or accepted, and its way back. */
export function UndoBar({ held }: { readonly held: HeldBoard }) {
	const words = useAnswerWords();
	const [done, setDone] = useLastDone();
	useEffect(() => {
		if (done === undefined) return;
		const timer = setTimeout(() => setDone((now) => (now === done ? undefined : now)), UNDO_MS);
		return () => clearTimeout(timer);
	}, [done, setDone]);
	const task = done === undefined ? undefined : held.data.board.tasks[done.task];
	const said = task === undefined ? undefined : words(task);
	return task === undefined || said === undefined ? null : (
		<output className={styles.undo} data-chief-undo-bar="">
			<span>
				{task.title} · {said}
			</span>
			<UndoAct held={held} task={task} />
		</output>
	);
}

const SECTIONS = [
	["needs", "stateNeedsYou"],
	["ready", "stateReady"],
	["working", "stateWorking"],
] as const;

function Overview({ held, session, project }: Pick<ChiefBoard, "held" | "project"> & { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const workspace = session;
	const { board } = held.data;
	const [unfolded, setUnfolded] = useUnfolded(`overview/${workspace}`);
	const [saveTicket, unfold] = useTicketExit<string>(setUnfolded);
	const [resolvedShown, setResolvedShown] = useState(false);
	const groups = groupsOf(board);
	const waiting = waitingIn(groups);
	const place: Place = { held, workspace, session, unfolded, unfold, saveTicket };
	const shelf = (name: "memory" | "decision" | "document") => ({
		name,
		open: unfolded === name,
		onToggle: () => unfold(unfolded === name ? "" : name),
	});
	const proposed = board.memories.filter(({ status }) => status === "proposed").length;
	return (
		<div className={styles.pane} data-chief-overview="">
			<header className={styles.head}>
				<span className={styles.time} data-chief-waiting={waiting} data-warm={waiting > 0 ? "" : undefined}>
					{waiting > 0 ? t("forYou", waiting) : t("nothingForYou")}
				</span>
				{project === undefined ? null : (
					<Act
						data-chief-board-open=""
						look="line"
						onClick={() => (side === undefined ? openBoard(session) : side.open(BoardPane))}
					>
						{t("board")}
					</Act>
				)}
			</header>
			<div className={styles.list}>
				<HoldLine held={held} session={session} />
				{Object.keys(board.tasks).length > 0 ? null : <NoTasks session={session} />}
				{SECTIONS.map(([group, title]) =>
					groups[group].length === 0 ? null : (
						<div data-chief-section={group} key={group}>
							<h3 className={styles.section}>
								{t(title)} <span>{groups[group].length}</span>
							</h3>
							{groups[group].map((task) => (
								<TaskRow key={task.id} task={task} {...place} />
							))}
						</div>
					),
				)}
				<Queue inProject={project !== undefined} tasks={groups.queued} {...place} />
				{groups.resolved.length === 0 ? null : (
					<div data-chief-section="resolved">
						<h3 className={styles.section}>
							<button
								aria-expanded={resolvedShown}
								data-chief-resolved=""
								onClick={() => setResolvedShown(!resolvedShown)}
								type="button"
							>
								{t("stateResolved")} <span>{groups.resolved.length}</span>
								<KeyboardArrowDownIcon />
							</button>
						</h3>
						<Fold open={resolvedShown}>
							{groups.resolved.map((task) => (
								<TaskRow key={task.id} task={task} {...place} />
							))}
						</Fold>
					</div>
				)}
				<div className={styles.shelves}>
					<Shelf
						{...shelf("memory")}
						count={
							proposed > 0 ? <span data-warm="">{t("proposed", proposed)}</span> : board.memories.length || null
						}
						title={t("memory")}
					>
						<Memories held={held} />
					</Shelf>
					<Shelf
						{...shelf("decision")}
						count={board.decisions.filter(({ supersededBy }) => supersededBy === undefined).length || null}
						title={t("decisions")}
					>
						<Decisions held={held} />
					</Shelf>
					<Shelf {...shelf("document")} count={board.docs.length || null} title={t("documents")}>
						<Documents held={held} workspace={workspace} />
					</Shelf>
				</div>
			</div>
			<UndoBar held={held} />
		</div>
	);
}

export function OverviewSide({ session }: SidePartProps<undefined>) {
	const hold = useChiefBoard(session);
	return hold.kind === "ready" ? (
		<Overview held={hold.held} project={hold.project} session={session} />
	) : (
		<div className={styles.pane} data-chief-overview="">
			<NoBoard hold={hold} />
		</div>
	);
}

/** Mounted in a session's area, which is what can open the pane. */
export function OverviewCommands({ session, open }: SideCommandsProps<undefined>) {
	useCommand(OpenChiefOverview, () => open());
	const latest = useRef(open);
	latest.current = open;
	useEffect(() => offerOverview(session, () => latest.current()), [session]);
	return null;
}

/** The session header's button, once Chief was used in the project. */
export function OverviewButton({ session }: SessionPartProps) {
	const { t } = useMessages(messages);
	const board = useHeaderBoard(session);
	const side = useSessionSide();
	if (board === undefined) return null;
	const waiting = waitingIn(groupsOf(board));
	const label = waiting > 0 ? `${t("chiefOverview")}, ${t("waitingForYou", waiting)}` : t("chiefOverview");
	return (
		<HeaderButton
			count={waiting > 0 ? <span className={styles.badge}>{waiting}</span> : null}
			data-chief-overview-button=""
			label={label}
			onClick={() => (side === undefined ? openOverview(session) : side.open(OverviewPane))}
			sign={<Sign name="pane" />}
			words={t("overview")}
		/>
	);
}

export function OverviewHint({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const board = useHeaderBoard(session);
	const waiting = board === undefined ? 0 : waitingIn(groupsOf(board));
	return waiting > 0 ? <span className={styles.badge}>{t("forYou", waiting)}</span> : null;
}
