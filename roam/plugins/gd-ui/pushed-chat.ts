import { type RefObject, useLayoutEffect } from "react";

/** The sessions list on a phone: the popup of Pi Roam's drawer, open or closed. */
export const LIST_PAGE = "[data-coding-drawer-kept]";
/** What a phone shows beside the list. A bar shared with a host stays in place, over both. */
const CHAT = "[data-frame] > main, header[data-standalone-phone-bar]";

/**
 * Moves the chat with the sessions list that `within` is in, its left edge on the list's right one, however the list
 * moves: a finger, or a transition of Pi Roam's. A transition runs as an animation of the same timing, so both stay
 * together when the page is busy.
 */
export function usePushedChat(within: RefObject<Element | null>): void {
	useLayoutEffect(() => {
		const page = within.current?.closest<HTMLElement>(LIST_PAGE);
		if (!page) return;
		let running: Animation[] = [];
		const place = (chat: Iterable<HTMLElement>, transform: string) => {
			for (const each of chat) each.style.transform = transform;
		};
		const follow = () => {
			for (const animation of running) animation.cancel();
			running = [];
			const chat = document.querySelectorAll<HTMLElement>(CHAT);
			const width = page.offsetWidth;
			const moving = page
				.getAnimations()
				.find((each) => each instanceof CSSTransition && each.transitionProperty === "transform");
			if (moving?.effect instanceof KeyframeEffect) {
				const { effect, startTime } = moving;
				// Pi Roam puts a closed list a little farther out than its width, which would open a gap.
				const steps = effect.getKeyframes().map(({ transform, easing, offset }) => ({
					transform: transform === "none" ? "translateX(0px)" : String(transform).replace("102%", "100%"),
					easing,
					offset,
				}));
				effect.setKeyframes(steps);
				const beside = steps.map((step) => ({ ...step, transform: `translateX(${width}px) ${step.transform}` }));
				place(chat, "");
				running = [...chat].map((each) => {
					const animation = each.animate(beside, effect.getTiming());
					if (startTime !== null) animation.startTime = startTime;
					return animation;
				});
				moving.finished.then(follow, () => undefined);
				return;
			}
			// At rest there is no transform: it would hold what is fixed to the screen inside the chat.
			const beside = width + new DOMMatrixReadOnly(getComputedStyle(page).transform).m41;
			place(chat, beside > 0 && beside < width ? `translateX(${beside}px)` : "");
		};
		let finger = false;
		const touched = ({ touches }: TouchEvent) => {
			finger = touches.length > 0;
		};
		const touches = ["touchstart", "touchend", "touchcancel"] as const;
		for (const type of touches) addEventListener(type, touched, { capture: true, passive: true });
		// Pi Roam shows the list for a swipe before it can place it: until the finger's next move it would stand open.
		const shown = new MutationObserver(() => {
			if (finger && page.hasAttribute("data-coding-drawer") && !page.style.transform.startsWith("translateX(-"))
				page.style.transform = "translateX(-100%)";
		});
		shown.observe(page, { attributeFilter: ["data-coding-drawer"] });
		const moves = new MutationObserver(follow);
		moves.observe(page, { attributeFilter: ["style", "hidden", "data-starting-style", "data-ending-style"] });
		// Pi Roam ends an opening swipe by a timer, and holds the list open for a second where a tap closed it before that:
		// the tap waits until the swipe's styles are gone.
		const OPENING = "translateX(0px)";
		let early: HTMLElement | undefined;
		const ended = new MutationObserver(() => {
			const { transform } = page.style;
			if (early === undefined || transform === OPENING) return;
			const target = early;
			early = undefined;
			if (transform === "") target.click();
		});
		ended.observe(page, { attributeFilter: ["style"] });
		const tapped = (event: MouseEvent) => {
			if (page.style.transform !== OPENING || !(event.target instanceof Element)) return;
			event.preventDefault();
			event.stopPropagation();
			early = event.target.closest<HTMLElement>("a, button") ?? undefined;
		};
		page.addEventListener("click", tapped, { capture: true });
		return () => {
			ended.disconnect();
			page.removeEventListener("click", tapped, { capture: true });
			for (const type of touches) removeEventListener(type, touched, { capture: true });
			shown.disconnect();
			moves.disconnect();
			for (const animation of running) animation.cancel();
			place(document.querySelectorAll<HTMLElement>(CHAT), "");
		};
	}, [within]);
}
