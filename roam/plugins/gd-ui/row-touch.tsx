// What a finger does to a session's row besides a tap: a swipe to the right archives it, one to the left puts it off, and
// a long press opens its menu. The row's words follow the finger over a strip that says what letting go does.
import { type ComponentType, useEffect, useRef, useState } from "react";
import { EASE_OUT, moves, stillness } from "./entrance.ts";
import styles from "./session-list.module.css";

type SwipeAct = {
	readonly label: string;
	readonly Icon: ComponentType;
	readonly run: () => void;
	/** The row is still in the list after it. */
	readonly stays?: boolean;
};

/** How far (px) a finger goes before the drag is a swipe, and how far one that is let go at rest acts. */
const STARTS = 10;
const ACTS = 88;
/** px/ms: a swipe let go faster than this acts from `FLUNG` px on. */
const FLING = 0.5;
const FLUNG = 24;
/** The time (ms) over which the finger's speed at the end is measured. */
const SPEED_MS = 90;

export function RowTouch({
	left,
	right,
}: {
	readonly left: SwipeAct | undefined;
	readonly right: SwipeAct | undefined;
}) {
	const strip = useRef<HTMLSpanElement>(null);
	const acts = useRef({ left, right });
	acts.current = { left, right };
	const [side, setSide] = useState<"left" | "right">();
	useEffect(() => {
		const row = strip.current!.parentElement!;
		let finger: { readonly id: number; readonly x: number; readonly y: number; readonly from: number } | undefined;
		let swipes = false;
		let seen: { readonly t: number; readonly x: number }[] = [];
		let at = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const actOf = (x: number) => (x > 0 ? acts.current.right : acts.current.left);
		const place = (x: number, ms: number) => {
			at = x;
			const transition = ms === 0 ? "none" : `transform ${ms}ms ${EASE_OUT}, clip-path ${ms}ms ${EASE_OUT}`;
			for (const each of row.children as HTMLCollectionOf<HTMLElement>) {
				each.style.transition = transition;
				if (each !== strip.current) each.style.transform = `translateX(${x}px)`;
				else
					each.style.clipPath = `inset(0 ${x > 0 ? `calc(100% - ${x}px)` : 0} 0 ${x < 0 ? `calc(100% + ${x}px)` : 0})`;
			}
		};
		/** At rest a row has no transform: it would hold what is placed in it. */
		const rest = () => {
			at = 0;
			for (const each of row.children as HTMLCollectionOf<HTMLElement>) {
				for (const name of ["transition", "transform", "clip-path"]) each.style.removeProperty(name);
			}
			setSide(undefined);
		};
		const settle = (to: number, speed: number, then?: () => void) => {
			const slow = 120 + 100 * Math.min(1, Math.abs(to - at) / row.clientWidth);
			const ms = stillness() || !moves() ? 0 : Math.min(slow, (4 * Math.abs(to - at)) / Math.max(speed, 0.01));
			place(to, ms);
			timer = setTimeout(() => {
				then?.();
				rest();
			}, ms);
		};
		const down = (event: PointerEvent) => {
			if (event.pointerType === "mouse" || !event.isPrimary) return;
			clearTimeout(timer);
			// One that is on its way back is caught where it is.
			const from = new DOMMatrixReadOnly(getComputedStyle(row.firstElementChild!).transform).m41;
			if (from !== 0) place(from, 0);
			finger = { id: event.pointerId, x: event.clientX, y: event.clientY, from };
			swipes = false;
			seen = [{ t: event.timeStamp, x: event.clientX }];
		};
		const move = (event: PointerEvent) => {
			if (event.pointerId !== finger?.id) return;
			const by = event.clientX - finger.x;
			if (!swipes) {
				const across = Math.abs(event.clientY - finger.y);
				if (Math.max(Math.abs(by), across) < STARTS) return;
				if (across > Math.abs(by)) return release(0);
				swipes = true;
			}
			seen = [...seen.filter(({ t }) => event.timeStamp - t < SPEED_MS), { t: event.timeStamp, x: event.clientX }];
			const to = finger.from + by - Math.sign(by) * STARTS;
			const act = actOf(to);
			if (act !== undefined) setSide(to > 0 ? "right" : "left");
			const acting = act !== undefined && Math.abs(to) > ACTS;
			if (acting && !strip.current!.hasAttribute("data-acts") && navigator.userActivation?.hasBeenActive)
				navigator.vibrate?.(8);
			strip.current!.toggleAttribute("data-acts", acting);
			place(act === undefined ? 0 : to, 0);
		};
		const release = (speed: number) => {
			finger = undefined;
			const act = actOf(at);
			const way = Math.sign(at);
			const on = speed * way;
			const goes = swipes && act && on > -0.1 && (Math.abs(at) > ACTS || (on > FLING && Math.abs(at) > FLUNG));
			if (!goes) return at === 0 ? rest() : settle(0, 0);
			if (!act.stays) return settle(way * row.clientWidth, on, act.run);
			act.run();
			settle(0, 0);
		};
		const up = (event: PointerEvent) => {
			if (event.pointerId !== finger?.id) return;
			const [first] = seen;
			const past = event.timeStamp - first!.t;
			release(swipes && past > 0 && past < 2 * SPEED_MS ? (event.clientX - first!.x) / past : 0);
		};
		/** The browser took the finger, to scroll or for a long press. */
		const taken = () => {
			finger = undefined;
			if (at === 0) rest();
			else settle(0, 0);
		};
		const pressed = (event: MouseEvent) => {
			taken();
			// Beside the chat Pi Roam's own menu answers a long press on the row's first line.
			if (row.closest("[data-coding-sidebar]") && row.firstElementChild!.contains(event.target as Node)) return;
			event.preventDefault();
			row.querySelector<HTMLElement>("[data-coding-more]")?.click();
		};
		/** Without this Chrome begins a fling of its own at the end, which the next tap would only stop. */
		const claim = (event: TouchEvent) => {
			if (swipes && finger !== undefined && event.cancelable) event.preventDefault();
		};
		row.addEventListener("touchmove", claim, { passive: false });
		row.addEventListener("pointerdown", down);
		row.addEventListener("pointermove", move);
		row.addEventListener("pointerup", up);
		row.addEventListener("pointercancel", taken);
		row.addEventListener("contextmenu", pressed);
		return () => {
			clearTimeout(timer);
			row.removeEventListener("touchmove", claim);
			row.removeEventListener("pointerdown", down);
			row.removeEventListener("pointermove", move);
			row.removeEventListener("pointerup", up);
			row.removeEventListener("pointercancel", taken);
			row.removeEventListener("contextmenu", pressed);
		};
	}, []);
	const act = side === "left" ? left : side === "right" ? right : undefined;
	return (
		<span aria-hidden="true" className={styles.swipe} data-gd-swipe={side ?? ""} ref={strip}>
			{act === undefined ? null : (
				<>
					<act.Icon />
					{act.label}
				</>
			)}
		</span>
	);
}
