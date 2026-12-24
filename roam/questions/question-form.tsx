// The questions as a person answers them: in the card above the message box, and in the Inbox's and a card's sheet.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { announce, Button } from "@earendil-works/elanor-react";
import {
	ArrowUpwardIcon,
	CheckIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { Answered, Asked, Option, Question } from "./contract.ts";
import { DockedContext } from "./docked.ts";
import { answerOf, type Choice, isAnswered, nextOpen, useDraft, withPick, withText } from "./draft.ts";
import { MessageInstead } from "./message-instead.tsx";
import { messages } from "./messages.ts";
import { layoutOf } from "./preview.ts";
import { Preview } from "./preview-text.tsx";
import styles from "./questions.module.css";
import { Recap } from "./recap.tsx";

type Props = RequestFormProps<Asked, Answered>;

/** Keys this soon after the card took the focus were meant for the message box. */
const SETTLE_MS = 500;
/** Three tiles need this much room, in pixels. */
const TILES_WIDTH = 520;

export function QuestionForm(props: Props) {
	const { compact, status, canAnswer, refreshing, pending } = props;
	if (compact) return <Recap {...props} />;
	if (status !== "open") return <Recap {...props} />;
	return canAnswer || refreshing || pending ? <OpenQuestions {...props} /> : null;
}

function OpenQuestions({ request, input, why, canAnswer, pending, failed, answer, decline }: Props) {
	const { t } = useMessages(messages);
	const docked = useContext(DockedContext);
	const draft = useDraft(request, input);
	const { questions } = input;
	const { at, choice, choices, folded } = draft;
	const question = questions[at]!;
	const options = question.options ?? [];
	const several = questions.length > 1;
	const card = useRef<HTMLElement>(null);
	const width = useWidth(card);
	const measured = layoutOf(question);
	const layout = measured === "tiles" && width < TILES_WIDTH ? "beside" : measured;
	const touch = useTouch();
	// A pick answers at once, unless there may be more of them or a tap is what shows the preview.
	const atOnce = question.multiSelect !== true && !(layout === "beside" && touch);
	const [pointed, setPointed] = useState<{ readonly at: number; readonly option: number }>();
	const chosen = options.findIndex(({ label }) => choice.selected.includes(label));
	const suggested = options.findIndex(({ recommended }) => recommended === true);
	const current = pointed?.at === at ? pointed.option : Math.max(chosen, chosen < 0 ? suggested : 0, 0);
	const heading = useId();
	const settled = useRef(0);
	/** Whether the last press in the card was a key: only then does the focus show its ring. */
	const byKey = useRef(false);
	const next = nextOpen(choices, at);
	const busy = pending || !canAnswer;

	const focusOption = (option: number) => {
		setPointed({ at, option });
		const row = card.current?.querySelectorAll<HTMLElement>("[data-question-option]")[option];
		row?.focus({ focusVisible: byKey.current } as FocusOptions);
	};
	const focusField = () => card.current?.querySelector<HTMLElement>("[data-question-own]")?.focus();
	const focusCard = () => (options.length === 0 ? focusField() : focusOption(current));

	const close = (words: string) => {
		if (card.current) announce(words, card.current);
		if (card.current?.contains(document.activeElement)) docked?.leave();
	};
	const send = (final: readonly Choice[]) => {
		if (busy) return;
		close(t("sent"));
		void answer(answerOf(input, final));
	};
	const dismiss = (
		<button
			className={styles.link}
			data-question-dismiss=""
			disabled={busy}
			onClick={() => {
				close(t("dismissed"));
				void decline();
			}}
			title={t("dismissHint")}
			type="button"
		>
			{t("dismiss")}
		</button>
	);
	/** Keeps `answered` and goes on: the next open question, else Send; a lone question's answer is sent. */
	const commit = (answered: Choice) => {
		const final = draft.keep(answered);
		if (!several) return send(final);
		const to = nextOpen(final, at);
		if (to !== undefined) draft.go(to);
		else requestAnimationFrame(() => card.current?.querySelector<HTMLElement>("[data-question-send]")?.focus());
	};
	const pick = (option: Option) => {
		if (busy) return;
		const picked = withPick(question, choice, option.label);
		if (atOnce) commit(picked);
		else draft.keep(picked);
	};
	const fold = (to: boolean) => {
		draft.fold(to);
		refocus.current = to ? "[data-question-show]" : "card";
	};

	// The focus follows what the last press drew: another question, the fold, the unfolded card.
	const refocus = useRef<string>(undefined);
	const shownAt = useRef(at);
	useLayoutEffect(() => {
		if (shownAt.current !== at) {
			shownAt.current = at;
			if (card.current?.contains(document.activeElement) || document.activeElement === document.body) focusCard();
		}
		const target = refocus.current;
		refocus.current = undefined;
		if (target === "card") focusCard();
		else if (target !== undefined) card.current?.querySelector<HTMLElement>(target)?.focus();
	});

	useEffect(() => {
		if (docked === undefined) return;
		const { reveal } = docked;
		reveal.current = () => {
			if (folded) fold(false);
			else focusCard();
		};
		return () => {
			reveal.current = undefined;
		};
	});

	// A new question takes the focus from an empty message box, never from words or another control.
	const first = useRef({ docked, focusCard, folded });
	useEffect(() => {
		const { docked, focusCard, folded } = first.current;
		if (docked === undefined || folded || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
		const focused = document.activeElement;
		const box = card.current?.closest("[data-main-foot]")?.querySelector("[data-composer] [data-message]");
		if (focused !== document.body && !(focused === box && box?.hasAttribute("data-empty"))) return;
		settled.current = performance.now() + SETTLE_MS;
		focusCard();
	}, []);

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
		const { key } = event;
		byKey.current = true;
		const own = (event.target as Element).matches("[data-question-own]");
		const option = (event.target as Element).closest("[data-question-option]") !== null;
		if (key === "Escape" && docked !== undefined) {
			event.preventDefault();
			event.stopPropagation();
			return fold(true);
		}
		if (own) {
			if (key === "Enter" && !event.shiftKey) {
				event.preventDefault();
				if (isAnswered(choice)) commit(choice);
			} else if (key === "ArrowUp" && choice.text === "" && options.length > 0) {
				event.preventDefault();
				focusOption(options.length - 1);
			}
			return;
		}
		const early = performance.now() < settled.current;
		if (/^[1-9]$/.test(key) && Number(key) <= options.length + 1) {
			event.preventDefault();
			if (early) return;
			if (Number(key) > options.length) return focusField();
			focusOption(Number(key) - 1);
			return pick(options[Number(key) - 1]!);
		}
		if (!option) return;
		const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[key];
		const sideways = key === "ArrowLeft" || key === "ArrowRight";
		if (step !== undefined && (!sideways || layout === "tiles")) {
			event.preventDefault();
			const to = current + step;
			if (layout === "tiles" && key === "ArrowDown") focusField();
			else if (to >= options.length) focusField();
			else if (to >= 0) focusOption(to);
		} else if (sideways && several) {
			event.preventDefault();
			draft.go(Math.min(Math.max(at + step!, 0), questions.length - 1));
		} else if (key === "Home" || key === "End") {
			event.preventDefault();
			focusOption(key === "Home" ? 0 : options.length - 1);
		} else if (key === "Enter" && (early || (!atOnce && isAnswered(choice)))) {
			event.preventDefault();
			if (!early) commit(choice);
		} else if (key.length === 1 && key !== " ") {
			// What is typed on an option starts the person's own words.
			focusField();
		}
	};

	if (folded && docked !== undefined)
		return (
			<section aria-label={t("requestTitle")} className={styles.card} data-question-card="" ref={card}>
				<MessageInstead answer={answer} canAnswer={canAnswer} />
				<div className={styles.head}>
					<span className={styles.badge}>{t("needsYou")}</span>
					<span className={styles.topic}>{t("waiting", questions.length)}</span>
					<button className={styles.link} data-question-show="" onClick={() => fold(false)} type="button">
						{t("show")}
					</button>
					{dismiss}
				</div>
			</section>
		);

	const heads = docked !== undefined;
	const footed = several || !atOnce;
	const list = options.length > 0 && (
		<div
			aria-labelledby={heading}
			aria-multiselectable={question.multiSelect === true}
			className={layout === "tiles" ? styles.tiles : styles.rows}
			data-count={options.length}
			role="listbox"
		>
			{options.map((option, index) => (
				<OptionRow
					busy={busy}
					index={index}
					key={option.label}
					onPick={() => pick(option)}
					onPoint={() => setPointed({ at, option: index })}
					option={option}
					selected={choice.selected.includes(option.label)}
					tabbable={index === current}
					tile={layout === "tiles"}
				/>
			))}
		</div>
	);

	return (
		<section
			aria-labelledby={heading}
			className={styles.card}
			data-docked={heads ? "" : undefined}
			data-question-card=""
			onKeyDown={onKeyDown}
			onPointerDown={() => {
				byKey.current = false;
			}}
			ref={card}
		>
			{heads ? <MessageInstead answer={answer} canAnswer={canAnswer} /> : null}
			<div className={styles.head}>
				{heads ? <span className={styles.badge}>{t("needsYou")}</span> : null}
				<span className={styles.topic}>{question.header}</span>
				{several ? (
					<span className={styles.pager}>
						<button
							aria-label={t("previous")}
							className={styles.page}
							disabled={at === 0}
							onClick={() => draft.go(at - 1)}
							type="button"
						>
							<ChevronLeftIcon />
						</button>
						<span>{t("position", at + 1, questions.length)}</span>
						<button
							aria-label={t("next")}
							className={styles.page}
							disabled={at === questions.length - 1}
							onClick={() => draft.go(at + 1)}
							type="button"
						>
							<ChevronRightIcon />
						</button>
					</span>
				) : null}
				{heads ? (
					<button
						aria-keyshortcuts="Escape"
						className={styles.link}
						data-question-later=""
						onClick={() => fold(true)}
						type="button"
					>
						{t("later")}
					</button>
				) : null}
				{dismiss}
			</div>
			<div className={styles.body} key={at}>
				{heads && why !== "" ? (
					<div className={styles.context} data-question-context="">
						<Markdown text={why} />
					</div>
				) : null}
				<p className={styles.question} id={heading}>
					{question.question}
					{question.multiSelect === true ? <span className={styles.hint}>{t("chooseSeveral")}</span> : null}
				</p>
				{layout === "beside" ? (
					<div className={styles.beside}>
						{list}
						<div className={styles.pane}>
							{options.map((option, index) => (
								<Preview key={option.label} option={option} waiting={index !== current} />
							))}
						</div>
					</div>
				) : (
					list
				)}
			</div>
			<OwnWords
				busy={busy}
				choice={choice}
				number={options.length === 0 ? undefined : options.length + 1}
				onText={(text) => draft.keep(withText(question, choice, text))}
				question={question}
			>
				{footed || choice.text.trim() === "" ? null : (
					<button
						aria-label={t("send")}
						className={styles.send}
						disabled={busy}
						onClick={() => commit(choice)}
						type="button"
					>
						<ArrowUpwardIcon />
					</button>
				)}
			</OwnWords>
			{failed ? (
				<p className={styles.failed} role="alert">
					{t("failed")}
				</p>
			) : null}
			{footed ? (
				<div className={styles.foot}>
					<Button
						className={styles.go}
						data-gd-solid=""
						data-question-send=""
						disabled={!isAnswered(choice) || busy}
						onClick={() => (next === undefined ? send(choices) : draft.go(next))}
						pending={pending}
					>
						{t(next !== undefined ? "continue" : several ? "sendAnswers" : "send")}
					</Button>
				</div>
			) : null}
		</section>
	);
}

function OptionRow({
	option: { label, description, preview, recommended },
	index,
	selected,
	tabbable,
	tile,
	busy,
	onPick,
	onPoint,
}: {
	readonly option: Option;
	readonly index: number;
	readonly selected: boolean;
	readonly tabbable: boolean;
	readonly tile: boolean;
	readonly busy: boolean;
	readonly onPick: () => void;
	readonly onPoint: () => void;
}) {
	const { t } = useMessages(messages);
	const tag = recommended === true ? <span className={styles.tag}>{t("recommended")}</span> : null;
	return (
		<button
			aria-disabled={busy}
			aria-keyshortcuts={String(index + 1)}
			aria-selected={selected}
			className={tile ? styles.tile : styles.option}
			data-question-option=""
			onClick={onPick}
			onFocus={onPoint}
			onPointerMove={onPoint}
			role="option"
			tabIndex={tabbable ? 0 : -1}
			type="button"
		>
			{tile ? (
				<span className={styles.frame}>
					<Preview option={{ label, preview }} />
				</span>
			) : null}
			<span className={styles.line}>
				<span className={styles.key}>{selected ? <CheckIcon /> : index + 1}</span>
				<span className={styles.text}>
					<span className={styles.title}>{label}</span>
					{description === undefined ? null : <span className={styles.summary}>{description}</span>}
				</span>
				{tag}
			</span>
		</button>
	);
}

function OwnWords({
	question,
	choice,
	number,
	busy,
	onText,
	children,
}: {
	readonly question: Question;
	readonly choice: Choice;
	/** Its key; none for a question without options. */
	readonly number: number | undefined;
	readonly busy: boolean;
	readonly onText: (text: string) => void;
	/** What stands at its end. */
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<label className={styles.own} data-open={question.options === undefined ? "" : undefined}>
			{number === undefined ? null : (
				<span aria-hidden="true" className={styles.key}>
					{number}
				</span>
			)}
			<textarea
				aria-keyshortcuts={number === undefined ? undefined : String(number)}
				aria-label={t("ownWords")}
				className={styles.field}
				data-question-own=""
				disabled={busy}
				maxLength={4_000}
				onChange={(event) => onText(event.target.value)}
				placeholder={t(number === undefined ? "yourAnswer" : "somethingElse")}
				rows={1}
				value={choice.text}
			/>
			{children}
		</label>
	);
}

/** `element`'s width as it changes; wide until it is known. */
function useWidth(element: RefObject<HTMLElement | null>): number {
	const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
	useLayoutEffect(() => {
		if (element.current === null) return;
		setWidth(element.current.clientWidth);
		const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
		observer.observe(element.current);
		return () => observer.disconnect();
	}, [element]);
	return width;
}

function useTouch(): boolean {
	const [touch] = useState(() => matchMedia("(pointer: coarse)").matches);
	return touch;
}
