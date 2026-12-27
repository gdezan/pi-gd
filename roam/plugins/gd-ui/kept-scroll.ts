import { type RefObject, useLayoutEffect } from "react";

type Anchor = { readonly id: string; readonly above: number };

/** The first row in sight and how far it stands under the list's edge, also for the list that takes this one's place. */
let anchor: Anchor | undefined;

const ROWS = "[data-gd-slides]:not([data-gd-sticks])";
/** A phone fills its list anew as it unfolds. */
const FILLING_MS = 1000;

/** Keeps the rows in sight where they are when the screen folds or unfolds, which gives the list another width or frame. */
export function useKeptScroll(list: RefObject<HTMLElement | null>, on: boolean): void {
	useLayoutEffect(() => {
		const scroller = list.current?.closest<HTMLElement>("[data-coding-rail-scroll]");
		if (!on || !scroller) return;
		let width = 0;
		let until = 0;
		const look = () => {
			if (scroller.clientWidth === 0 || scroller.clientWidth !== width || performance.now() < until) return;
			const edge = scroller.getBoundingClientRect().top;
			const row = [...scroller.querySelectorAll<HTMLElement>(ROWS)].find(
				(each) => each.getBoundingClientRect().bottom > edge + 104,
			);
			anchor =
				row === undefined || scroller.scrollTop === 0
					? undefined
					: { id: row.dataset.gdSlides!, above: row.getBoundingClientRect().top - edge };
		};
		const restore = () => {
			if (anchor === undefined || performance.now() >= until) return;
			const row = scroller.querySelector(`[data-gd-slides="${CSS.escape(anchor.id)}"]`);
			if (row === null) return;
			scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.above;
		};
		const letGo = () => {
			until = 0;
		};
		const resized = new ResizeObserver(() => {
			if (scroller.clientWidth === 0) return;
			if (scroller.clientWidth !== width) {
				if (anchor !== undefined) until = performance.now() + FILLING_MS;
				width = scroller.clientWidth;
			}
			restore();
		});
		resized.observe(scroller);
		resized.observe(list.current!);
		scroller.addEventListener("scroll", look, { passive: true });
		scroller.addEventListener("pointerdown", letGo, { passive: true });
		scroller.addEventListener("wheel", letGo, { passive: true });
		return () => {
			resized.disconnect();
			scroller.removeEventListener("scroll", look);
			scroller.removeEventListener("pointerdown", letGo);
			scroller.removeEventListener("wheel", letGo);
		};
	}, [list, on]);
}
