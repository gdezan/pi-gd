// One line of the card, and what it shares with the button over it. Every line is drawn here: gd-ui's own sections and
// those of other plugins hand in words.
import { createPortal, KeyboardArrowDownIcon } from "@earendil-works/pi-roam/v1/web";
import { createContext, type RefObject, useContext, useEffect, useLayoutEffect, useRef } from "react";
import styles from "./card.module.css";
import type { Repository } from "./changes.tsx";
import type { CardSection, SectionProps } from "./contract.web.ts";
import type { Clone } from "./folders/contract.ts";

/** What the button says of where the session works. */
export type MachineFace = {
	readonly id: string;
	readonly name: string;
	readonly off: boolean;
	readonly tip: string;
	/** A clone of the project under way, and the words for where it goes. */
	readonly clone: Clone | undefined;
	readonly going: string | undefined;
};

export type Card = {
	/** The row of each section in the open card, by id. */
	readonly slots: Readonly<Record<string, HTMLElement>>;
	/** The section unfolded; one at a time. */
	readonly unfolded: string | null;
	/** Only one section has something to say. */
	readonly alone: boolean;
	readonly offline: boolean;
	/** A line of work is there. */
	readonly working: boolean;
	readonly repository: Repository | undefined;
	/** A section says that it is there, and what the button should say of it; `undefined`, that it is gone. */
	readonly tell: (id: string, told: { readonly attention: string | undefined } | undefined) => void;
	readonly tellMachine: (face: MachineFace | undefined) => void;
	readonly unfold: (id: string | null) => void;
	readonly close: () => void;
	/** The session moved: the card stays, with the new place on its first line. */
	readonly moved: () => void;
	/** The button, for what opens at it once the card has closed. */
	readonly button: RefObject<HTMLButtonElement | null>;
};

export const CardContext = createContext<Card | undefined>(undefined);
export const EntryContext = createContext<{ readonly id: string; readonly group: "where" | CardSection["group"] }>({
	id: "",
	group: "where",
});

export function useCard(): Card {
	const card = useContext(CardContext);
	if (card === undefined) throw new Error("gd-ui: a card's section outside the card");
	return card;
}

export function Section({ icon, lead, facts, action, attention, children }: SectionProps) {
	const { id, group } = useContext(EntryContext);
	const card = useCard();
	const { tell } = card;
	// Work and what runs are on the machine in use: an offline one says nothing of them.
	const absent = card.offline && group !== "where";
	useLayoutEffect(() => {
		if (absent) return;
		tell(id, { attention });
		return () => tell(id, undefined);
	}, [tell, id, attention, absent]);
	const slot = card.slots[id];
	const body = children !== undefined && children !== null && children !== false;
	const { unfold } = card;
	// Where the session works, when it is all there is to say.
	const alone = card.alone && group === "where" && body;
	const shown = slot !== undefined;
	// It stays unfolded when what is still being read brings other lines.
	useEffect(() => {
		if (alone && shown) unfold(id);
	}, [alone, shown, unfold, id]);
	if (absent || slot === undefined) return null;
	const open = alone || (body && card.unfolded === id);
	const line = (
		<>
			{icon}
			<span className={styles.lead}>{lead}</span>
			<span className={styles.facts}>{facts}</span>
		</>
	);
	const toggles = body && !alone;
	return createPortal(
		<div className={styles.section} data-gd-section={id} data-open={open ? "" : undefined}>
			<div className={styles.row}>
				{toggles ? (
					<button
						aria-expanded={open}
						className={styles.main}
						data-gd-section-toggle=""
						onClick={() => card.unfold(open ? null : id)}
						type="button"
					>
						{line}
					</button>
				) : (
					<div className={styles.main}>{line}</div>
				)}
				{action === undefined ? null : "href" in action ? (
					<a
						className={styles.action}
						data-gd-section-action=""
						href={action.href}
						// The link has to stay in the page until the browser has followed it.
						onClick={() => setTimeout(card.close)}
						rel="noreferrer"
						target="_blank"
					>
						{action.label}
					</a>
				) : (
					<button
						className={styles.action}
						data-gd-section-action=""
						onClick={() => {
							card.close();
							action.onPress();
						}}
						type="button"
					>
						{action.label}
					</button>
				)}
				{/* A line with nothing to unfold keeps the chevron's room, so that the buttons stand in one column. */}
				{toggles ? (
					<KeyboardArrowDownIcon className={styles.chevron} />
				) : alone ? null : (
					<span className={styles.chevron} />
				)}
			</div>
			{body ? <Body open={open}>{children}</Body> : null}
		</div>,
		slot,
	);
}

function Body({ open, children }: { readonly open: boolean; readonly children: SectionProps["children"] }) {
	const body = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		// Once it has unfolded: a card taller than the window scrolls to it.
		const timer = setTimeout(() => body.current?.scrollIntoView({ block: "nearest" }), 190);
		return () => clearTimeout(timer);
	}, [open]);
	return (
		<div className={styles.body} inert={!open} ref={body}>
			<div>{children}</div>
		</div>
	);
}
