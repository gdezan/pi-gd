import { type RefObject, useEffect, useLayoutEffect } from "react";
import { lookNow } from "./look.tsx";
import { shows } from "./pieces.ts";

type Layout = { settled: boolean; readonly sheets: Set<string> };

/** The layouts on screen with their sheets: the layout builds a sheet's elements anew whenever a split comes or goes. */
const layouts = new WeakMap<Element, Layout>();
let pressed = Number.NEGATIVE_INFINITY;
let keyed = Number.NEGATIVE_INFINITY;

/** How long after a press a new sheet still counts as opened by it. */
const FROM_PRESS_MS = 1000;

/** Whether a key was the last thing pressed, and just now. */
export const keyedLately = () => keyed > pressed && performance.now() - keyed < FROM_PRESS_MS;

/** Notes when the pointer and a key were last pressed, for the page's life. */
export function PressWatch() {
	useEffect(() => {
		const press = () => {
			pressed = performance.now();
		};
		const key = () => {
			keyed = performance.now();
		};
		document.addEventListener("pointerdown", press, { capture: true, passive: true });
		document.addEventListener("keydown", key, { capture: true, passive: true });
		return () => {
			document.removeEventListener("pointerdown", press, { capture: true });
			document.removeEventListener("keydown", key, { capture: true });
		};
	}, []);
	return null;
}

export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const moves = () => shows(lookNow(), "motion");
export const stillness = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Brings a sheet a press opened in from the side it opens on. Not the ones a session shows as it opens, and not one
 * opened with a key: people see those too often for motion.
 */
export function useSheetEntrance(within: RefObject<HTMLElement | null>): void {
	useLayoutEffect(() => {
		const sheet = within.current?.closest<HTMLElement>("[data-pane-group]");
		const root = sheet?.closest("[data-pane-layout]");
		const id = sheet?.dataset.paneGroup;
		if (!sheet || !root || id === undefined) return;
		const layout = layouts.get(root) ?? { settled: false, sheets: new Set() };
		layouts.set(root, layout);
		const opened = layout.settled && !layout.sheets.has(id);
		layout.sheets.add(id);
		requestAnimationFrame(() => {
			layout.settled = true;
		});
		if (opened && moves() && performance.now() - pressed < FROM_PRESS_MS) enter(sheet);
		return () => {
			requestAnimationFrame(() => {
				if (root.querySelector(`[data-pane-group="${CSS.escape(id)}"]`) === null) layout.sheets.delete(id);
			});
		};
	}, [within]);
}

function enter(sheet: HTMLElement): void {
	const below = sheet.closest("[data-direction]")?.getAttribute("data-direction") === "column";
	const transform = below ? "translateY(16px)" : "translateX(16px)";
	sheet.animate([stillness() ? { opacity: 0 } : { opacity: 0, transform }, {}], { duration: 220, easing: EASE_OUT });
}
