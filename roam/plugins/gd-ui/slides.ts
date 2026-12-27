import { type RefObject, useLayoutEffect } from "react";
import { EASE_OUT, keyedLately, moves, stillness } from "./entrance.ts";

/** The list's rows, and Pi Roam's Archive below them, which their changes push too. */
const ROWS = "[data-gd-slides], [data-coding-archive]";
/** The farthest a row travels: one that comes from afar only hints where from, and crosses no other rows. */
const FAR = 56;
/** How long the lists may take to fill a page that opens. */
const SETTLING_MS = 1500;

const idOf = (row: HTMLElement) => row.dataset.gdSlides ?? "archive";

function drift(row: HTMLElement): number {
	const { transform } = getComputedStyle(row);
	return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
}

/**
 * Slides the sidebar's rows to where any change takes them, and fades new ones in: an archived row's neighbours close
 * up, a finished run moves to its place. Not after a key, which people press too often, nor while a page fills.
 */
export function useSlides(list: RefObject<HTMLElement | null>): void {
	useLayoutEffect(() => {
		const browse = list.current?.closest<HTMLElement>("[data-coding-browse]");
		if (!browse) return;
		const drawer = browse.closest("[data-coding-drawer-kept]");
		const opened = performance.now();
		let places: Map<string, number> | undefined;
		const update = () => {
			// The closed drawer stays mounted. Its zero offsets would slide every row on the first visible update.
			if ((drawer && !drawer.hasAttribute("data-coding-drawer")) || browse.getClientRects().length === 0) {
				places = undefined;
				return;
			}
			const rows = [...browse.querySelectorAll<HTMLElement>(ROWS)];
			const base = browse.getBoundingClientRect().top;
			const seen = rows.map((row) => {
				const drifted = drift(row);
				return { row, id: idOf(row), drifted, top: row.getBoundingClientRect().top - base - drifted };
			});
			const before = places;
			places = new Map(seen.map(({ id, top }) => [id, top]));
			if (!before || !moves() || document.hidden || keyedLately() || performance.now() - opened < SETTLING_MS)
				return;
			const still = stillness();
			for (const { row, id, drifted, top } of seen) {
				const was = before.get(id);
				if (was === undefined) {
					// By then the rows that make room for it have passed.
					row.animate([{ opacity: 0 }, {}], { delay: 60, duration: 140, easing: EASE_OUT, fill: "backwards" });
					continue;
				}
				const by = was + drifted - top;
				if (still || was === top || Math.abs(by) < 1) continue;
				for (const running of row.getAnimations()) if (running.id === "gd-slide") running.cancel();
				const from = Math.max(-FAR, Math.min(FAR, by));
				row.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], {
					id: "gd-slide",
					duration: 200,
					easing: EASE_OUT,
				});
			}
		};
		update();
		const changes = new MutationObserver(update);
		changes.observe(browse, { childList: true, subtree: true });
		if (drawer) changes.observe(drawer, { attributeFilter: ["data-coding-drawer"] });
		return () => changes.disconnect();
	}, [list]);
}
