// Motion the dialog shares. Things unfold and leave in the time and curve gd-ui's own do.
import { type RefObject, useLayoutEffect, useRef } from "react";

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const RESIZE_MS = 220;

/** Grows or shrinks `box` to what it holds each time `now` changes, from whatever height it has at that moment. */
export function useSmoothHeight(box: RefObject<HTMLElement | null>, now: string): void {
	const height = useRef(0);
	const shown = useRef(now);
	useLayoutEffect(() => {
		const element = box.current;
		if (element === null) return;
		const observer = new ResizeObserver(() => {
			height.current = element.offsetHeight;
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [box]);
	useLayoutEffect(() => {
		const element = box.current;
		if (element === null || shown.current === now) return;
		shown.current = now;
		for (const running of element.getAnimations()) if (running.id === RESIZE) running.cancel();
		const [from, to] = [height.current, element.offsetHeight];
		if (from === 0 || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		element.animate(
			[
				{ blockSize: `${from}px`, overflow: "hidden" },
				{ blockSize: `${to}px`, overflow: "hidden" },
			],
			{ id: RESIZE, duration: RESIZE_MS, easing: EASE_OUT },
		);
	}, [box, now]);
}

const RESIZE = "commits-resize";
