// A run's steps under its own line. The steps are Pi Roam's own steps view, drawn where the reader pressed: this only
// takes the press that would open that view beside the conversation. It is a composer part because that is the one
// place a plugin has in every conversation that knows which conversation it is.
import { createPortal, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, SessionParts, StepsPane } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { moves } from "./entrance.ts";
import { ResultFilmstrips } from "./filmstrip.tsx";
import { useShows } from "./look.tsx";
import styles from "./transcript.module.css";

type Unfolded = { readonly run: string; readonly line: HTMLElement; readonly host: HTMLElement };

const LINE = "[data-transcript-activity]";
/** As long as the fold in transcript.module.css. */
const FOLD_MS = 200;
const nowhere = () => {};

export function StepsInPlace({ where }: ComposerButtonProps) {
	const probe = useRef<HTMLSpanElement>(null);
	const on = useShows("steps");
	const side = useRegistry(SessionParts)?.find((part) => part.slot === "side" && part.part === StepsPane.part);
	const Steps = side?.slot === "side" ? side.component : undefined;
	const [unfolded, setUnfolded] = useState<readonly Unfolded[]>([]);
	const { session, conversation } = where;
	const shown = useRef(unfolded);
	const works = on && Steps !== undefined && session !== undefined && conversation !== undefined;

	useEffect(() => {
		const view = probe.current?.closest("[data-attach-drop]");
		if (!works || !view) return;
		const show = (next: readonly Unfolded[]) => {
			shown.current = next;
			setUnfolded(next);
		};
		const press = (event: Event) => {
			const line = (event.target as Element).closest<HTMLElement>(LINE);
			const run = line?.closest<HTMLElement>("[data-scroll-anchor^='run:']")?.dataset.scrollAnchor?.slice(4);
			if (!line || run === undefined) return;
			event.preventDefault();
			event.stopPropagation();
			const byKey = (event as MouseEvent).detail === 0;
			const open = shown.current.find((each) => each.line === line);
			if (open === undefined) {
				const host = document.createElement("div");
				host.className = styles.steps ?? "";
				host.toggleAttribute("data-at-once", byKey || !moves());
				show([...shown.current.filter((each) => each.line.isConnected), { run, line, host }]);
			} else if (open.host.hasAttribute("data-open")) {
				open.host.toggleAttribute("data-at-once", byKey || !moves());
				fold(open, () => show(shown.current.filter((each) => each !== open)));
			} else unfold(open);
		};
		view.addEventListener("click", press, { capture: true });
		return () => view.removeEventListener("click", press, { capture: true });
	}, [works]);

	return (
		<>
			<span hidden ref={probe} />
			{works
				? unfolded.map((each) =>
						createPortal(
							<Placed unfolded={each}>
								<Steps
									conversation={conversation}
									onPiece={nowhere}
									piece={side?.slot === "side" ? side.pieceOf({ conversation, run: each.run }) : []}
									session={session}
								/>
								<ResultFilmstrips host={each.host} session={session} conversation={conversation} />
							</Placed>,
							each.host,
							each.run,
						),
					)
				: null}
		</>
	);
}

/**
 * Puts the steps under their line once they are drawn. Until then they are out of the document: the steps view scrolls
 * itself to its last step as it draws, which in the conversation would move the reader.
 */
function Placed({ unfolded, children }: { readonly unfolded: Unfolded; readonly children: ReactNode }) {
	useEffect(() => {
		const { line, host } = unfolded;
		const place = () => {
			if (host.isConnected || host.querySelector("[data-transcript-steps]") === null) return false;
			// A conversation at its end follows it, and would push the pressed line up as the steps grow under it: a move
			// up tells it to stay, and is taken back once there is something below.
			const scroller = line.closest("[data-transcript-scroller]");
			if (scroller) scroller.scrollTop -= 2;
			requestAnimationFrame(() => {
				line.parentElement?.append(host);
				host.getBoundingClientRect();
				unfold(unfolded);
				setTimeout(() => {
					if (scroller) scroller.scrollTop += 2;
				}, FOLD_MS / 2);
			});
			return true;
		};
		if (place()) return () => host.remove();
		const drawn = new MutationObserver(() => {
			if (place()) drawn.disconnect();
		});
		drawn.observe(host, { childList: true, subtree: true });
		return () => {
			drawn.disconnect();
			host.remove();
			line.removeAttribute("data-gd-unfolded");
		};
	}, [unfolded]);
	return <div>{children}</div>;
}

function unfold({ line, host }: Unfolded): void {
	host.setAttribute("data-open", "");
	line.setAttribute("data-gd-unfolded", "");
}

/** Folds the steps, `gone` once they are, unless they were unfolded again meanwhile. */
function fold({ line, host }: Unfolded, gone: () => void): void {
	host.removeAttribute("data-open");
	line.removeAttribute("data-gd-unfolded");
	setTimeout(() => host.hasAttribute("data-open") || gone(), host.hasAttribute("data-at-once") ? 0 : FOLD_MS);
}
