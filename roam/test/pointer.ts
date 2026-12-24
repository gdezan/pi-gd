// The pointer over a page under test, and whether what it shows can be pressed.
import assert from "node:assert/strict";
import type { OpenedPage } from "@earendil-works/pi-roam/v1/testing";

type Browser = OpenedPage["browser"];
type Point = { readonly x: number; readonly y: number };

const moveTo = (browser: Browser, at: Point) => browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });

/** Points at the middle of the first element `selector` matches. */
export async function hover(browser: Browser, selector: string): Promise<void> {
	const [at] = await browser.evaluate<readonly Point[]>(points(selector, [0.5], [0.5]));
	await moveTo(browser, at!);
}

/**
 * Puts a finger on the first element `selector` matches and lifts it (touch emulated: a phone's viewport), once it shows,
 * stands still and nothing covers it.
 */
export async function tap(browser: Browser, selector: string): Promise<void> {
	await browser.wait(`(() => {
		const e = document.querySelector(${JSON.stringify(selector)});
		if (e === null || e.disabled) return false;
		e.scrollIntoView({ block: "nearest", inline: "nearest" });
		const { x, y, width, height } = e.getBoundingClientRect();
		const at = [x + width / 2, y + height / 2];
		const reached = width > 0 && height > 0 && e.contains(document.elementFromPoint(...at));
		if (!reached || window.tapped?.at !== at.join()) window.tapped = { at: at.join(), since: performance.now() };
		return reached && performance.now() - window.tapped.since > 60;
	})()`);
	const touchPoints = await browser.evaluate<readonly Point[]>(points(selector, [0.5], [0.5]));
	await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
	await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/** Points at `row`, which shows its buttons, and presses `button`. */
export async function press(browser: Browser, row: string, button: string): Promise<void> {
	await hover(browser, row);
	await browser.click(`${row} ${button}`);
}

/**
 * Fails unless each of `buttons` in `row` shows, can be pressed and stands clear of the row's words and icons, wherever
 * in the row the pointer is: on each of its lines, at its start, middle and end.
 */
export async function assertButtonsReached(browser: Browser, row: string, buttons: readonly string[]): Promise<void> {
	for (const at of await browser.evaluate<readonly Point[]>(points(row, [0.05, 0.5, 0.95], [0.15, 0.5, 0.85]))) {
		await moveTo(browser, at);
		const wrong = await browser.evaluate<readonly string[]>(`(${problems})(${JSON.stringify([row, buttons])})`);
		assert.deepEqual(wrong, [], `with the pointer at ${Math.round(at.x)}, ${Math.round(at.y)} in ${row}`);
	}
}

const points = (selector: string, across: readonly number[], down: readonly number[]) => `(() => {
	const row = document.querySelector(${JSON.stringify(selector)});
	row.scrollIntoView({ block: "nearest" });
	const { x, y, width, height } = row.getBoundingClientRect();
	return ${JSON.stringify(down)}.flatMap((v) => ${JSON.stringify(across)}.map((u) => ({ x: x + width * u, y: y + height * v })));
})()`;

/** Runs in the page. */
const problems = `([rowSelector, buttons]) => {
	const row = document.querySelector(rowSelector);
	const shows = (element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
	const meet = (a, b) => ({
		left: Math.max(a.left, b.left),
		top: Math.max(a.top, b.top),
		right: Math.min(a.right, b.right),
		bottom: Math.min(a.bottom, b.bottom),
	});
	const apart = ({ left, top, right, bottom }) => right - left <= 1 || bottom - top <= 1;
	const clipped = (rect, element) => {
		for (let at = element; at !== row.parentElement; at = at.parentElement)
			if (getComputedStyle(at).overflow !== "visible") rect = meet(rect, at.getBoundingClientRect());
		return rect;
	};
	const content = [...row.querySelectorAll("svg, img")].map((icon) => ({
		name: "an icon",
		element: icon,
		rect: icon.getBoundingClientRect(),
	}));
	const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
	while (texts.nextNode()) {
		const range = document.createRange();
		range.selectNodeContents(texts.currentNode);
		const element = texts.currentNode.parentElement;
		const { left, right, top, bottom, height } = range.getBoundingClientRect();
		// A text's box is taller than its letters.
		const letters = { left, right, top: top + height * 0.2, bottom: bottom - height * 0.2 };
		content.push({ name: texts.currentNode.data, element, rect: clipped(letters, element) });
	}
	return buttons.flatMap((selector) => {
		const button = row.querySelector(selector);
		if (button === null) return [selector + " is missing"];
		if (!shows(button)) return [selector + " is hidden"];
		const rect = button.getBoundingClientRect();
		const hit = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
		if (hit === null || !button.contains(hit)) return [selector + " is covered"];
		return content
			.filter((each) => !button.contains(each.element) && shows(each.element) && !apart(meet(rect, each.rect)))
			.map((each) => selector + " stands on " + each.name);
	});
}`;
