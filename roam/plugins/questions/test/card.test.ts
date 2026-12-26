// The card in a real page over a real server: answering by mouse and keyboard, and the look at both widths.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import type { Question } from "../contract.ts";
import { asking, newSession, PLUGIN, results, say, type World } from "./world.ts";

const GD_UI = join(PLUGIN, "..", "gd-ui");
const CARD = "[data-main-foot] [data-question-card]";
const OPTION = `${CARD} [data-question-option]`;
const OWN = `${CARD} [data-question-own]`;
const SEND = `${CARD} [data-question-send]`;
const SHOWN = `${CARD} [data-question-preview]:not([data-waiting])`;
const BOX = "[data-composer] [data-message]";
const CONTEXT = "[data-question-context]";
const WHY = "The queue has to survive a restart.";

const QUEUE: Question = {
	header: "Ingest pipeline",
	question: "Which queue should the ingest service use?",
	options: [
		{ label: "Kafka", description: "A durable log, with a day of events to replay", recommended: true },
		{ label: "SQS", description: "Managed, nothing to run, but no replay" },
		{ label: "Postgres queue", description: "The database you already have; won't keep up past 5k events a second" },
	],
};
const EXTRAS: Question = {
	header: "Scope",
	question: "What goes in the first version?",
	multiSelect: true,
	options: [
		{ label: "Retries with backoff" },
		{ label: "Dead letters", description: "Failed events wait for a person" },
		{ label: "Metrics", description: "Lag, throughput, failures" },
		{ label: "Tracing" },
	],
};
const NAME: Question = { header: "Name", question: "What should the service be called?" };
const EMPTY: Question = {
	header: "Client dashboard",
	question: "Which empty state for the dashboard?",
	options: [
		{
			label: "Illustration",
			preview: "      .---.\n     ( o o )\n      '---'\n  Nothing here yet\n   [ Add client ]",
		},
		{
			label: "Setup checklist",
			recommended: true,
			preview:
				"Set up your workspace\n=====-------- 1 of 3\n\n(x) Create account\n( ) Add a client\n( ) Send an invoice",
		},
		{ label: "Sample data", preview: "        _\n  _    | |  _\n | | _ | | | |\n | || || |_| |\n-+-++-++-+-+--" },
	],
};
const RETRY: Question = {
	header: "Retry policy",
	question: "How should a failed event be retried?",
	options: [
		{
			label: "Fixed delay",
			description: "Simple, but a burst of failures retries all at once",
			preview:
				"```ts\nexport async function retry(send: () => Promise<void>) {\n\tfor (let tries = 0; tries < 5; tries++) {\n\t\ttry {\n\t\t\treturn await send();\n\t\t} catch {\n\t\t\tawait sleep(1_000);\n\t\t}\n\t}\n}\n```",
		},
		{
			label: "Backoff with jitter",
			description: "Spreads the retries out",
			recommended: true,
			preview:
				"```ts\nexport async function retry(send: () => Promise<void>) {\n\tfor (let tries = 0; tries < 5; tries++) {\n\t\ttry {\n\t\t\treturn await send();\n\t\t} catch {\n\t\t\t// 0.5 s, 1 s, 2 s, ... each up to twice as long\n\t\t\tawait sleep(500 * 2 ** tries * (1 + Math.random()));\n\t\t}\n\t}\n}\n```",
		},
	],
};

let page: OpenedPage;
let world: World;
let session: SessionId;
afterEach(() => page?.close(context));

async function opened(
	script: readonly string[],
	{
		viewport = DESKTOP,
		scheme = "dark",
		look = true,
	}: { viewport?: Viewport; scheme?: "dark" | "light"; look?: boolean } = {},
): Promise<void> {
	const plugins = [PLUGIN, TEST_MODEL_PROVIDER, ...(look ? [GD_UI] : [])];
	page = await openPage({ plugins, as: owner, viewport, colorScheme: scheme }, context);
	world = { server: () => page.server, owner: page.as };
	const made = await newSession(world, script);
	session = made.session;
	await page.open(made.address);
	await page.browser.wait(`document.querySelector('${BOX}') !== null`);
	await say(world, session, "Build the ingest service.");
	await page.browser.wait(`document.querySelector('${CARD}') !== null`);
}
const shot = async (name: string) => {
	await new Promise((resolve) => setTimeout(resolve, 600));
	await page.browser.screenshot(join(SHOTS, `questions-${name}.png`));
};
const CODES: Readonly<Record<string, number>> = {
	Enter: 13,
	Escape: 27,
	" ": 32,
	ArrowUp: 38,
	ArrowDown: 40,
	ArrowRight: 39,
};
async function press(...keys: readonly string[]): Promise<void> {
	for (const key of keys) {
		const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
		const windowsVirtualKeyCode = CODES[key] ?? key.toUpperCase().charCodeAt(0);
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyDown", key, windowsVirtualKeyCode, text });
		await page.browser.call("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode });
	}
}
const focused = (selector: string) => page.browser.wait(`document.activeElement?.matches(${JSON.stringify(selector)})`);
/** The card takes keys a moment after it took the focus. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 600));
const nth = (selector: string, at: number) =>
	page.browser.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${at}].click()`);
const gone = () => page.browser.wait(`document.querySelector('${CARD}') === null`);

it("answers one question with its number key and gives the focus back", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([QUEUE]), "Done."]);
	await focused("[data-question-option]");
	await shot("1-single-dark");
	const above = `document.querySelector('${CARD}').getBoundingClientRect().bottom < document.querySelector('[data-composer]').getBoundingClientRect().top + 8`;
	assert.equal(await page.browser.evaluate(above), true, "it stands above the message box");
	await page.browser.wait(`document.querySelector('${CONTEXT}')?.textContent.includes("${WHY}")`);
	const inCard = `document.querySelector('${CARD}').textContent.includes("${WHY}")`;
	assert.equal(await page.browser.evaluate(inCard), false, "the transcript says why, not the card");
	await settled();
	await press("2");
	await gone();
	await focused("[data-message]");
	assert.match((await results(world, session))[0]!, /- SQS/);
	await page.browser.wait(`document.querySelector("[data-question-recap]")?.textContent.includes("SQS")`);
	const card = await page.browser.evaluate<string>(
		`document.querySelector("[data-reveal-border]:has([data-question-recap])").innerText`,
	);
	assert.deepEqual(card.split(/\n+/), [WHY, QUEUE.question, "SQS"], "only why, the question and the answer");
	await shot("2-answered-dark");
	assert.deepEqual(page.browser.errors, []);
});

it("asks several, takes several picks and own words, by keyboard", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([QUEUE, EXTRAS, NAME]), "Done."], { scheme: "light" });
	const { browser } = page;
	await focused("[data-question-option]");
	await settled();
	await press("1");
	await browser.wait(`document.querySelector('${CARD}').textContent.includes("2 of 3")`);
	await focused("[data-question-option]");
	await press("1", "3", "ArrowDown", "ArrowDown", "a", "n", "d", " ", "a", "l", "e", "r", "t", "s");
	assert.equal(await browser.evaluate(`document.querySelector('${OWN}').value`), "and alerts");
	await shot("3-several-light");
	await press("Enter");
	await browser.wait(`document.querySelector('${CARD}').textContent.includes("3 of 3")`);
	await focused("[data-question-own]");
	await shot("4-written-light");
	await press("i", "n", "g", "e", "s", "t", "Enter");
	await focused("[data-question-send]");
	await press("Enter");
	await gone();
	const [result] = await results(world, session);
	assert.match(result!, /- Kafka\n2\..*\n {3}- Retries with backoff\n {3}- Metrics\n.*and alerts\n3\..*\n.*ingest$/);
	await browser.wait(`document.querySelector("[data-question-recap]")?.textContent.includes("ingest")`);
	await shot("5-recap-light");
	assert.deepEqual(browser.errors, []);
});

it("folds to a line, keeps what was chosen, and unfolds", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([EXTRAS]), "Done."]);
	const { browser } = page;
	await focused("[data-question-option]");
	await nth(OPTION, 1);
	await nth(OPTION, 2);
	const { x, y, width, height } = await browser.box(OPTION);
	const over = { type: "mouseMoved", x: x + width / 2, y: y + height / 2 };
	await browser.call("Input.dispatchMouseEvent", over);
	await shot("14-picked-dark");
	await press("Escape");
	await focused("[data-question-show]");
	await shot("6-folded-dark");
	await browser.click(`${CARD} [data-question-show]`);
	await browser.wait(`document.querySelectorAll('${OPTION}[aria-selected="true"]').length === 2`);
	await browser.click(SEND);
	await gone();
	assert.match((await results(world, session))[0]!, /- Dead letters/);
	assert.deepEqual(browser.errors, []);
});

it("shows small previews as tiles and large ones beside the list", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([EMPTY, RETRY]), "Done."]);
	const { browser } = page;
	await browser.wait(`document.querySelectorAll('${OPTION} [data-question-preview]').length === 3`);
	await shot("7-tiles-dark");
	await nth(OPTION, 0);
	await browser.wait(`document.querySelectorAll('${SHOWN}').length === 1`);
	await browser.wait(`document.querySelector('${SHOWN}').textContent.includes("Math.random")`);
	await shot("8-beside-dark");
	await press("ArrowUp");
	await browser.wait(`!document.querySelector('${SHOWN}').textContent.includes("Math.random")`);
	await browser.click(`${CARD} [data-question-dismiss]`);
	await gone();
	assert.match((await results(world, session))[0]!, /dismissed the questions/);
	await browser.wait(`document.querySelector("[data-question-recap]")?.textContent.includes("Dismissed")`);
	await shot("13-dismissed-dark");
	assert.deepEqual(browser.errors, []);
});

for (const viewport of [DESKTOP, { ...DESKTOP, width: 700 }])
	it(
		`keeps the options still as the pointer shows another preview, ${viewport.width} wide`,
		{ skip: BROWSER_SKIP },
		async () => {
			await opened(
				[
					asking([{ ...RETRY, options: [RETRY.options![0]!, { label: "Never", preview: "throw error;" }] }]),
					"Done.",
				],
				{
					viewport,
				},
			);
			const { browser } = page;
			await browser.wait(`document.querySelectorAll('${OPTION}').length === 2`);
			await settled();
			const tops = () =>
				browser.evaluate<string>(
					`[...document.querySelectorAll('${OPTION}')].map((e) => e.getBoundingClientRect().top).join()`,
				);
			const before = await tops();
			for (const [option, words] of [
				["Never", "throw error"],
				["Fixed delay", "export async"],
				["Never", "throw error"],
			]) {
				const at = `[...document.querySelectorAll('${OPTION}')].find((e) => e.textContent.includes("${option}")).getBoundingClientRect()`;
				const { x, y } = await browser.evaluate<{ x: number; y: number }>(
					`(({ x, y }) => ({ x: x + 40, y: y + 8 }))(${at})`,
				);
				await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
				await browser.wait(`document.querySelector('${SHOWN}')?.textContent.includes("${words}")`);
				assert.equal(await tops(), before);
			}
			await shot(`15-still-${viewport.width}`);
			assert.deepEqual(browser.errors, []);
		},
	);

const LONG = [
	"The ingest service takes events from 40 clients. Today it writes them straight to Postgres, and a restart drops the ones in flight.",
	"",
	"What I found:",
	"",
	"- Peak load is **3,200 events a second**, and it doubled in six months.",
	"- Two consumers already read the same events: billing and the dashboard.",
	"- `ingest/writer.ts` has no retry, so a slow database loses events too.",
	"",
	"I recommend Kafka. It keeps a day of events, so a broken consumer can replay them. It is one more system to run; SQS avoids that but cannot replay.",
].join("\n");

for (const viewport of [DESKTOP, PHONE])
	it(
		`keeps a long reason in the transcript, above the card, ${viewport.width} wide`,
		{ skip: BROWSER_SKIP },
		async () => {
			await opened([asking([QUEUE], LONG), "Done."], { viewport });
			const { browser } = page;
			await browser.wait(`document.querySelector('${CONTEXT} li') !== null`);
			await settled();
			await shot(`16-long-${viewport.width}`);
			const clear = `document.querySelector('${CONTEXT}').getBoundingClientRect().bottom <= document.querySelector('${CARD}').getBoundingClientRect().top`;
			assert.equal(await browser.evaluate(clear), true, "its end shows above the card");
			assert.deepEqual(browser.errors, []);
		},
	);

it("lets a message in the box stand for the answer", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([QUEUE]), "Done."], { look: false });
	const { browser } = page;
	await shot("9-built-in-look");
	await browser.click(BOX);
	await browser.type(BOX, "What does replay cost?");
	await browser.click("[data-composer-send]");
	await gone();
	assert.match((await results(world, session))[0]!, /wrote a message instead/);
	assert.deepEqual(browser.errors, []);
});

it("keeps chat Send reachable above the phone keyboard while a question waits", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([QUEUE]), "Done."], { viewport: PHONE });
	const { browser } = page;
	await browser.settled(CARD);
	await tap(browser, BOX);
	await browser.size({ ...PHONE, height: 390 });
	await browser.call("Input.insertText", {
		text: "Before we choose a queue,\ncompare replay costs\nfor a full day of events.\nInclude:\n- Storage\n- Network\n- Compute",
	});
	await shot("17-phone-keyboard");
	const send = "[data-composer-send]";
	const reached = await browser.evaluate(`(() => {
		const button = document.querySelector('${send}');
		const { top, bottom, left, right } = button.getBoundingClientRect();
		const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
		return { visible: top >= 0 && bottom <= innerHeight, reached: button.contains(hit) };
	})()`);
	assert.deepEqual(reached, { visible: true, reached: true });
	await browser.settled(`${CARD} p`);
	const option = await browser.box(OPTION);
	const x = option.x + option.width / 2;
	const y = option.y + option.height / 2;
	await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
	for (let step = 1; step <= 10; step++)
		await browser.call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - step * 30 }] });
	await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await browser.settled(OWN);
	await assertButtonsReached(browser, "[data-composer]", [send]);
	await tap(browser, send);
	await gone();
	assert.match((await results(world, session))[0]!, /wrote a message instead/);
	assert.deepEqual(browser.errors, []);
});

for (const scheme of ["dark", "light"] as const)
	it(`fits a phone, ${scheme}`, { skip: BROWSER_SKIP }, async () => {
		await opened([asking([RETRY, EXTRAS]), "Done."], { viewport: PHONE, scheme });
		const { browser } = page;
		await shot(`10-phone-${scheme}`);
		await browser.click(`${OPTION}[tabindex="-1"]`);
		await browser.click(SEND);
		await browser.wait(`document.querySelector('${CARD}').textContent.includes("2 of 2")`);
		await browser.click(OPTION);
		await shot(`11-phone-several-${scheme}`);
		await browser.click(SEND);
		await gone();
		assert.match((await results(world, session))[0]!, /- Fixed delay\n2\..*\n {3}- Retries/);
		assert.deepEqual(browser.errors, []);
	});

/** Each text in the card: whether it is the field, its size and its line. */
const TYPE = `[...document.querySelectorAll('${CARD} *')]
	.filter((e) => e.matches("textarea") || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
	.map((e) => [e.matches("textarea"), parseFloat(getComputedStyle(e).fontSize), parseFloat(getComputedStyle(e).lineHeight)])`;

it("follows gd-ui's text size, and keeps a phone's field at 16 px", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([{ ...EMPTY, multiSelect: true }, NAME]), "Done."], { viewport: PHONE });
	const { browser } = page;
	await browser.wait(`document.querySelector('${CARD} [data-question-preview]') !== null`);
	const sized = (factor: number) =>
		browser.evaluate<readonly [boolean, number, number][]>(
			`document.documentElement.style.setProperty("--gd-interface-phone", "${factor}"), ${TYPE}`,
		);
	const designed = await sized(1);
	for (const factor of [1.25, 0.8]) {
		const scaled = (size: number, least: number) => Math.round(Math.max(least, size * factor));
		assert.deepEqual(
			(await sized(factor)).map(([field, size, line]) => [field, Math.round(size), Math.round(line)]),
			designed.map(([field, size, line]) => [field, scaled(size, field ? 16 : 0), scaled(line, field ? 20 : 0)]),
		);
	}
	assert.deepEqual(browser.errors, []);
});

it("asks in the Inbox too", { skip: BROWSER_SKIP }, async () => {
	await opened([asking([QUEUE, EXTRAS]), "Done."]);
	const { browser } = page;
	await browser.click("[data-coding-inbox-entry]");
	await browser.click("[data-coding-inbox-row]");
	const card = "[data-question-card]";
	await browser.wait(`document.querySelector('${card}') !== null`);
	await shot("12-inbox-dark");
	await browser.click(`${card} [data-question-option]`);
	await browser.wait(`document.querySelector('${card}').textContent.includes("2 of 2")`);
	await browser.click(`${card} [data-question-option]`);
	await browser.click(`${card} [data-question-send]`);
	assert.match((await results(world, session))[0]!, /- Kafka\n2\..*\n {3}- Retries/);
	assert.deepEqual(browser.errors, []);
});
