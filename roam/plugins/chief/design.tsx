// A ticket's design beside its work: the direction that was chosen, and each round with what was shown and said.
import { ChevronRightIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import styles from "./chief.module.css";
import type { DesignFeedback, DesignRound, Ticket } from "./contract.ts";
import { answerOf, approvedRounds, isApproved, placeOf } from "./design-rounds.ts";
import { agreedIn, SIDES } from "./fidelity.ts";
import { messages } from "./messages.ts";
import type { HeldChief } from "./page-state.ts";
import { SavedPrototype } from "./prototype.tsx";
import { Gallery, useProof } from "./visuals.tsx";

type DesignProps = {
	readonly ticket: Ticket;
	readonly held: HeldChief;
	/** See `Visuals`. */
	readonly inPopup?: boolean;
};

/** Which direction of its prototype the ticket builds, and that prototype as it was then. */
export function DesignChosen({ ticket, held, inPopup }: DesignProps) {
	const { t } = useMessages(messages);
	const { designChoice } = ticket;
	const approved = approvedRounds(ticket);
	if (approved.length === 0)
		return designChoice === undefined ? null : (
			<p className={styles.fact} data-chief-design-chosen="" data-selectable="">
				{t("designChosen", designChoice.choice, designChoice.by)}
			</p>
		);
	return approved.map((round) => (
		<div className={styles.chosenDesign} data-chief-design-chosen={round.id} key={round.id}>
			<span className={styles.fact} data-selectable="">
				{approved.length === 1
					? t("designChosen", answerOf(round)!.choice, answerOf(round)!.by)
					: t("designChosenFor", answerOf(round)!.choice, answerOf(round)!.by, round.question)}
			</span>
			<SavedRound held={held} inPopup={inPopup} label={t("openChosenDesign")} round={round} ticket={ticket} />
			<Compared round={round} ticket={ticket} />
		</div>
	));
}

const SIDE_WORDS = { sizes: "designSizes", states: "designStates", interactions: "designInteractions" } as const;

/** What Chief found of the work beside its design. Only what differs, or is not shown, is said in full. */
function Compared({ ticket, round }: { readonly ticket: Ticket; readonly round: DesignRound }) {
	const { t } = useMessages(messages);
	const verdict = ticket.review?.designs?.find((each) => each.round === round.id);
	if (verdict === undefined) return null;
	const told = SIDES.filter((side) => !["matches", "none"].includes(verdict[side].result));
	const isUnlike = told.some((side) => verdict[side].result !== "agreed");
	return (
		<div
			className={styles.compared}
			data-chief-compared={isUnlike ? "unlike" : told.length > 0 ? "agreed" : "matches"}
			data-selectable=""
		>
			<p className={styles.fact}>
				{t(isUnlike ? "designUnlike" : told.length > 0 ? "designAgreed" : "designMatches")}
			</p>
			{told.length === 0 ? null : (
				<ul>
					{told.map((side) => (
						<li key={side}>
							<strong>{t(SIDE_WORDS[side])}</strong>{" "}
							{verdict[side].result === "agreed"
								? agreedIn(ticket, round, side, verdict[side])
										.map(({ differs }) => differs)
										.join(" ")
								: verdict[side].note}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

type SavedRoundProps = DesignProps & {
	readonly round: DesignRound;
	/** What the button says where it opens the chosen direction. */
	readonly label?: string;
	/** See `SavedPrototype`. */
	readonly name?: string;
};

/** The button to a round's own prototype, open on what was chosen. A page without that direction is not shown as it. */
function SavedRound({ round, label, name, ...props }: SavedRoundProps) {
	const { t } = useMessages(messages);
	const { page } = round;
	const answer = answerOf(round);
	const place = placeOf(round);
	if (page === undefined) return <p className={styles.fact}>{t("roundNoPage")}</p>;
	return (
		<>
			{answer === undefined || answer.choice === "" || place !== undefined ? null : (
				<p className={styles.fact} data-chief-not-in-prototype="" data-selectable="">
					{t("notInPrototype", answer.choice)}
				</p>
			)}
			<SavedPrototype
				{...props}
				label={place === undefined || label === undefined ? t("roundOpen") : label}
				name={name}
				page={page}
				place={place}
			/>
		</>
	);
}

/** Each round, also one whose question still waits: its card has the thread's widget and the latest report's pictures. */
export function DesignRounds(props: DesignProps) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const { designRounds = [] } = props.ticket;
	const rounds = designRounds.map((round, at) => ({ round, place: at + 1 })).reverse();
	if (rounds.length === 0) return null;
	return (
		<details
			className={styles.details}
			data-chief-design-rounds=""
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary>
				<ChevronRightIcon />
				<span className={styles.strong}>{t("designRounds")}</span>
				<span>{rounds.length}</span>
			</summary>
			{open ? <Rounds {...props} rounds={rounds} /> : null}
		</details>
	);
}

function Rounds({
	ticket,
	held,
	inPopup,
	rounds,
}: DesignProps & { readonly rounds: readonly { readonly round: DesignRound; readonly place: number }[] }) {
	const { t } = useMessages(messages);
	const proof = useProof(held, ticket);
	return (
		<ol className={styles.rounds} data-selectable="">
			{rounds.map(({ round, place }) => {
				const { id, at, question, questionDetail, options = [], feedback, visuals = [] } = round;
				const answer = answerOf(round);
				const approved = isApproved(ticket, round);
				const waits = ticket.questions.some((each) => each.id === id && each.answer === undefined);
				return (
					<li data-chief-round={id} key={id}>
						<header>
							<strong>{t("designRound", place)}</strong>
							{approved ? (
								<span className={styles.approved} data-chief-round-approved="">
									{t("roundApproved")}
								</span>
							) : null}
							<TimeAgo at={at} className={styles.time} />
						</header>
						<p>{question}</p>
						{questionDetail === undefined ? null : <p className={styles.fact}>{questionDetail}</p>}
						{feedback.map((said) => (
							<Said key={said.decisionId} said={said} />
						))}
						{answer === undefined ? (
							<p data-chief-round-open="">{t(waits ? "roundWaits" : "roundReplaced")}</p>
						) : null}
						{answer === undefined || answer.choice === "" || approved ? null : (
							<p className={styles.fact}>{t("roundNoLonger")}</p>
						)}
						<ul>
							{options.map(({ label, detail }) => (
								<li data-chosen={answer?.choice === label ? "" : undefined} key={label}>
									<strong>{label}</strong>
									{detail === undefined ? null : <span className={styles.fact}>{detail}</span>}
								</li>
							))}
						</ul>
						<SavedRound
							held={held}
							inPopup={inPopup}
							name={t("openRound", place)}
							round={round}
							ticket={ticket}
						/>
						{visuals.length === 0 ? null : <Gallery inPopup={inPopup} proof={proof} visuals={visuals} />}
					</li>
				);
			})}
		</ol>
	);
}

/** One thing that was said of a round, also where it counts no more. */
function Said({
	said: { choice, customText, how, directions = [], by, takenBack },
}: {
	readonly said: DesignFeedback;
}) {
	const { t } = useMessages(messages);
	const names = directions.join(" + ");
	return (
		<p data-chief-round-said={takenBack === true ? "taken-back" : ""}>
			{choice !== ""
				? t("roundChosen", choice, by)
				: how === "riff"
					? t("roundRiff", by, names)
					: how === "combine"
						? t("roundCombine", by, names)
						: t(how === "restart" ? "roundRestart" : "roundOther", by)}
			{takenBack === true ? <span className={styles.approved}>{t("roundTakenBack")}</span> : null}
			{customText === undefined ? null : <q>{customText}</q>}
		</p>
	);
}
