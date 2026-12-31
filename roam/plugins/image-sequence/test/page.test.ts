// A sequence in a real page: images of separate calls reviewed beside the answer, and the way to a source and back.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, ThingsList, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	BROWSER_SKIP,
	callAnswer,
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	person,
	SHOTS,
	TEST_MODEL_PROVIDER,
	thingsStore,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { newSession, say } from "../../subagent-threads/test/world.ts";
import { SHOW_TOOL } from "../contract.ts";
import { BEFORE, DESIGN, LOGO, RESULT } from "./drawing.ts";

const PLUGIN = join(import.meta.dirname, "..");
const PLUGINS = [PLUGIN, join(PLUGIN, "..", "gd-ui"), TEST_MODEL_PROVIDER];
const CARD = "[data-image-sequence]";
const item = (at: number) => `${CARD} [data-image-sequence-item]:nth-child(${at})`;
const REVIEW = "[data-image-review]";
const BIG = `${REVIEW} [data-image-review-image]`;
const STEPS = "[data-transcript-steps]";

const ANSWER = "The new list matches the design: warm ground, five notes in sight, and the button on the right.";
/** Ends a turn of its own, long before the answer. */
const MADE = "The first two are made.";
const SCRIPT = [
	callAnswer("read", { path: "before.png" }),
	callAnswer("bash", { command: "cat stored/design.png > design.png" }),
	callAnswer("read", { path: "logo.png" }),
	callAnswer("bash", { command: "cat stored/result.png > result.png && echo '12 tests passed'" }),
	callAnswer(SHOW_TOOL, {
		title: "Notes list redesign",
		images: [
			{ label: "Before", path: "before.png" },
			{ label: "Generated design", path: "design.png" },
			{ label: "Phone design", path: "phone.png" },
			{ label: "Test result", path: "result.png" },
		],
	}),
	ANSWER,
];

let page: OpenedPage;
let folder: string;
afterEach(async () => {
	await page?.close(context);
	if (folder !== undefined) await rm(folder, { recursive: true, force: true });
});

async function opened(
	viewport: Viewport,
	{
		script = SCRIPT,
		attach = false,
		reader = false,
		count = 4,
	}: {
		readonly script?: readonly string[];
		/** Sends `before.png` with the message. */
		readonly attach?: boolean;
		/** Looks at the page as a person who may only read. */
		readonly reader?: boolean;
		readonly count?: number;
	} = {},
) {
	page = await openPage(
		{
			plugins: PLUGINS,
			as: reader ? (server, ctx) => person(server, { name: "Anna" }, ctx) : owner,
			viewport,
			colorScheme: "dark",
		},
		context,
	);
	const world = { server: page.server, owner: await owner(page.server, context) };
	const made = await newSession(world, {}, () => script);
	folder = made.folder;
	await mkdir(join(folder, "stored"));
	for (const [name, bytes] of Object.entries({
		"before.png": BEFORE,
		"stored/design.png": DESIGN,
		"stored/result.png": RESULT,
		"logo.png": LOGO,
	}))
		await writeFile(join(folder, name), bytes);
	if (reader)
		await page.server.host.root(async (ctx) => {
			const store = await thingsStore(page.server.host, ctx);
			const party = { kind: "person", person: page.as.person } as const;
			const by = { kind: "person", person: world.owner.person } as const;
			const workspace = made.address.split("/")[3] as WorkspaceId;
			await store.setRole({ workspace, party, role: "viewer", source: { kind: "manual" }, by }, ctx);
		}, context);
	await page.open(made.address);
	if (!reader) await page.browser.wait(`document.querySelector('[data-composer] [data-message]') !== null`);
	await say(
		world,
		made.session,
		"Redesign the notes list, and show me before and after.",
		...(attach ? [await fileMention(join(folder, "before.png"))] : []),
	);
	if (script.includes(MADE)) {
		await says(MADE);
		await say(world, made.session, "Then run the checks.");
	}
	await says(ANSWER);
	await settled(count);
	return { address: made.address };
}

const fileMention = (path: string) =>
	page.server.host.root(async (ctx) => {
		const pi = await (await ctx.get(Things, {})).pi({}, ctx);
		const list = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
		const { rows } = await until(list.list, (all) => all.rows.length > 0, within("this device", ctx));
		return {
			kind: "mention",
			type: "pi.files.file" as never,
			subject: { machine: rows[0]!.thing as string, path },
			label: "before.png",
		} as const;
	}, context);
const says = (words: string) =>
	page.browser.wait(`document.body.innerText.includes(${JSON.stringify(words.slice(0, 40))})`);
const settled = (count: number) =>
	page.browser.wait(
		`document.querySelectorAll('${CARD} [data-image-sequence-item]:not([data-image-sequence-item=loading])').length === ${count}`,
	);
const states = () =>
	page.browser.evaluate<string[]>(
		`[...document.querySelectorAll('${CARD} [data-image-sequence-item]')].map((each) => each.dataset.imageSequenceItem)`,
	);
const position = (words: string) =>
	page.browser.wait(`document.querySelector('[data-image-review-position]')?.textContent === '${words}'`);
const drawn = () =>
	page.browser.evaluate<string[]>(
		`[...document.querySelectorAll('${REVIEW} figure')].map((each) => each.querySelector('figcaption > :first-child').textContent)`,
	);
const pans = () =>
	page.browser.evaluate<number[][]>(
		`[...document.querySelectorAll('${BIG}')].map((each) => [Math.round(each.scrollLeft), Math.round(each.scrollTop)])`,
	);
/** Moves the pair's first side, and answers where both sides came to stand. */
const panned = async (left: number, top: number) => {
	await page.browser.evaluate(`document.querySelector('${BIG}').scrollTo(${left}, ${top})`);
	await page.browser.wait(
		`[...document.querySelectorAll('${BIG}')].every((each) => Math.abs(each.scrollLeft - ${left}) <= 1 && Math.abs(each.scrollTop - ${top}) <= 1)`,
	);
	return pans();
};
const shut = () => page.browser.wait(`document.querySelector('${REVIEW}') === null`);
const still = () => page.browser.wait(`document.getAnimations().every((each) => each.playState !== "running")`);
const shot = async (name: string) => {
	await still();
	await page.browser.screenshot(join(SHOTS, `image-sequence-${name}.png`));
};

it("reviews three calls' images beside the answer", { skip: BROWSER_SKIP }, async () => {
	const { address } = await opened(DESKTOP);
	const { browser } = page;
	// Beside the answer, in order, each with its call. The logo, read in between, is no part of it.
	assert.deepEqual(await states(), ["shown", "shown", "failed", "shown"]);
	const words = await browser.evaluate<string>(`document.querySelector('${CARD}').innerText`);
	assert.match(words, /Before[\s\S]*Call: read[\s\S]*Generated design[\s\S]*Call: bash[\s\S]*Test result/);
	assert.match(words, /No source call found/);
	assert.doesNotMatch(words, /logo/);
	await shot("card");
	await assertButtonsReached(browser, item(1), ["button:first-of-type", "[data-image-sequence-source]"]);

	// Any two at their own pixels.
	await browser.click("[data-image-sequence-compare]");
	await position("2 of 4");
	assert.deepEqual(await drawn(), ["1Before", "2Generated design"]);
	await shot("pair");
	await browser.click('[data-image-review-frame="3"]');
	await position("4 of 4");
	assert.deepEqual(await drawn(), ["1Before", "4Test result"]);
	await browser.click("[data-image-review-full]");
	await browser.wait(`document.querySelectorAll('${BIG} img').length === 2`);
	assert.deepEqual(
		await browser.evaluate(
			`[...document.querySelectorAll('${BIG} img')].map((each) => [each.clientWidth, each.clientHeight, each.naturalWidth])`,
		),
		[
			[1440, 900, 1440],
			[1440, 900, 1440],
		],
	);
	// Both sides move together.
	const region = await panned(300, 120);
	await shot("pair-full");

	// To a source from there and back: the same pair, at the same region, still moving together.
	await browser.click(`${REVIEW} figure:nth-of-type(2) [data-image-sequence-source]`);
	await shut();
	await browser.click("[data-image-sequence-back]");
	await position("4 of 4");
	assert.deepEqual(await drawn(), ["1Before", "4Test result"]);
	await still();
	assert.deepEqual(await pans(), region);
	await shot("pair-full-back");
	await panned(340, 60);

	// Through the rest, the missing one too, which says why.
	await browser.click("[data-image-review-previous]");
	await position("3 of 4");
	assert.match(
		await browser.evaluate(`document.querySelector('[data-image-review-unavailable]').innerText`),
		/Image unavailable\s+It was not found/,
	);
	await shot("unavailable");
	await browser.click("[data-image-review-one]");
	await browser.click("[data-image-review-fit]");
	await browser.click("[data-image-review-previous]");
	await position("2 of 4");
	assert.deepEqual(await drawn(), ["2Generated design"]);

	// To the call it came from, opened at that call, and back to the same image.
	const before = await browser.evaluate<number>(`document.querySelector('[data-transcript-scroller]').scrollTop`);
	await browser.click(`${REVIEW} [data-image-sequence-source]`);
	await shut();
	await browser.wait(`document.querySelector('${STEPS}')?.innerText.includes("stored/design.png") === true`);
	await shot("source");
	await browser.click("[data-image-sequence-back]");
	await position("2 of 4");
	assert.deepEqual(await drawn(), ["2Generated design"]);
	assert.equal(await browser.evaluate(`document.querySelector('[data-transcript-scroller]').scrollTop`), before);

	// Its file opens in Pi's own viewer over the review, and from there in a tab; the browser's Back leads back.
	await browser.click(
		`${REVIEW} [data-image-sequence-file] [role=button], ${REVIEW} [data-image-sequence-file] button`,
	);
	await browser.click("[data-files-viewer-open]");
	await shut();
	await browser.wait(`location.pathname.includes("design.png")`);
	await browser.wait(`document.querySelector('[data-files-image]')?.naturalWidth === 1440`);
	await shot("file");
	await browser.evaluate("history.back()");
	await browser.wait(`!location.pathname.includes("design.png")`);
	await browser.click("[data-image-sequence-back]");
	await position("2 of 4");

	// A file gone later leaves the others alone: the read's image is kept in the conversation.
	await rm(join(folder, "design.png"));
	await rm(join(folder, "before.png"));
	await page.open(address);
	await settled(4);
	assert.deepEqual(await states(), ["shown", "failed", "failed", "shown"]);
	await writeFile(join(folder, "result.png"), LOGO);
	await page.open(address);
	await settled(4);
	assert.match(await browser.evaluate(`document.querySelector('${item(4)}').innerText`), /File changed since/);
});

it("fits a phone, and comes back from a source there", { skip: BROWSER_SKIP }, async () => {
	await opened(PHONE);
	const { browser } = page;
	await shot("phone-card");
	await browser.click("[data-image-sequence-compare]");
	await position("2 of 4");
	await shot("phone-pair");
	const inside = `[...document.querySelectorAll('${REVIEW} :is(header, footer) button, ${REVIEW} figure')].every((each) => {
		const { left, right, bottom } = each.getBoundingClientRect();
		return each.closest("ol") !== null || (left >= 0 && right <= innerWidth && bottom <= innerHeight);
	})`;
	assert.equal(await browser.evaluate(inside), true);
	await browser.click("[data-image-review-full]");
	const region = await panned(500, 200);
	await browser.click(`${REVIEW} figure:nth-of-type(2) [data-image-sequence-source]`);
	await shut();
	await browser.wait(`document.querySelector('${STEPS}')?.innerText.includes("stored/design.png") === true`);
	await shot("phone-source");
	await browser.evaluate("history.back()");
	await browser.click("[data-image-sequence-back]");
	await position("2 of 4");
	assert.deepEqual(await drawn(), ["1Before", "2Generated design"]);
	await still();
	assert.deepEqual(await pans(), region);
});

it("opens the call of an image from long before", { skip: BROWSER_SKIP }, async () => {
	const { address } = await opened(DESKTOP, {
		script: [
			SCRIPT[0]!,
			SCRIPT[1]!,
			MADE,
			...Array.from({ length: 330 }, (_, at) => callAnswer("bash", { command: `echo check ${at}` })),
			...SCRIPT.slice(3),
		],
	});
	const { browser } = page;
	await page.open(address);
	await settled(4);
	// Rows still load above the card, which moves it away from a pointer.
	await browser.evaluate(`document.querySelector('${item(1)} [data-image-sequence-source]').click()`);
	await browser.wait(`document.querySelector('${STEPS} img')?.naturalWidth === 1440`);
	await shot("older");
});

it("shows a picture the person attached and one a script showed", { skip: BROWSER_SKIP }, async () => {
	await opened(DESKTOP, {
		attach: true,
		count: 2,
		script: [
			callAnswer("codemode", { code: `image(await tools.read({ path: "logo.png" })); return "The logo.";` }),
			callAnswer(SHOW_TOOL, {
				title: "Logo",
				images: [
					{ label: "Attached", image: "8.0.3" },
					{ label: "Logo", image: "19.0.2" },
				],
			}),
			ANSWER,
		],
	});
	const { browser } = page;
	assert.deepEqual(await states(), ["shown", "shown"]);
	assert.match(
		await browser.evaluate(`document.querySelector('${CARD}').innerText`),
		/Attached\s+Message[\s\S]*Logo\s+Call: codemode/,
	);
	await shot("message");
	await browser.click(`${item(1)} button`);
	await position("1 of 2");
	const before = await browser.evaluate<string>("location.href");
	await browser.click(`${REVIEW} [data-image-sequence-source]`);
	await shut();
	await browser.wait(`location.href !== ${JSON.stringify(before)}`);
	await shot("message-source");
	await browser.click("[data-image-sequence-back]");
	await position("1 of 2");
	// Closed by hand, there is nothing to go back to.
	await browser.click(`${REVIEW} header [aria-label=Close]`);
	await shut();
	assert.equal(await browser.evaluate(`document.querySelector('[data-image-sequence-back]')`), null);
});

it("leaves out only the file a reader may not open", { skip: BROWSER_SKIP }, async () => {
	const outside = await mkdtemp(join(tmpdir(), "outside-"));
	const design = join(outside, "design.png");
	try {
		await opened(DESKTOP, {
			reader: true,
			count: 3,
			script: [
				SCRIPT[0]!,
				callAnswer("bash", { command: `cat stored/design.png > ${design}` }),
				SCRIPT[3]!,
				callAnswer(SHOW_TOOL, {
					title: "Notes list redesign",
					images: [
						{ label: "Before", path: "before.png" },
						{ label: "Generated design", path: design },
						{ label: "Test result", path: "result.png" },
					],
				}),
				ANSWER,
			],
		});
		assert.deepEqual(await states(), ["shown", "failed", "shown"]);
		await page.browser.click(`${item(2)} button`);
		await position("2 of 3");
		await shot("refused");
		assert.match(
			await page.browser.evaluate(`document.querySelector('[data-image-review-unavailable]').innerText`),
			/Image unavailable\s+The file is gone, or you have no access to it/,
		);
	} finally {
		await rm(outside, { recursive: true, force: true });
	}
});

/** An answer that names images as agents write them, from a folder of their own, and one that is gone. */
async function answered(viewport: Viewport) {
	const shots = await mkdtemp(join(tmpdir(), "named-"));
	const answer = [
		"Here are the screens.",
		"",
		"### UI Screenshots",
		`- Before: [before.png](file://${shots}/before.png)`,
		`- Design and result: \`${shots}/design.png\`, ![Result](${shots}/result.png)`,
		"- Logo: `logo.png`",
		`- Gone: \`${shots}/gone.png\``,
		"",
		"Let me know if you want any tweaks.",
	].join("\n");
	page = await openPage({ plugins: PLUGINS, as: owner, viewport, colorScheme: "dark" }, context);
	const world = { server: page.server, owner: await owner(page.server, context) };
	const made = await newSession(world, {}, () => [answer]);
	folder = made.folder;
	for (const [name, bytes] of Object.entries({ "before.png": BEFORE, "design.png": DESIGN, "result.png": RESULT }))
		await writeFile(join(shots, name), bytes);
	await writeFile(join(folder, "logo.png"), LOGO);
	await page.open(made.address);
	await page.browser.wait(`document.querySelector('[data-composer] [data-message]') !== null`);
	await say(world, made.session, "Show me the screens.");
	await says("Let me know if you want any tweaks.");
	await page.browser.wait(`document.querySelectorAll('${INLINE} img').length === 4`);
	await page.browser.wait(`[...document.querySelectorAll('${INLINE} img')].every((each) => each.complete)`);
	await page.browser.wait(`document.querySelector('[data-image-sequence-inline] [role=img]') === null`);
	return shots;
}

const INLINE = "[data-transcript-answer] [data-image-sequence-inline-image]";

it("draws the images an answer names right after their lines", { skip: BROWSER_SKIP }, async () => {
	const shots = await answered(DESKTOP);
	const { browser } = page;
	try {
		// Each image in its list item, after its words, in the order written; the gone one leaves no trace.
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll('[data-transcript-answer] li')].map((item) => [
					item.textContent.trim().split(' ')[0],
					[...item.querySelectorAll('img')].map((each) => each.alt),
					item.lastElementChild.matches('[data-image-sequence-inline]'),
				])`,
			),
			[
				["Before:", ["before.png"], true],
				["Design", ["design.png", "Result"], true],
				["Logo:", ["logo.png"], true],
				["Gone:", [], false],
			],
		);
		await shot("answer");
		await assertButtonsReached(browser, "[data-transcript-answer] li:nth-of-type(2)", [
			"[data-image-sequence-inline-image]",
		]);

		// A press opens it full size, among the answer's other images.
		await browser.click(`[data-transcript-answer] li:nth-of-type(2) [data-image-sequence-inline-image]:nth-child(2)`);
		await position("3 of 4");
		assert.deepEqual(await drawn(), ["3Result"]);
		await shot("answer-review");
		await browser.click("[data-image-review-pair]");
		assert.deepEqual(await drawn(), ["1before.png", "3Result"]);
		await browser.evaluate(`document.querySelector('${REVIEW} [aria-label="Close"]').click()`);
		await shut();

		// The transcript drawing the answer again keeps each image in its place.
		await browser.evaluate(`document.querySelector('[data-transcript-answer] li').append(' again')`);
		await browser.wait(
			`document.querySelector('[data-transcript-answer] li').lastElementChild?.matches('[data-image-sequence-inline]') === true`,
		);
	} finally {
		await rm(shots, { recursive: true, force: true });
	}
});

it("draws an answer's images on a phone", { skip: BROWSER_SKIP }, async () => {
	const shots = await answered(PHONE);
	try {
		await shot("phone-answer");
		const fits = `[...document.querySelectorAll('${INLINE}')].every((each) => {
			const { left, right } = each.getBoundingClientRect();
			return left >= 0 && right <= innerWidth;
		})`;
		assert.equal(await page.browser.evaluate(fits), true);
		await page.browser.click(`${INLINE}`);
		await position("1 of 4");
		await shot("phone-answer-review");
	} finally {
		await rm(shots, { recursive: true, force: true });
	}
});
