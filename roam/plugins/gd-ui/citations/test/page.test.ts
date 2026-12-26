// Select from a real answer, edit in the draft, and check the committed input separately from the sent chips.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, sessionOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { inputMentions } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	type Browser,
	DESKTOP,
	ids,
	PHONE,
	ROOT_CONVERSATION,
	SHOTS,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { assertButtonsReached, tap } from "../../../../test/pointer.ts";
import { openShop, type Shop } from "../../../../test/shop.ts";

const BOX = "[data-composer] [data-message]";
const SEND = "[data-composer-send]";
const ANSWER = "[data-transcript-answer=final]:has([data-transcript-answer-foot]) [data-transcript-markdown]";
const ACTION = "[data-cite-action]";
const PANEL = "[data-cite-editor]";
const EDITOR = `${PANEL} textarea`;
const SAVE = "[data-cite-save]";
const CANCEL = "[data-cite-cancel]";
const CHIP = '[data-cite-chip="composer"]';
const EDIT = "[data-cite-edit]";
const REMOVE = "[data-cite-remove]";
const SENT = '[data-cite-chip="transcript"]';
const PREVIEW = "[data-cite-preview]";

const BUFFER = "Buffer readings locally";
const RETRY = "Retry uploads";
const CODE = "retry(upload);";
const DRAFT = "Keep the current schema.";
const FIRST = "Keep one hour.";
const EDITED = "Keep one day of readings on disk, then drop the oldest batch first.";
const COMMENT = "Use exponential backoff.";
const DETAIL =
	"Store each reading with its timestamp and a sequence number. Keep the original timestamp when the connection returns, and skip records that the server has already confirmed.";
const SCRIPT = [
	`${BUFFER}. ${RETRY} after reconnecting.\n\n${DETAIL}\n\n\`\`\`\n${CODE}\n\`\`\``,
	"I’ll make those changes.",
];

let world: Shop;
let browser: Browser;
let session: SessionId;
afterEach(() => world?.close());

async function open(look: "wide-dark" | "narrow-light", answer = SCRIPT[0]!): Promise<void> {
	world = await openShop([join(import.meta.dirname, "../..")]);
	const { page, pi, shop } = world;
	browser = page.browser;
	if (look === "narrow-light") {
		await browser.size(PHONE);
		await browser.colorScheme("light");
	}
	const provider = await testModelProvider(
		page.server,
		{ workspace: shop, by: page.as, script: [answer, SCRIPT[1]!] },
		context,
	);
	session = await page.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: page.as.person } as const;
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: shop, name: "Recover missing readings", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
	await browser.type(BOX, "How should we handle a network outage?");
	await browser.click(SEND);
	await browser.wait(`document.querySelector('${ANSWER}') !== null`);
}

const shot = (name: string) => browser.screenshot(join(SHOTS, `citations-${name}.png`));
const gone = (selector: string) => browser.wait(`document.querySelector('${selector}') === null`);
const count = (selector: string) => browser.evaluate<number>(`document.querySelectorAll('${selector}').length`);
const comment = () => browser.evaluate<string>(`document.querySelector('${EDITOR}').value`);
const focused = (selector: string) => browser.evaluate<boolean>(`document.activeElement.matches('${selector}')`);

const mouse = (type: string, x: number, y: number, buttons: number) =>
	browser.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });

/** Drag across the words themselves, using the rendered text for the coordinates. */
async function select(quote: string): Promise<void> {
	const { left, right, y } = await browser.evaluate<{ left: number; right: number; y: number }>(`(() => {
		const answer = document.querySelector('${ANSWER}');
		answer.scrollIntoView({ block: "nearest" });
		const nodes = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
		const quote = ${JSON.stringify(quote)};
		while (nodes.nextNode()) {
			const node = nodes.currentNode;
			const start = node.data.indexOf(quote);
			if (start < 0) continue;
			const range = document.createRange();
			range.setStart(node, start);
			range.setEnd(node, start + quote.length);
			const rect = range.getBoundingClientRect();
			return { left: rect.left + 1, right: rect.right - 1, y: rect.top + rect.height / 2 };
		}
		throw Error("Missing passage: " + quote);
	})()`);
	await mouse("mouseMoved", left, y, 0);
	await mouse("mousePressed", left, y, 1);
	await mouse("mouseMoved", right, y, 1);
	await mouse("mouseReleased", right, y, 0);
	assert.equal(await browser.evaluate("getSelection().toString()"), quote);
	await browser.settled(ACTION);
}

async function add(quote: string, look?: string): Promise<void> {
	await select(quote);
	if (look) {
		await assertButtonsReached(browser, ACTION, ["button"]);
		const fits = await browser.evaluate<boolean>(`(() => {
			const popup = document.querySelector('${ACTION}');
			return popup.scrollHeight <= popup.clientHeight && popup.scrollWidth <= popup.clientWidth;
		})()`);
		assert.ok(fits, "Comment fits without a scrollbar");
		await shot(`${look}-action`);
	}
	await browser.click(`${ACTION} button`);
	await browser.settled(PANEL);
	assert.equal(await comment(), "");
	assert.equal(await browser.text(`${PANEL} blockquote`), quote);
	if (look) {
		await assertButtonsReached(browser, "[data-cite-actions]", [SAVE, CANCEL]);
		assert.match(await browser.text("[data-cite-actions] > span"), /(?:Ctrl|⌘)\+Enter sends the whole draft/);
		const lines = await browser.evaluate<number>(`(() => {
			const range = document.createRange();
			range.selectNodeContents(document.querySelector('[data-cite-actions] > span'));
			return new Set([...range.getClientRects()].map(rect => rect.top)).size;
		})()`);
		assert.equal(lines, 1, "The send shortcut fits on one line");
	}
}

async function saved(): Promise<void> {
	await gone(EDITOR);
	await browser.settled(CHIP);
	assert.ok(await focused(BOX), "the composer gets focus after save");
	assert.equal(await count(CHIP), 1);
	assert.equal(await count("[data-transcript-user=own]"), 1, "saving did not send a second message");
	await assertButtonsReached(browser, CHIP, [EDIT, REMOVE]);
}

async function edit(): Promise<void> {
	await browser.click(`${CHIP} ${EDIT}`);
	await browser.settled(PANEL);
	assert.equal(await comment(), FIRST);
	await browser.evaluate(`document.querySelector('${EDITOR}').select()`);
	await browser.call("Input.insertText", { text: EDITED });
}

function messages(view: unknown, role: "assistant" | "user"): string[] {
	return ((view as ConversationView | null)?.entries ?? []).flatMap((entry) =>
		(entry.model ?? []).flatMap((message) => {
			if (message.role !== role) return [];
			const { content } = message;
			return typeof content === "string"
				? content
				: content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
		}),
	);
}

/** The new user input alone, not the previous answer that contains all three passages. */
async function received() {
	const { page } = world;
	const client = await page.server.client(page.as, context);
	return client.root(async (ctx) => {
		const feed = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
		const view = await until(
			withTicks(feed, "read")!.view,
			(now) => messages(now, "assistant").includes(SCRIPT[1]!),
			within("the model answered the citation", ctx),
		);
		const inputs = messages(view, "user");
		assert.equal(inputs.length, 2, "the original question and one reply");
		const input = (view as ConversationView).entries.findLast((entry) => entry.model?.[0]?.role === "user");
		const citations = inputMentions(input).map(({ subject, outcome }) => {
			assert.equal(outcome, "expanded");
			return subject;
		});
		return { text: inputs[1]!, citations };
	}, context);
}

async function preview(look: string, quote: string, note: string): Promise<void> {
	await gone(EDITOR);
	await gone(CHIP);
	await browser.settled(SENT);
	await assertButtonsReached(browser, `[data-transcript-user=own]:has(${SENT})`, [`button:has(${SENT})`]);
	if (look === "narrow-light") await tap(browser, SENT);
	else await browser.click(SENT);
	await browser.settled(PREVIEW);
	const text = await browser.text(PREVIEW);
	assert.ok(text.includes(quote), text);
	if (note) assert.ok(text.includes(note), text);
	await assertButtonsReached(browser, PREVIEW, ["button"]);
	await shot(`${look}-preview`);
	if (look === "narrow-light") await tap(browser, `${PREVIEW} button`);
	else await browser.escape();
	await gone(PREVIEW);
	assert.ok(
		await browser.evaluate(`document.activeElement === document.querySelector('${SENT}').closest('button')`),
		"focus returns to the sent chip",
	);
	assert.deepEqual(browser.errors, []);
}

it(
	"keeps unsaved changes on click-away, cancels, edits and removes, and sends the whole draft with Ctrl+Enter",
	{ skip: BROWSER_SKIP },
	async () => {
		await open("wide-dark");
		await browser.type(BOX, DRAFT);
		await add(BUFFER, "wide-dark");
		await browser.type(EDITOR, FIRST);
		// The modal intercepts the click, so browser.click(BOX) would wait for it to go away.
		const { x, y } = await browser.box(BOX);
		await mouse("mouseMoved", x + 5, y + 5, 0);
		await mouse("mousePressed", x + 5, y + 5, 1);
		await mouse("mouseReleased", x + 5, y + 5, 0);
		assert.equal(await comment(), FIRST);
		await browser.click(EDITOR);
		await browser.escape();
		await gone(EDITOR);
		assert.ok(await focused(BOX), "the composer gets focus after dismissing a new citation");
		assert.equal(await count(CHIP), 0);

		await add(RETRY);
		await browser.click(SAVE);
		await saved();
		await browser.click(`${CHIP} ${REMOVE}`);
		await gone(CHIP);
		assert.ok((await browser.text(BOX)).includes(DRAFT));

		await add(BUFFER);
		await browser.type(EDITOR, FIRST);
		await browser.enter();
		await saved();
		await edit();
		await browser.click(CANCEL);
		await gone(EDITOR);
		assert.ok(await focused(EDIT), "focus returns to the chip after cancel");
		await edit();
		await browser.click(SAVE);
		await saved();
		assert.ok((await browser.text(CHIP)).startsWith("Keep one day"));
		await shot("wide-dark-chip");

		await add(RETRY);
		await browser.type(EDITOR, COMMENT);
		await shot("wide-dark-editor");
		for (const type of ["rawKeyDown", "keyUp"])
			await browser.call("Input.dispatchKeyEvent", {
				type,
				key: "Enter",
				code: "Enter",
				windowsVirtualKeyCode: 13,
				modifiers: 2,
			});
		const input = await received();
		assert.ok(input.text.includes(DRAFT), input.text);
		assert.deepEqual(input.citations, [
			{ quote: BUFFER, comment: EDITED },
			{ quote: RETRY, comment: COMMENT },
		]);
		await preview("wide-dark", BUFFER, EDITED);
		assert.equal(await count(SENT), 2);

		// A chip scrolled out of the transcript stays mounted and passes checkVisibility().
		await browser.size({ ...DESKTOP, height: 360 });
		await browser.click(SENT);
		await browser.settled(PREVIEW);
		// A wheel, as the transcript scrolls back to its end after a scroll by script.
		const transcript = await browser.box("[data-transcript-scroller]");
		await browser.call("Input.dispatchMouseEvent", {
			type: "mouseWheel",
			x: transcript.x + 5,
			y: transcript.y + 5,
			deltaX: 0,
			deltaY: -2000,
		});
		await browser.wait(`document.querySelector('${PREVIEW}').closest('[data-anchor-hidden]') !== null`);
		assert.equal(await count(SENT), 2);
		await browser.escape();
		await gone(PREVIEW);
		assert.ok(await focused(BOX), "the composer gets focus when the sent chip is scrolled out of sight");
	},
);

it("sends a passage of fenced code as the entire reply, with no comment", { skip: BROWSER_SKIP }, async () => {
	await open("narrow-light");
	await add(CODE, "narrow-light");
	await shot("narrow-light-editor");
	await browser.click(SAVE);
	await saved();
	assert.equal(await browser.text(CHIP), CODE);
	await shot("narrow-light-chip");
	await browser.click(SEND);
	assert.deepEqual((await received()).citations, [{ quote: CODE, comment: "" }]);
	await preview("narrow-light", CODE, "");
	assert.equal(await count(SENT), 1);
});

it("keeps the comment editor whole on a phone with its keyboard up", { skip: BROWSER_SKIP }, async () => {
	await open("narrow-light", [SCRIPT[0], ...Array<string>(8).fill(DETAIL)].join("\n\n"));
	const up = () => browser.size({ ...PHONE, height: 480 });
	/** Selects the paragraphs `from` to `to` where they are on the screen, and opens the editor on them. */
	const comment = async (from: number, to = from) => {
		await browser.evaluate(`(() => {
			const lines = document.querySelectorAll('${ANSWER} p');
			getSelection().removeAllRanges();
			getSelection().setBaseAndExtent(lines[${from}], 0, lines[${to}], lines[${to}].childNodes.length);
		})()`);
		await browser.click(`${ACTION} button`);
	};
	/** The answer's paragraphs that show whole, the transcript being at its end. */
	const shown = () =>
		browser.evaluate<readonly number[]>(
			`[...document.querySelectorAll('${ANSWER} p')].flatMap((line, at) => {
				const { top, height } = line.getBoundingClientRect();
				return line.contains(document.elementFromPoint(40, top + 2)) && line.contains(document.elementFromPoint(40, top + height - 2)) ? [at] : [];
			})`,
		);
	const whole = async (when: string) => {
		await browser.wait(
			`document.querySelector('${PANEL}')?.getAnimations({ subtree: true }).length === 0 && getComputedStyle(document.querySelector('${PANEL}')).opacity === "1"`,
		);
		// The popover follows its anchor a frame later.
		await new Promise((done) => setTimeout(done, 300));
		const cut = await browser.evaluate<readonly string[]>(
			`${JSON.stringify([PANEL, EDITOR, SAVE, CANCEL])}.flatMap((selector) => {
				const { top, right, bottom, left } = document.querySelector(selector).getBoundingClientRect();
				return top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth
					? []
					: [selector + " from " + Math.round(top) + " to " + Math.round(bottom)];
			})`,
		);
		assert.deepEqual(cut, [], when);
	};
	const cancel = async () => {
		await browser.click(CANCEL);
		await gone(EDITOR);
	};

	await comment((await shown())[0]!);
	await up();
	await whole("the keyboard scrolls the passage away");
	await shot("short-keyboard");
	await cancel();

	for (const edge of [0, -1]) {
		await comment((await shown()).at(edge)!);
		await whole(`at the ${edge === 0 ? "top" : "bottom"} edge`);
		await cancel();
	}

	await comment(1, (await shown()).at(-1)!);
	await whole("on a long passage");
	await browser.type(EDITOR, FIRST);
	await browser.enter();
	await saved();
	// A finger: CDP's mouse sends no tap.
	await tap(browser, `${CHIP} ${EDIT}`);
	await whole("editing a long passage");
	await shot("short-long-edit");
	assert.deepEqual(browser.errors, []);
});

it(
	"warns before adding an oversized citation or exceeding the shared mention count",
	{ skip: BROWSER_SKIP },
	async () => {
		await open("wide-dark");
		await browser.evaluate(`(() => {
   const range=document.createRange();
   range.selectNodeContents(document.querySelector('${ANSWER}'));
   const selection=getSelection();
   selection.removeAllRanges();
   selection.addRange(range);
  })()`);
		await browser.click(`${ACTION} button`);
		await browser.settled(PANEL);
		await browser.enter();
		await saved();
		await browser.click(`${CHIP} ${EDIT}`);
		await browser.settled(PANEL);
		assert.ok(await focused(EDITOR));
		const quote = await browser.text(`${PANEL} blockquote`);
		for (const passage of [BUFFER, DETAIL, CODE]) assert.ok(quote.includes(passage), quote);
		await browser.call("Input.insertText", { text: "山".repeat(18000) });
		const disabled = () =>
			browser.wait(`document.querySelector('${SAVE}')?.disabled && document.querySelector('${PANEL} [role=alert]')`);
		await disabled();
		await browser.click(CANCEL);
		await gone(EDITOR);
		for (let i = 1; i < 20; i++) {
			await add(RETRY);
			await browser.enter();
			await gone(EDITOR);
		}
		await add(BUFFER);
		await disabled();
		await browser.enter();
		assert.equal(await count(CHIP), 20);
		assert.equal(await count(PANEL), 1);
		assert.deepEqual(browser.errors, []);
	},
);
