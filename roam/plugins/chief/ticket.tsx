// One ticket, wherever it is open: the question or the finished work that waits for the person, how one that waits in
// the queue will be done, and what a thread at work was told.
import { invalid, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ChevronRightIcon,
	ConfirmPopover,
	DeleteIcon,
	ErrorLine,
	Sentence,
	slot,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type KeyboardEvent,
	type MouseEvent,
	type Ref,
	useCallback,
	useImperativeHandle,
	useRef,
	useState,
} from "react";
import type { ShipWays } from "../gd-git/worktrees/contract.ts";
import { MODES } from "../orchestrate/contract.ts";
import { MODE_WORDS, orchestrateMessages } from "../orchestrate/contract.web.ts";
import { checksOf, lastApplied } from "./checks.ts";
import styles from "./chief.module.css";
import type {
	DecisionOption,
	DesignRules,
	OwnDesignRules,
	Rules,
	Ship,
	ShipProblem,
	Ticket,
	TicketCheck,
	TicketQuestion,
	TicketReport,
} from "./contract.ts";
import { DesignChosen, DesignRounds } from "./design.tsx";
import { changeDesignRules, comesFirst, designRulesOf } from "./design-rules.ts";
import { messages } from "./messages.ts";
import {
	cantStart,
	groupOf,
	type HeldChief,
	openThreadOf,
	questionOf,
	standingOf,
	type TicketChanges,
	useDraft,
	useLastAnswered,
	useModels,
	useRules,
	useShipWays,
	useTicketDraft,
} from "./page-state.ts";
import {
	Act,
	APPROVER_WORDS,
	BranchChip,
	Brief,
	Checks,
	ConditionLine,
	chooserWords,
	DESIGN_WORDS,
	EVENT_WORDS,
	Main,
	MODE_SAYS,
	OpenThread,
	Pop,
	passesFocus,
	Radios,
	REFUSAL_WORDS,
	SHIP_WORDS,
	Sign,
	SLOT_WORDS,
	StateSign,
	TICKET_SLOTS,
	TicketTime,
	useDesignChoices,
	useShipChoices,
	useStandingWords,
	VARIANTS,
	WHEN_WORDS,
	Words,
} from "./parts.tsx";
import { Prototype } from "./prototype.tsx";
import { queuedIn, wouldCycle } from "./queue.ts";
import { modelOf, namedModel } from "./rules.ts";
import { isBlocked, isUndecided, openQuestions } from "./standing.ts";
import { Visuals } from "./visuals.tsx";
import { wishesInForce } from "./wishes.ts";

type TicketProps = { readonly ticket: Ticket; readonly held: HeldChief };

/** What the page knows beside the board, to say how a ticket will be done. */
export type Setup = {
	readonly rules: Rules | undefined;
	readonly ways: ShipWays | undefined;
	readonly models: ReturnType<typeof useModels>;
};

const NOTHING_OWN = {};

export function useSetup(held: HeldChief, workspace: WorkspaceId): Setup {
	const { overview: project, lead } = held.data;
	return {
		rules: useRules(lead.used ? project.rules : NOTHING_OWN),
		ways: useShipWays(held),
		models: useModels(workspace),
	};
}

/** A number answers an open question with that choice, but not while words are written. */
function pickByNumber(event: KeyboardEvent<HTMLElement>) {
	if (event.altKey || event.ctrlKey || event.metaKey || !/^[1-9]$/.test(event.key)) return;
	if ((event.target as Element).matches("textarea, input")) return;
	const choice = event.currentTarget.querySelector<HTMLElement>(`button[data-chief-option="${event.key}"]`);
	if (choice === null) return;
	event.preventDefault();
	choice.click();
}

const passAskFocus = passesFocus("[data-chief-ask]");

/** What waits for the person: a question to answer, or finished work to accept. `bare`: its row has the title already. */
export function Ask({ ticket, held, bare = false }: TicketProps & { readonly bare?: boolean }) {
	const { t } = useMessages(messages);
	const question = ticket.workState === "needs_you" ? openQuestions(ticket)[0] : undefined;
	const needs = question !== undefined;
	const named = needs && questionOf(ticket)?.rest !== undefined;
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: it hears the keys pressed on the buttons inside it.
		<section
			className={styles.ask}
			data-bare={bare ? "" : undefined}
			data-chief-ask={ticket.id}
			data-chief-state={ticket.workState}
			data-needs={needs ? "" : undefined}
			onKeyDown={needs ? pickByNumber : undefined}
			ref={passAskFocus}
		>
			{bare ? null : (
				<header>
					<StateSign group={groupOf(ticket, held.data.lead)} ticket={ticket} />
					<span data-warm={needs ? "" : undefined}>{t(needs ? "needsYou" : "readyForReview")}</span>
					<span className={styles.askFrom}>{named ? null : ticket.title}</span>
					<TicketTime group="ready" ticket={ticket} />
				</header>
			)}
			{question === undefined ? (
				<Review held={held} ticket={ticket} />
			) : (
				<Decision bare={bare} held={held} key={question.id} question={question} ticket={ticket} />
			)}
		</section>
	);
}

function Decision({
	ticket,
	question,
	held,
	bare,
}: TicketProps & { readonly bare: boolean; readonly question: TicketQuestion }) {
	const { t } = useMessages(messages);
	const asked = questionOf(ticket);
	const [draft, setDraft] = useDraft(question.id);
	/** Pressed here, or shown again: the same ticket can stand open in the list too, which must not take the focus. */
	const began = useRef(draft.mode !== undefined);
	const [, setAnswered] = useLastAnswered();
	const action = useAction(held);
	const { use } = held.can;
	const { options = [], recommendedOption, questionDetail, reason, holdsUp, prototype } = question;
	const session = openThreadOf(ticket);
	const inWords = options.length === 0 || draft.mode === "answer";
	const picks = ({ label, recommended }: DecisionOption) =>
		recommendedOption === undefined ? recommended === true : label === recommendedOption;
	/** Nothing is built before it. */
	const design = prototype !== undefined;
	const text = draft.text.trim();
	const answer = async (choice: string, customText?: string) => {
		const result = await action.run((ctx) =>
			use!.answerDecision(
				{ taskId: ticket.id, questionId: question.id, choice, ...(customText === undefined ? {} : { customText }) },
				ctx,
			),
		);
		if (result.kind !== "done") return;
		setDraft({ text: "" });
		setAnswered(result.value.questions.find(({ id }) => id === question.id)?.answer?.decisionId);
	};
	const submitWords = () => {
		if (text !== "" && use !== undefined) void answer("", text);
	};
	return (
		<>
			<h4 data-selectable="">{(bare && asked?.rest) || asked?.words}</h4>
			{questionDetail === undefined ? null : (
				<p className={styles.quiet} data-selectable="">
					{questionDetail}
				</p>
			)}
			{design ? (
				<p className={styles.quiet} data-chief-design-waits="">
					{t(question.waitsFor === "person" ? "designWaits" : "designWaitsForChief")}
				</p>
			) : null}
			{design ? <DesignWishes prototype={prototype} ticket={ticket} /> : null}
			{prototype === undefined || session === null ? null : (
				<Prototype session={session} title={ticket.title} version={question.version} widget={prototype} />
			)}
			{question.at === ticket.latestReport?.at ? <Visuals held={held} ticket={ticket} /> : null}
			{inWords ? null : (
				<div className={styles.choices}>
					{options.map((option, at) => (
						<button
							className={styles.choice}
							data-chief-option={at + 1}
							disabled={use === undefined || action.pending}
							key={option.label}
							onClick={() => void answer(option.label)}
							type="button"
						>
							<b>{at + 1}</b>
							<span>
								<strong>{option.label}</strong>
								{picks(option) ? <em>{t("chiefsPick")}</em> : null}
								{option.detail === undefined ? null : <small>{option.detail}</small>}
							</span>
						</button>
					))}
					{use === undefined ? null : (
						<button
							className={styles.choice}
							data-chief-in-words=""
							onClick={() => {
								began.current = true;
								setDraft({ mode: "answer", text: "" });
							}}
							type="button"
						>
							<b>
								<Sign name="edit" />
							</b>
							<span className={styles.quiet}>{t(design ? "otherDirections" : "answerInWords")}</span>
						</button>
					)}
				</div>
			)}
			{reason === undefined ? null : <p className={styles.fact}>{t("chiefsReason", reason)}</p>}
			{holdsUp === undefined ? null : (
				<span className={styles.chip} data-chief-holds-up="" data-warm="">
					{t("holdsUp", holdsUp)}
				</span>
			)}
			<div className={styles.report}>
				<DesignRounds held={held} ticket={ticket} />
				<Activity ticket={ticket} />
			</div>
			{inWords && use !== undefined ? (
				<Words
					focus={draft.mode === "answer" && began.current}
					hint={t(design ? "whatElse" : "yourAnswer")}
					onChange={(next) => setDraft({ ...draft, text: next })}
					onSubmit={submitWords}
					value={draft.text}
				/>
			) : null}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				{inWords && use !== undefined ? (
					<>
						<Main data-chief-submit="" disabled={text === ""} onClick={submitWords} pending={action.pending}>
							{t("submit")}
						</Main>
						{options.length === 0 ? null : (
							<Act data-chief-choices="" onClick={() => setDraft({ text: "" })}>
								{t("backToChoices")}
							</Act>
						)}
					</>
				) : null}
				<OpenThread ticket={ticket} />
			</div>
		</>
	);
}

/** Whether a text is cut off where it stands. */
function useClamped() {
	const [clamped, setClamped] = useState(false);
	const measure = useCallback((at: HTMLElement | null) => {
		if (at === null) return undefined;
		const seen = new ResizeObserver(() => setClamped(at.scrollHeight > at.clientHeight + 1));
		seen.observe(at);
		return () => seen.disconnect();
	}, []);
	return [clamped, measure] as const;
}

/** What the directions have to follow, and what is built of them too. */
function DesignWishes({ ticket, prototype }: Pick<TicketProps, "ticket"> & Pick<TicketQuestion, "prototype">) {
	const { t } = useMessages(messages);
	const wishes = wishesInForce(ticket, prototype);
	return wishes.length === 0 ? null : (
		<div className={styles.wishes} data-chief-design-wishes="" data-selectable="">
			<p className={styles.quiet}>{t("wishesSoFar")}</p>
			<ul>
				{wishes.map(({ id, words }) => (
					<li key={id}>{words}</li>
				))}
			</ul>
		</div>
	);
}

/** What changed for the person and what shows it, with how that was made and checked folded away. */
export function Reported({ ticket, held, inPopup }: TicketProps & { readonly inPopup?: boolean }) {
	const { t } = useMessages(messages);
	const { latestReport: report, shipProblem } = ticket;
	const [clamped, measure] = useClamped();
	const briefing = report?.briefing;
	const words = briefing ?? report?.outcome;
	return (
		<div className={styles.report} data-selectable="">
			{words === undefined ? null : (
				<p
					className={styles.briefing}
					data-chief-briefing=""
					data-fallback={briefing === undefined ? "" : undefined}
					key={report?.revision ?? report?.at}
					ref={briefing === undefined ? measure : undefined}
				>
					{words}
				</p>
			)}
			<DesignChosen held={held} inPopup={inPopup} ticket={ticket} />
			<Visuals held={held} inPopup={inPopup} ticket={ticket} />
			{report && (
				<Technical
					outcome={briefing !== undefined || clamped ? report.outcome : undefined}
					report={report}
					ticket={ticket}
				/>
			)}
			{shipProblem === undefined ? null : isBlocked(ticket) ? (
				<Blocked problem={shipProblem} />
			) : (
				<p data-chief-ship-problem={shipProblem.reason} data-warm="">
					{t(REFUSAL_WORDS[shipProblem.reason])} <span className={styles.fact}>{shipProblem.said}</span>
				</p>
			)}
			<DesignRounds held={held} inPopup={inPopup} ticket={ticket} />
			<Activity ticket={ticket} />
		</div>
	);
}

/** A merge that waits for changes in its base's own checkout: what the person has to settle about it, if anything, and why. */
function Blocked({ problem: { reason, blockedBy, sessions = [], decision } }: { readonly problem: ShipProblem }) {
	const { t } = useMessages(messages);
	return (
		<div data-chief-ship-problem={reason} data-selectable="">
			{decision === undefined ? null : <h4>{decision}</h4>}
			<p className={styles.quiet}>
				{blockedBy === undefined
					? t("waitsForChanges")
					: t("blockedWhy", blockedBy.base, blockedBy.path, blockedBy.count)}
			</p>
			{blockedBy === undefined || blockedBy.overlapping === 0 ? null : (
				<p className={styles.quiet}>
					{t("blockedOverlaps", blockedBy.overlaps.join(", "), blockedBy.overlapping - blockedBy.overlaps.length)}
				</p>
			)}
			{sessions.length === 0 ? null : (
				<p className={styles.quiet}>{t("blockedSessions", sessions.map(({ name }) => name).join(", "))}</p>
			)}
		</div>
	);
}

/** The thread's own account. Bad news shows on the closed line too. */
function Technical({
	ticket,
	report,
	outcome,
}: {
	readonly ticket: Ticket;
	readonly report: NonNullable<TicketReport>;
	readonly outcome: string | undefined;
}) {
	const { t } = useMessages(messages);
	const { evidence, notVerified, followUps = [], commit, commits, testsPassed } = report;
	const [added, removed] = [report.diffAdded ?? 0, report.diffRemoved ?? 0];
	const checks = checksOf(ticket);
	const hasChecks = checks.current.length + checks.earlier.length > 0;
	const lacksCheck = checks.lacksRun && report.status === "done";
	const counts = [commits ? t("commits", commits) : "", testsPassed ? t("testsPassed", testsPassed) : ""];
	const lines = added + removed > 0 && (
		<span>
			<ins>+{added}</ins> <del>−{removed}</del>
		</span>
	);
	const texts = [
		["outcome", outcome],
		["evidence", evidence],
		["notVerified", notVerified],
	] as const;
	const facts = commit !== undefined || counts.some(Boolean) || lines !== false;
	if (texts.every(([, text]) => !text) && !hasChecks && followUps.length === 0 && !facts) return null;
	return (
		<details className={styles.details} data-chief-details="">
			<summary>
				<ChevronRightIcon />
				<span className={styles.strong}>{t("technicalDetails")}</span>
				{checks.required === 0 ? null : (
					<span data-warm={checks.unmet.length > 0 ? "" : undefined}>
						{t("checksPassed", checks.passed, checks.required)}
					</span>
				)}
				{lacksCheck ? <span data-warm="">{t("noRequiredCheck")}</span> : null}
				{lines}
				{notVerified ? <span data-chief-unchecked="">{t("notAllChecked")}</span> : null}
			</summary>
			<dl>
				{texts.slice(0, 2).map(([name, text]) =>
					text ? (
						<div data-chief-detail={name} key={name}>
							<dt>{t(name)}</dt>
							<dd>{text}</dd>
						</div>
					) : null,
				)}
				{(["current", "earlier"] as const).map((which) =>
					checks[which].length === 0 ? null : (
						<div data-chief-detail={which === "current" ? "checks" : "earlier-checks"} key={which}>
							<dt>{t(which === "current" ? "checks" : "earlierChecks")}</dt>
							{checks[which].map((check) => (
								<dd key={check.id}>
									<CheckRun check={check} commitNow={commit} holdsUp={checks.unmet.includes(check)} />
									{checks.replacedBy(check.id).map((run) => (
										<CheckRun check={run} key={run.id} />
									))}
								</dd>
							))}
						</div>
					),
				)}
				{notVerified ? (
					<div data-chief-not-verified="">
						<dt>{t("notVerified")}</dt>
						<dd>{notVerified}</dd>
					</div>
				) : null}
				{followUps.length === 0 ? null : (
					<div data-chief-detail="follow-ups">
						<dt>{t("followUps")}</dt>
						<dd>
							<ul>
								{followUps.map((each) => (
									<li key={each}>{each}</li>
								))}
							</ul>
						</dd>
					</div>
				)}
			</dl>
			{facts ? (
				<p className={styles.counts}>
					{commit === undefined ? null : (
						<span title={commit}>
							{t("commit")} <code>{commit.slice(0, 7)}</code>
						</span>
					)}
					{counts.map((count) => (count === "" ? null : <span key={count}>{count}</span>))}
					{lines}
				</p>
			) : null}
		</details>
	);
}

const RESULT_WORDS = { passed: "checkPassed", failed: "checkFailed", skipped: "checkSkipped" } as const;
const RESULT_SIGNS = { passed: "check", failed: "failed", skipped: "cancelled" } as const;
const PURPOSE_WORDS = {
	required: "checkRequired",
	optional: "checkOptional",
	informational: "checkInformational",
} as const;

/** One run. Only what keeps the work from passing review stands out. */
function CheckRun({
	check,
	commitNow,
	holdsUp = false,
}: {
	readonly check: TicketCheck;
	/** The commit it is held against; left out for a run that no longer counts. */
	readonly commitNow?: string | undefined;
	readonly holdsUp?: boolean;
}) {
	const { t } = useMessages(messages);
	const { command, result, purpose, detail, commit, supersededBy } = check;
	const isSuperseded = supersededBy !== undefined;
	const said = t(RESULT_WORDS[result]);
	const isOfEarlier = commit !== undefined && (isSuperseded || (commitNow !== undefined && commit !== commitNow));
	const applied = lastApplied(check);
	const why = !isSuperseded && isOfEarlier && applied?.commit === commitNow ? applied?.why : undefined;
	const words = () => {
		if (isSuperseded) return t("checkSuperseded", said);
		if (why !== undefined) return t("checkApplies");
		if (holdsUp && result === "passed") return t(commit === undefined ? "checkNoCommit" : "checkNotConfirmed");
		return purpose === "required" && result === "passed" ? said : t(PURPOSE_WORDS[purpose], said);
	};
	return (
		<div className={styles.check} data-chief-check={result} data-superseded={isSuperseded ? "" : undefined}>
			<Sign name={RESULT_SIGNS[result]} warm={holdsUp} />
			<div>
				<code>{command}</code> <span data-warm={holdsUp ? "" : undefined}>{words()}</span>
				{isOfEarlier ? (
					<span title={commit}>
						{" · "}
						{t("commit")} <code>{commit.slice(0, 7)}</code>
					</span>
				) : null}
				{detail === undefined ? null : <p>{detail}</p>}
				{why === undefined ? null : <p>{why}</p>}
			</div>
		</div>
	);
}

/** Why it goes on or doesn't, and what happened to it, the newest first: what the conversation leaves out stands here. */
function Activity({ ticket }: { readonly ticket: Ticket }) {
	const { history = [] } = ticket;
	const { t } = useMessages(messages);
	const newest = history.at(-1);
	if (newest === undefined) return <ConditionLine ticket={ticket} />;
	return (
		<>
			<ConditionLine ticket={ticket} />
			<details className={styles.details} data-chief-activity="">
				<summary>
					<ChevronRightIcon />
					<span className={styles.strong}>{t("activity")}</span>
					<span>{t(EVENT_WORDS[newest.kind])}</span>
				</summary>
				<ul className={styles.events} data-selectable="">
					{history.toReversed().map(({ kind, at, by, said }) => (
						<li data-chief-event={kind} key={`${at} ${kind}`}>
							<span>{by === undefined ? t(EVENT_WORDS[kind]) : t("eventBy", t(EVENT_WORDS[kind]), by)}</span>
							<TimeAgo at={at} className={styles.time} />
							{said === undefined ? null : <p>{said}</p>}
						</li>
					))}
				</ul>
			</details>
		</>
	);
}

/** What a thread reported, to accept or to send back; or why it could not ship. */
function Review({ ticket, held }: TicketProps) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useDraft(ticket.id);
	const began = useRef(draft.mode !== undefined);
	const action = useAction(held);
	const { use } = held.can;
	const { shipProblem, shipAs } = ticket;
	const returning = draft.mode === "return";
	const text = draft.text.trim();
	const giveBack = async () => {
		if (text === "") return;
		const result = await action.run((ctx) => use!.returnForFixes({ taskId: ticket.id, note: text }, ctx));
		if (result.kind === "done") setDraft({ text: "" });
	};
	const shipIn = (how: "merge" | "pull") => () =>
		void action.run((ctx) => use!.shipAs({ taskId: ticket.id, how }, ctx));
	const how = shipAs === "pull" ? "pull" : "merge";
	return (
		<>
			<Reported held={held} ticket={ticket} />
			{returning && use !== undefined ? (
				<Words
					focus={began.current}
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
						{shipProblem === undefined ? (
							<Main
								data-chief-accept=""
								onClick={() => void action.run((ctx) => use.accept({ taskId: ticket.id }, ctx))}
								pending={action.pending}
							>
								{t(ticket.latestReport?.commit === undefined ? "accept" : "acceptAndMerge")}
							</Main>
						) : isBlocked(ticket) ? (
							<Main
								data-chief-keep-waiting=""
								onClick={() =>
									void action.run((ctx) => use.askAboutMerge({ taskId: ticket.id, question: null }, ctx))
								}
								pending={action.pending}
							>
								{t("keepWaiting")}
							</Main>
						) : (
							<>
								<Main data-chief-ship-again="" onClick={shipIn(how)} pending={action.pending}>
									{t("shipAgain")}
								</Main>
								<Act
									data-chief-ship-other=""
									disabled={action.pending}
									look="line"
									onClick={shipIn(how === "pull" ? "merge" : "pull")}
								>
									{t(how === "pull" ? "mergeInstead" : "pullInstead")}
								</Act>
							</>
						)}
						<Act
							data-chief-return=""
							look="line"
							onClick={() => {
								began.current = true;
								setDraft({ mode: "return", text: "" });
							}}
						>
							{t("returnForFixes")}
						</Act>
					</>
				)}
				<OpenThread ticket={ticket} />
			</div>
		</>
	);
}

/** A reason without its full stop, to stand inside a sentence. */
const unended = (why: string) => why.trim().replace(/\.$/, "");

/** Why its design comes first or doesn't, unless a rule went over that reason. */
const whyDesigned = ({ design }: Pick<Ticket, "design">, isFirst: boolean) =>
	design?.first === isFirst ? unended(design.why) : "";

/** How a ticket that has started is done, which is settled now. */
function Settled({ ticket, setup: { rules, models } }: { readonly ticket: Ticket; readonly setup: Setup }) {
	const { t } = useMessages(messages);
	const model = ticket.model ?? (rules && modelOf(ticket, rules));
	const isFirst = comesFirst(ticket);
	const { when, variants } = designRulesOf(ticket);
	return (
		<p className={styles.fact} data-chief-fixed="">
			{t(
				"setWhenStarted",
				t(SLOT_WORDS[ticket.slot][0]),
				model === undefined ? "" : models.nameOf(model),
				t(MODE_SAYS[ticket.mode]),
			)}
			{ticket.deploy === undefined ? null : ` ${t("setupDeploy", ticket.deploy)}`}
			{ticket.design === undefined && ticket.designRules === undefined ? null : (
				<>
					{" "}
					{t("setupDesign", t(DESIGN_WORDS[isFirst ? "first" : "settled"][2]), whyDesigned(ticket, isFirst))}{" "}
					<span data-chief-design-rules="">
						{t("setupPrototypes", t(WHEN_WORDS[when][2]), t("variantCount", variants), t(chooserWords(ticket)))}
					</span>
				</>
			)}
		</p>
	);
}

/** A thread that works, or that failed: what it was told, what it does, and a word to it. */
export function Work({ ticket, held, setup }: TicketProps & { readonly setup: Setup }) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useDraft(ticket.id);
	const action = useAction(held);
	const { use } = held.can;
	const failed = ticket.workState === "failed";
	const stop = t(failed ? "closeTicket" : "stopThread");
	const text = draft.text.trim();
	const send = async () => {
		if (text === "") return;
		const result = await action.run((ctx) => use!.sendToChild({ taskId: ticket.id, text }, ctx));
		if (result.kind === "done") setDraft({ text: "" });
	};
	return (
		<>
			{isBlocked(ticket) ? <Blocked problem={ticket.shipProblem!} /> : null}
			<Brief ticket={ticket} />
			{failed ? <Visuals held={held} ticket={ticket} /> : null}
			{ticket.reviewNote === undefined ? null : (
				<p className={styles.quiet} data-selectable="">
					<strong>{t("whatToFix")}</strong> {ticket.reviewNote}
				</p>
			)}
			<Settled setup={setup} ticket={ticket} />
			{ticket.questions.some(isUndecided) ? (
				<p className={styles.quiet} data-chief-next-round="">
					{t("nextRound")}
				</p>
			) : null}
			<DesignChosen held={held} ticket={ticket} />
			<DesignWishes ticket={ticket} />
			{ticket.branch === null ? null : <BranchChip branch={ticket.branch} />}
			<DesignRounds held={held} ticket={ticket} />
			<Activity ticket={ticket} />
			{use === undefined || ticket.childSession === null ? null : (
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
				{use === undefined || !failed ? null : (
					<Act
						data-chief-start-again=""
						disabled={action.pending}
						look="line"
						onClick={() => void action.run((ctx) => use.startQueued({ taskId: ticket.id }, ctx))}
					>
						{t("startAgain")}
					</Act>
				)}
				<OpenThread look="line" ticket={ticket} />
				{use === undefined ? null : (
					<ConfirmPopover
						act={stop}
						data={{ "data-chief-cancel-confirm": "" }}
						onConfirm={async (ctx) => {
							await use.cancel({ taskId: ticket.id }, ctx);
						}}
						text={ticket.title}
						title={stop}
						trigger={
							<button className={styles.act} data-chief-cancel="" data-look="plain" type="button">
								{stop}
							</button>
						}
					/>
				)}
			</div>
		</>
	);
}

/** Moves a ticket to where `to` says among all that wait. */
export function useMoveTicket(held: HeldChief) {
	const action = useAction(held);
	const { use } = held.can;
	const queue = queuedIn(held.data.overview).map(({ id }) => id);
	return {
		queue,
		error: action.error,
		move:
			use === undefined
				? undefined
				: (id: string, to: number) => {
						const others = queue.filter((each) => each !== id);
						return action.overlap((ctx) => use.reorderQueue({ taskIds: others.toSpliced(to, 0, id) }, ctx));
					},
	};
}

function MoveActs({ ticket, held }: TicketProps) {
	const { t } = useMessages(messages);
	const { queue, move, error } = useMoveTicket(held);
	const at = queue.indexOf(ticket.id);
	if (move === undefined) return null;
	/** A row that moves in the page loses the focus. */
	const step = (by: -1 | 1) => async (event: MouseEvent<HTMLButtonElement>) => {
		const button = event.currentTarget;
		await move(ticket.id, at + by);
		requestAnimationFrame(() => button.focus({ preventScroll: true }));
	};
	return (
		<>
			<button
				aria-label={t("moveUp")}
				className={styles.iconButton}
				data-chief-up=""
				disabled={at <= 0}
				onClick={step(-1)}
				title={t("moveUp")}
				type="button"
			>
				<ArrowUpwardIcon />
			</button>
			<button
				aria-label={t("moveDown")}
				className={styles.iconButton}
				data-chief-down=""
				disabled={at === queue.length - 1}
				onClick={step(1)}
				title={t("moveDown")}
				type="button"
			>
				<ArrowDownwardIcon />
			</button>
			<ErrorLine text={error} />
		</>
	);
}

/** Text that is changed where it stands, and saved once it is left. */
function Written({
	name,
	label,
	value,
	onChange,
	onSave,
	lines = 1,
}: {
	readonly name: string;
	readonly label: string;
	readonly value: string;
	readonly onChange: (text: string) => void;
	readonly onSave: SaveTicket;
	readonly lines?: number;
}) {
	return (
		<textarea
			aria-label={label}
			className={styles.area}
			data-chief-edit={name}
			onBlur={() => void onSave()}
			onChange={(event) => onChange(lines === 1 ? event.target.value.replace(/\n/g, " ") : event.target.value)}
			onKeyDown={(event) => {
				if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
				if (lines > 1 && !(event.metaKey || event.ctrlKey)) return;
				event.preventDefault();
				event.currentTarget.blur();
			}}
			placeholder={label}
			rows={lines}
			value={value}
		/>
	);
}

/** Saves what was changed, and answers the ticket as it then is; `undefined` where it could not. */
export type SaveTicket = () => Promise<Ticket | undefined>;

/** Doesn't hide a ticket with changes that could not be saved. */
export function useTicketExit<T>(set: (next: T) => void) {
	const save = useRef<SaveTicket>(null);
	const leave = useCallback(
		async (next: T) => {
			if (save.current === null || (await save.current()) !== undefined) set(next);
		},
		[set],
	);
	return [save, leave] as const;
}

/** What was not saved while the ticket could be changed, to copy or to tell its thread. */
export function UnsavedTicket({
	ticket,
	why = "unsavedStarted",
}: {
	readonly ticket: Ticket;
	readonly why?: "unsavedStarted" | "unsavedNoAccess";
}) {
	const { t } = useMessages(messages);
	const { draft, setDraft } = useTicketDraft(ticket.id);
	if (draft === undefined) return null;
	const { title, goal } = draft.changes;
	return (
		<div className={styles.unsaved} data-chief-unsaved="">
			<ErrorLine text={t(why)} />
			{[title, goal].map((text, at) =>
				text ? (
					<p data-selectable="" key={at === 0 ? "title" : "goal"}>
						{text}
					</p>
				) : null,
			)}
			<div className={styles.acts}>
				<Act data-chief-discard="" onClick={() => setDraft(undefined)}>
					{t("discardChanges")}
				</Act>
			</div>
		</div>
	);
}

const NO_TITLE = { message: messages.message("errorTicketTitle") };

/** A ticket that waits, as a sentence whose words are its controls. */
export function TicketEditor({
	ticket,
	held,
	setup,
	saveRef,
}: TicketProps & { readonly setup: Setup; readonly saveRef: Ref<SaveTicket | null> }) {
	const { t } = useMessages(messages);
	const standingWords = useStandingWords();
	const action = useAction(held);
	const { draft, setDraft, read } = useTicketDraft(ticket.id);
	const [edits, setEdits] = useState(false);
	const queued = useRef<TicketChanges>(undefined);
	const acts = useRef<HTMLDivElement>(null);
	const saving = useRef<ReturnType<SaveTicket>>(undefined);
	const fields = draft?.changes ?? {};
	const failed = draft?.failed;
	const { overview: board } = held.data;
	const { use } = held.can;
	const edit = (patch: TicketChanges) =>
		setDraft((now = { base: ticket, changes: {} }) => ({ ...now, changes: { ...now.changes, ...patch } }));
	const save: SaveTicket = async () => {
		const now = read();
		if (now === undefined) return ticket;
		if (now.failed !== undefined || use === undefined) return undefined;
		queued.current = now.changes;
		// Each write follows the one before it, never a revision from elsewhere. Typing alone queues none.
		saving.current ??= action
			.overlap(async (ctx) => {
				let { base } = now;
				while (queued.current !== undefined) {
					const changes = queued.current;
					queued.current = undefined;
					const patch = { ...changes };
					if (patch.title !== undefined) {
						patch.title = patch.title.trim();
						if (patch.title === "") throw invalid("args", "chief: a ticket needs a title", NO_TITLE);
						if (base.title === base.goal) patch.goal ??= patch.title;
					}
					if (patch.goal !== undefined) patch.goal = patch.goal.trim() || patch.title || base.title;
					base = await use.setTicket({ ...patch, taskId: ticket.id, expectedRevision: base.updatedAt }, ctx);
					const saved = base;
					// Leaving the field and pressing Start ask for the same save.
					if (queued.current === changes) queued.current = undefined;
					setDraft((latest) => (latest?.changes === changes ? undefined : latest && { ...latest, base: saved }));
				}
				return read() === undefined ? base : undefined;
			})
			.then((result) => {
				saving.current = undefined;
				if (result.kind === "done") return result.value;
				queued.current = undefined;
				setDraft((latest) => latest && { ...latest, failed: result.error });
				return undefined;
			});
		return saving.current;
	};
	// Who can no longer save may still leave: the draft stays.
	useImperativeHandle<SaveTicket | null, SaveTicket | null>(saveRef, () => (use === undefined ? null : save));
	if (use === undefined)
		return (
			<>
				<UnsavedTicket ticket={ticket} why="unsavedNoAccess" />
				<Brief ticket={ticket} />
			</>
		);
	const change = (patch: TicketChanges) => {
		edit(patch);
		void save();
	};
	/** The button goes once the ticket is first, so its row takes the focus. */
	const expedite = async () => {
		const row = acts.current?.closest("[data-chief-ticket]");
		const result = await action.run((ctx) => use.expedite({ taskId: ticket.id }, ctx));
		if (result.kind !== "done") return;
		requestAnimationFrame(() =>
			row?.querySelector<HTMLElement>("[data-chief-unfold]")?.focus({ preventScroll: true }),
		);
	};
	const writing = edits || fields.title !== undefined || fields.goal !== undefined;
	const waitsBehind = queuedIn(board)[0]?.id !== ticket.id;
	const holds = fields.holdQueue ?? ticket.holdQueue === true;
	const standing = standingOf(board, ticket, setup.rules?.start ?? "self");
	return (
		<>
			{writing ? (
				<>
					<Written
						label={t("title")}
						name="title"
						onChange={(title) => edit({ title })}
						onSave={save}
						value={fields.title ?? ticket.title}
					/>
					<Written
						label={t("goalHint")}
						lines={3}
						name="goal"
						onChange={(goal) => edit({ goal })}
						onSave={save}
						value={fields.goal ?? (ticket.goal === ticket.title ? "" : ticket.goal)}
					/>
				</>
			) : ticket.goal === ticket.title ? null : (
				<p className={styles.message}>{ticket.goal}</p>
			)}
			<Brief goal={false} ticket={ticket} />
			{setup.rules === undefined ? null : (
				<SetupSentence
					board={board}
					change={change}
					edit={edit}
					fields={fields}
					onSave={() => void save()}
					rules={setup.rules}
					setup={setup}
					ticket={ticket}
				/>
			)}
			<ErrorLine text={failed ?? action.error} />
			{failed === undefined ? null : (
				<>
					<p className={styles.fact}>{t("savedTicket", ticket.title, ticket.goal)}</p>
					<div className={styles.acts}>
						<Act
							data-chief-retry=""
							look="line"
							onClick={() => {
								setDraft((latest) => latest && { base: ticket, changes: latest.changes });
								void save();
							}}
						>
							{t("save")}
						</Act>
						<Act data-chief-discard="" onClick={() => setDraft(undefined)}>
							{t("discardChanges")}
						</Act>
					</div>
				</>
			)}
			<div className={styles.acts} ref={acts}>
				{ticket.condition?.kind === "waiting" && ticket.condition.on !== "start" ? (
					<ConditionLine ticket={ticket} />
				) : null}
				{cantStart(standing) ? (
					ticket.condition === undefined ? (
						<span className={styles.fact}>{standingWords(standing)}</span>
					) : null
				) : (
					<Act
						data-chief-start={ticket.id}
						disabled={action.pending || failed !== undefined}
						look="line"
						onClick={() =>
							void action.run(async (ctx) => {
								const saved = await save();
								if (saved !== undefined)
									await use.startQueued({ taskId: ticket.id, expectedRevision: saved.updatedAt }, ctx);
							})
						}
					>
						{t("startNow")}
					</Act>
				)}
				<Act data-chief-hold={holds ? "on" : "off"} onClick={() => change({ holdQueue: !holds })}>
					{t(holds ? "release" : "hold")}
				</Act>
				{waitsBehind ? (
					<Act data-chief-expedite="" disabled={action.pending} onClick={() => void expedite()}>
						{t("expedite")}
					</Act>
				) : null}
				<span className={styles.edits}>
					<button
						aria-label={t("editTicket")}
						aria-pressed={writing}
						className={styles.iconButton}
						data-chief-write=""
						onClick={() => setEdits(!writing)}
						title={t("editTicket")}
						type="button"
					>
						<Sign name="edit" />
					</button>
					<MoveActs held={held} ticket={ticket} />
					<ConfirmPopover
						act={t("deleteTicket")}
						data={{ "data-chief-delete-confirm": "" }}
						onConfirm={async (ctx) => {
							await use.deleteQueued({ taskId: ticket.id }, ctx);
							setDraft(undefined);
						}}
						text={ticket.title}
						title={t("deleteTicket")}
						trigger={
							<button
								aria-label={t("deleteTicket")}
								className={styles.iconButton}
								data-chief-delete-ticket=""
								title={t("deleteTicket")}
								type="button"
							>
								<DeleteIcon />
							</button>
						}
					/>
				</span>
			</div>
		</>
	);
}

const NO_RULES: OwnDesignRules = {};

function SetupSentence({
	ticket,
	fields,
	board,
	rules,
	setup: { ways, models },
	change,
	edit,
	onSave,
}: {
	readonly ticket: Ticket;
	readonly fields: TicketChanges;
	readonly board: HeldChief["data"]["overview"];
	readonly rules: Rules;
	readonly setup: Setup;
	readonly change: (patch: TicketChanges) => void;
	/** As `change`, but saved only with `onSave`: a ticket must not start between two choices that belong together. */
	readonly edit: (patch: TicketChanges) => void;
	readonly onSave: () => void;
}) {
	const { t } = useMessages(messages);
	const { t: tOrchestrate } = useMessages(orchestrateMessages);
	const chosen = fields.slot ?? ticket.slot;
	const why = unended(fields.slotWhy ?? ticket.slotWhy ?? "");
	const heavy = fields.slot === undefined && ticket.heavy;
	const named = fields.model === undefined ? (namedModel({ ...ticket, heavy }, rules) ?? null) : fields.model;
	const mode = fields.mode ?? ticket.mode;
	const { asked: _asked, ...changed } = fields.designRules ?? {};
	const own = changeDesignRules(ticket.designRules, changed) ?? NO_RULES;
	const drawn = { ...ticket, design: fields.design ?? ticket.design, designRules: own };
	const isFirst = comesFirst(drawn, rules.designRules);
	const designed = isFirst ? "first" : "settled";
	const { when, variants } = designRulesOf(drawn, rules.designRules);
	const { whens, approvers } = useDesignChoices();
	const changeOwn = (patch: NonNullable<TicketChanges["designRules"]>) =>
		change({ designRules: { ...fields.designRules, ...patch } });
	const ship = (fields.ship === undefined ? ticket.ship : fields.ship) ?? undefined;
	const waitsOn = [(fields.dependsOn === undefined ? ticket.dependsOn : fields.dependsOn) ?? []].flat();
	const model = named ?? rules.models[chosen];
	const ships = useShipChoices(ways);
	const says = SHIP_WORDS[ship ?? rules.ship][2];
	const open = Object.values(board.tasks).filter(
		({ id, workState }) =>
			waitsOn.includes(id) ||
			ticket.dependsOn?.includes(id) ||
			(workState !== "resolved" && workState !== "cancelled" && !wouldCycle(board, ticket.id, id)),
	);
	const SlotWord = (
		<Pop
			key="slot"
			label={t("slot")}
			name="slot"
			trigger={named === null ? t(SLOT_WORDS[chosen][0]) : models.nameOf(model)}
		>
			<Radios
				choices={TICKET_SLOTS.map((id) => ({
					id,
					name: t(SLOT_WORDS[id][0]),
					does: `${t(SLOT_WORDS[id][1])} · ${models.nameOf(rules.models[id])}`,
				}))}
				chosen={named === null ? chosen : undefined}
				label={t("slot")}
				name="slot"
				onChoose={(id) => change({ slot: id, slotWhy: "", model: null })}
			/>
			<div className={styles.otherModel} data-chief-model="">
				<span>{t("otherModel")}</span>
				<ModelPicker
					models={models.offered.kind === "ready" ? models.offered.rows : undefined}
					onChange={(choice: ModelChoice) => change({ model: choice })}
					value={model}
					variant="ghost"
				/>
			</div>
		</Pop>
	);
	const ModeWord = (
		<Pop key="mode" label={t("mode")} name="mode" trigger={t(MODE_SAYS[mode])}>
			<Radios
				choices={MODES.map((id) => ({
					id,
					name: tOrchestrate(MODE_WORDS[id][0]),
					does: tOrchestrate(MODE_WORDS[id][1]),
				}))}
				chosen={mode}
				label={t("mode")}
				name="mode"
				onChoose={(id) => change({ mode: id })}
			/>
		</Pop>
	);
	const DesignWords = (
		<>
			<Sentence
				slots={[
					<Pop key="design" label={t("design")} name="design" trigger={t(DESIGN_WORDS[designed][2])}>
						<Radios
							choices={(["first", "settled"] as const).map((id) => ({
								id,
								name: t(DESIGN_WORDS[id][0]),
								does: t(DESIGN_WORDS[id][1]),
							}))}
							chosen={designed}
							label={t("design")}
							name="design"
							onChoose={(id) => change({ design: { first: id === "first", why: "" } })}
						/>
					</Pop>,
				]}
				text={t("setupDesign", slot(0), whyDesigned(drawn, isFirst))}
			/>{" "}
			<span data-chief-design-rules="">
				<Sentence
					slots={[
						<Pop
							key="when"
							label={t("designWhen")}
							name="design-when"
							own={own.when !== undefined}
							trigger={t(WHEN_WORDS[when][2])}
						>
							<Radios<typeof when | "">
								choices={[
									{ id: "", name: t("asTheProject"), does: t(WHEN_WORDS[rules.designRules.when][0]) },
									...whens,
								]}
								chosen={own.when ?? ""}
								label={t("designWhen")}
								name="design-when"
								onChoose={(id) => changeOwn({ when: id === "" ? null : id })}
							/>
						</Pop>,
						<Pop
							key="variants"
							label={t("designVariants")}
							name="design-variants"
							own={own.variants !== undefined}
							trigger={t("variantCount", variants)}
						>
							<Radios<(typeof VARIANTS)[number] | "">
								choices={[
									{ id: "", name: t("asTheProject"), does: t("variantCount", rules.designRules.variants) },
									...VARIANTS.map((id) => ({ id, name: t("variantCount", Number(id)) })),
								]}
								chosen={own.variants === undefined ? "" : (String(own.variants) as (typeof VARIANTS)[number])}
								label={t("designVariants")}
								name="design-variants"
								onChoose={(id) => changeOwn({ variants: id === "" ? null : Number(id) })}
							/>
						</Pop>,
						<Pop
							key="approver"
							label={t("designApprover")}
							name="design-approver"
							own={own.approver !== undefined}
							trigger={t(chooserWords(drawn, rules.designRules))}
						>
							<Radios<DesignRules["approver"] | "">
								choices={[
									{
										id: "",
										name: t("asTheProject"),
										does: t(APPROVER_WORDS[rules.designRules.approver][0]),
									},
									...approvers,
								]}
								chosen={own.approver ?? ""}
								label={t("designApprover")}
								name="design-approver"
								onChoose={(id) => changeOwn({ approver: id === "" ? null : id })}
							/>
						</Pop>,
					]}
					text={t("setupPrototypes", slot(0), slot(1), slot(2))}
				/>
			</span>{" "}
		</>
	);
	return (
		<p className={styles.sentence} data-chief-setup="">
			<Sentence
				slots={[SlotWord, ticket.deploy === undefined ? ModeWord : t(MODE_SAYS[mode])]}
				text={
					named === null
						? t("setupSlot", slot(0), why, models.nameOf(model), slot(1))
						: t("setupNamed", slot(0), slot(1))
				}
			/>{" "}
			{ticket.deploy === undefined ? DesignWords : `${t("setupDeploy", ticket.deploy)} `}
			<Sentence
				slots={[
					<Pop key="ship" label={t("whenDone")} name="ship" own={ship !== undefined} trigger={t(says)}>
						<Radios<Ship | "">
							choices={[{ id: "", name: t("asTheProject"), does: t(SHIP_WORDS[rules.ship][0]) }, ...ships]}
							chosen={ship ?? ""}
							label={t("whenDone")}
							name="ship"
							onChoose={(id) => change({ ship: id === "" ? null : id })}
						/>
					</Pop>,
				]}
				text={t("setupShip", slot(0))}
			/>{" "}
			<Sentence
				slots={[
					<Pop
						key="waits"
						label={t("dependsOn")}
						name="depends-on"
						onClose={onSave}
						trigger={
							waitsOn.length === 0
								? t("noOther")
								: waitsOn.length === 1
									? (board.tasks[waitsOn[0]!]?.title ?? "")
									: t("severalOthers", waitsOn.length)
						}
					>
						{open.length === 0 ? <p className={styles.fact}>{t("nothingToWaitOn")}</p> : null}
						<Checks
							choices={open.map(({ id, title, workState }) => ({
								id,
								name: title,
								does:
									workState === "cancelled"
										? t("wasCancelled")
										: workState === "resolved"
											? t("wasResolved")
											: undefined,
							}))}
							chosen={waitsOn}
							label={t("dependsOn")}
							name="depends-on"
							onChoose={(ids) => edit({ dependsOn: [...ids] })}
						/>
					</Pop>,
				]}
				text={t("setupWaits", slot(0))}
			/>
		</p>
	);
}
