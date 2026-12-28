// The work of a turn that routine news began, hidden while the turn goes on and for good once `all_well` ended it. A turn
// that a subagent's or a thread's words began shows until then: they can also be about what a person asked. Pi Roam draws
// the rows and keeps them its own: this only marks them. It began as a copy of `gdezan.subagent-threads`' file of this name.
import { ALL_WELL } from "./contract.ts";

/** A run's line, an answer, a thought and a call, by Pi Roam's keys for them. */
const WORK = /^(?:act|a|th|s):/;
/** A stop, a failure and a new context. */
const END = /^(?:stop|fail|m):/;
const FINAL = '[data-transcript-answer="final"]';
const WELL = `[data-transcript-shown="${ALL_WELL}"][data-status="done"]`;

/** Pi Roam says that a run goes on a frame after it draws the run's rows. */
const STILL_MS = 100;

const watched = new WeakSet<Element>();

/** Keeps the turns in the list around `mark` marked. The rows of a list come and go, so one observer has them all. */
export function quietTurns(mark: HTMLElement | null): void {
	const list = mark?.closest("[data-row-key]")?.parentElement;
	if (!list?.parentElement || watched.has(list)) return;
	watched.add(list);
	let still: ReturnType<typeof setTimeout>;
	const look = () => {
		markTurns(list, false);
		clearTimeout(still);
		still = setTimeout(markTurns, STILL_MS, list, true);
	};
	look();
	const changes = new MutationObserver(look);
	changes.observe(list, { childList: true });
	// A line stops, and an answer being written becomes the turn's last, each in the row it has.
	changes.observe(list.parentElement, {
		subtree: true,
		attributeFilter: ["data-active", "data-transcript-answer"],
	});
}

/** `still`: the list has not changed for a while, so a run that does not go on is over. */
function markTurns(list: Element, still: boolean): void {
	let work: HTMLElement[] = [];
	/** The messages of agents in the turn. */
	let heard: HTMLElement[] = [];
	let begun: "news" | "agent" | "other" = "other";
	/** The newest row that says whether the turn is over. */
	let last: "input" | "work" | "over" | "well" = "over";
	const settle = () => {
		// All work before a run's line is of that run, and an answer still being written stands last.
		const newest = work.at(-1);
		const stopped =
			(still || newest?.dataset.chiefQuiet === "false") &&
			!keyOf(newest).startsWith("a:") &&
			newest?.querySelector("[data-transcript-activity][data-active]") == null;
		const quiet = last === "well" || (begun === "news" && last === "work" && !stopped);
		for (const row of [...work, ...heard]) row.dataset.chiefQuiet = String(quiet);
		work = [];
		heard = [];
	};
	for (const row of list.children) {
		const holds = (selector: string) => row.querySelector(selector) !== null;
		if (holds("[data-transcript-user]")) {
			const by = holds("[data-chief-routine]")
				? "news"
				: holds('[data-transcript-user="subagent"], [data-transcript-user="agent"]')
					? "agent"
					: "other";
			const goesOn = by !== "other" && (last === "input" || last === "work");
			// One that comes into a run at work is a part of it. A person's work before it stays shown, whatever follows.
			if (!goesOn || begun === "other") settle();
			if (!goesOn) {
				begun = by;
				last = "input";
			}
			if (by === "agent" && begun !== "other") heard.push(row as HTMLElement);
		} else if (WORK.test(keyOf(row))) {
			work.push(row as HTMLElement);
			last = holds(FINAL) ? "over" : "work";
		} else if (keyOf(row).startsWith("gap:")) {
			// The rows between are not loaded, so what follows may be of another turn.
			settle();
			begun = "other";
			last = "over";
		} else if (END.test(keyOf(row))) last = "over";
		else if (holds(WELL)) last = "well";
	}
	settle();
}

const keyOf = (row: Element | undefined) => row?.getAttribute("data-row-key") ?? "";
