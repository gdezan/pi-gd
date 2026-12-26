// The shelf over the message box of a conversation a usage limit stopped, in a real page over a real server.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	SHOTS,
	type Viewport,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { LimitedProvider, scripted } from "../../../test/limited/contract.ts";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";
import { answerUsage, signIn, TEST_LOGINS } from "./stand-ins.ts";

const PLUGIN = join(import.meta.dirname, "..");
const GD_UI = join(PLUGIN, "../gd-ui");
const LIMITED = join(PLUGIN, "../../test/limited");

const SHELF = "[data-provider-usage-recovery]";
const ROW = "[data-provider-usage-recovery-row]";
const TOGGLE = "[data-provider-usage-recovery-toggle]";
const PRIMARY = "[data-provider-usage-recovery-primary]";
const DRAWER = "[data-provider-usage-recovery-drawer]";
const QUOTA = "[data-provider-usage-recovery-quota]";
const MODELS = "[data-provider-usage-recovery-models]";
const MODEL = "[data-provider-usage-recovery-model]";
const FOOT = "[data-provider-usage-recovery-foot]";
const AUTO = "[data-provider-usage-recovery-auto]";
const RAW = "[data-provider-usage-recovery-raw]";
const NOW = "[data-provider-usage-recovery-now]";
const CARD = "[data-provider-usage-card]";
const USAGE_BUTTON = "[data-coding-rail-foot] [data-provider-usage]";
const PAUSED = "[data-provider-usage-paused]";
const PAUSED_RESUME = "[data-provider-usage-paused-resume]";
const PAUSED_CANCEL = "[data-provider-usage-paused-cancel]";
/** Whether the page shows one usage button, and that one in `place`. */
const onlyButtonIn = (place: string) => `(() => {
	const seen = [...document.querySelectorAll("[data-provider-usage]")].filter((each) => each.checkVisibility());
	return seen.length === 1 && seen[0].closest("${place}") !== null;
})()`;

let answers: ReturnType<typeof answerUsage> | undefined;
let shop: Shop | undefined;
let page: OpenedPage | undefined;
afterEach(async () => {
	await shop?.close();
	await page?.close(context);
	shop = page = undefined;
	answers?.restore();
});

const q = JSON.stringify;

/** A session of the shop whose model says its usage limit is reached, open on the screen. */
async function stopped(
	viewport: Viewport,
	prompt = "Run the whole suite, then fix what fails.",
	beforeOpen?: (browser: OpenedPage["browser"]) => Promise<unknown>,
) {
	answers = answerUsage();
	answers.claude.session = 100;
	shop = await openShop([PLUGIN, GD_UI, LIMITED], viewport);
	const opened = shop.page;
	const session = await shop.start(shop.shop, "Chart the tides by station", "here", ["Read the gauge."]);
	const by = { kind: "person", person: opened.as.person } as const;
	const provide = (name: string, type: string, token: string) =>
		opened.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = { workspace: shop!.pi, name, input: { type, token }, by };
			return (await makeThing(things, LimitedProvider, made, ctx)).thing as ProviderId;
		}, context);
	const limited = await provide("Claude", "anthropic", "claude-token");
	await provide("OpenCode Go", "opencode-go", "go-key");
	await sendOn(opened, session, limited, prompt);
	await beforeOpen?.(opened.browser);
	await opened.open(`/w/${shop.pi}/${shop.shop}/${session}?app=pi.coding.app`);
	const { browser } = opened;
	await browser.wait(`document.querySelector(${q(SHELF)}) !== null`);
	await browser.settled(SHELF);
	const has = (selector: string, words: string) =>
		browser.wait(`document.querySelector(${q(selector)})?.textContent.includes(${q(words)}) === true`);
	const shot = (name: string) => browser.screenshot(join(SHOTS, `provider-usage-recovery-${name}.png`));
	return { opened, session, browser, has, shot };
}

/** Chooses the limited model for the session's main conversation, then sends it `text`. */
async function sendOn(opened: OpenedPage, session: SessionId, provider: ProviderId, text: string) {
	const client = await opened.server.client(opened.as, context);
	await client.root(async (ctx: Ctx<PiRoamPrincipal>) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the agent", ctx)))!.rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const model = { provider, model: ids.model("claude-sonnet-4-6"), thinking: "off" } as const;
		await withTicks(agent, "configure")!.setModel({ conversation: main, model }, ctx);
		await until(
			agent.conversations,
			({ rows }) => rows.some((each) => each.conversation === main && each.model?.provider === provider),
			within("the chosen model", ctx),
		);
		const send = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "send")!;
		await send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
	}, context);
}

const armed = (is: boolean) => `document.querySelector(${q(SHELF)})?.dataset.armed === "${is}"`;
const open = `document.querySelector(${q(DRAWER)})?.getBoundingClientRect().height > 100`;
const rest = () => new Promise((resolve) => setTimeout(resolve, 400));
/** The transcript's error notices a person sees. */
const NOTICES = `[...document.querySelectorAll('[data-transcript] [data-notice="negative"]')].filter((each) => each.checkVisibility())`;
const ALL_NOTICES = `document.querySelectorAll('[data-transcript] [data-notice="negative"]').length`;
const oneCalmNotice = `${NOTICES}.length === 1 && ${NOTICES}[0].matches("[data-provider-usage-limit-notice]")`;

it("arms a resume at the reset, unfolds limits and models, and cancels", { skip: BROWSER_SKIP }, async () => {
	const { browser, has, shot } = await stopped(DESKTOP);
	// Auto-resume is on by default: the shelf arrives armed, and hides every try of the limit in the transcript.
	await browser.wait(armed(true));
	await has(TOGGLE, "Resuming");
	await has(TOGGLE, "1h 4");
	await has(PRIMARY, "Cancel");
	await browser.wait(`${NOTICES}.length === 0`);
	await browser.wait(`document.querySelectorAll("[data-provider-usage-limit-hidden]").length > 0`);
	const tries = await browser.evaluate<number>(ALL_NOTICES);
	assert.ok(tries > 1, `${tries} notices`);
	await rest();
	await shot("dark");
	await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);

	// Cancel disarms it; the shelf stays because the usage reading still shows the limit.
	await browser.click(PRIMARY);
	await browser.wait(armed(false));
	await has(PRIMARY, "Resume at reset");
	await browser.wait(`${NOTICES}.length === 0`);

	// Arm it again.
	await browser.click(PRIMARY);
	await browser.wait(armed(true));
	await has(TOGGLE, "Resuming");
	await has(PRIMARY, "Cancel");
	await rest();
	await shot("armed-dark");

	await browser.click(TOGGLE);
	await browser.wait(open);
	await has(QUOTA, "Claude · Claude subscription");
	await has(QUOTA, "0% left");
	await has(QUOTA, "Fable");
	await has(MODELS, "53% left");
	await browser.settled(DRAWER);
	await rest();
	await shot("open-dark");
	await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);
	await assertButtonsReached(browser, MODELS, [`${MODEL}:first-child`, `${MODEL}:last-child`]);
	await assertButtonsReached(browser, FOOT, [AUTO, RAW, NOW]);

	await browser.wait(`document.querySelector(${q(AUTO)})?.getAttribute("aria-checked") === "true"`);
	await browser.click(AUTO);
	await browser.wait(`document.querySelector(${q(AUTO)})?.getAttribute("aria-checked") === "false"`);
	await browser.click(AUTO);
	await browser.wait(`document.querySelector(${q(AUTO)})?.getAttribute("aria-checked") === "true"`);
	await browser.click(RAW);
	await has(`${SHELF} pre`, "You've hit your usage limit");

	await browser.settled(SHELF);
	await browser.click(PRIMARY);
	await browser.wait(armed(false));
	await has(PRIMARY, "Resume at reset");

	await browser.call("Emulation.setEmulatedMedia", {
		features: [{ name: "prefers-color-scheme", value: "light" }],
	});
	await rest();
	await shot("open-light");
	await browser.click(TOGGLE);
	await browser.wait(`document.querySelector(${q(DRAWER)})?.getBoundingClientRect().height === 0`);
	await rest();
	await shot("light");

	// A click with no pointer press is a key's: the drawer is there at once.
	const duration = await browser.evaluate<string>(
		`new Promise((resolve) => {
			document.querySelector(${q(TOGGLE)}).click();
			requestAnimationFrame(() => resolve(getComputedStyle(document.querySelector(${q(DRAWER)})).transitionDuration));
		})`,
	);
	assert.equal(duration, "0s");
	assert.deepEqual(browser.errors, []);
});

it("continues on another model", { skip: BROWSER_SKIP }, async () => {
	const { browser } = await stopped(DESKTOP);
	await browser.wait(armed(true));
	await browser.click(TOGGLE);
	await browser.wait(open);
	const faux = '[data-provider-usage-recovery-model="faux-1"]';
	await browser.wait(`document.querySelector(${q(faux)})?.disabled === false`);
	await browser.settled(SHELF);
	await browser.click(faux);
	await browser.wait(`document.querySelector(${q(SHELF)}) === null`);
	await browser.wait(`document.querySelector("main").textContent.includes("Continue where you left off.")`);
	// The limit stays one calm, collapsed notice in the history of a conversation that went on.
	await browser.wait(oneCalmNotice);
	await browser.wait(`document.querySelectorAll("[data-provider-usage-limit-hidden]").length === 0`);
	const tries = await browser.evaluate<number>(ALL_NOTICES);
	assert.ok(tries > 1, `${tries} notices`);
	assert.equal(
		await browser.evaluate<number>(`document.querySelectorAll("[data-provider-usage-limit-dup]").length`),
		tries - 1,
	);
	assert.equal(
		await browser.evaluate<string>(`${NOTICES}[0].getAttribute("data-provider-usage-limit-label")`),
		"Paused at usage limit",
	);
	assert.deepEqual(browser.errors, []);
});

// Each rewrite is of the page's own hold of the session's models, so the real server leaves it loading, refuses it (a
// session it doesn't know) or fails it (params it can't read).
for (const { state, rewrite, at, says } of [
	{ state: "loading", rewrite: `""`, at: DRAWER, says: "Loading models…" },
	{
		state: "unavailable",
		rewrite: `frame.replace(/("workspace":"[^"]*)([^"])"/, (_, id, last) => id + (last === "0" ? "1" : "0") + '"')`,
		at: DRAWER,
		says: "Nothing of this session is given to you.",
	},
	{
		state: "failed",
		rewrite: `frame.replace('"agents":"own"', '"agents":"owx"')`,
		at: `${DRAWER} [data-error-line]`,
		says: "agents",
	},
]) {
	it(`says the models are ${state}, not that there is no other`, { skip: BROWSER_SKIP }, async () => {
		const { browser, has, shot } = await stopped(DESKTOP, undefined, (browser) =>
			browser.call("Page.addScriptToEvaluateOnNewDocument", {
				source: `const send = WebSocket.prototype.send;
WebSocket.prototype.send = function (data) {
	const frame = Array.from(new Uint8Array(data.buffer ?? data, data.byteOffset, data.byteLength), (byte) => String.fromCharCode(byte)).join("");
	if (!frame.includes('"agents":"own"')) return send.call(this, data);
	const changed = ${rewrite};
	if (changed !== "") send.call(this, Uint8Array.from(changed, (char) => char.charCodeAt(0)));
};`,
			}),
		);
		await browser.click(TOGGLE);
		await browser.wait(open);
		await has(DRAWER, "Continue on another model");
		await has(at, says);
		await browser.settled(DRAWER);
		await rest();
		await shot(`models-${state}`);
		const drawn = await browser.evaluate<string>(`document.querySelector(${q(DRAWER)}).innerText`);
		assert.ok(!drawn.includes("No other model is offered here."), drawn);
		assert.equal(await browser.evaluate<number>(`document.querySelectorAll(${q(MODEL)}).length`), 0);
		await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);
		assert.deepEqual(browser.errors, []);
	});
}

it("says no other model is offered once the models are read and there is none", { skip: BROWSER_SKIP }, async () => {
	const { opened, session, browser, has, shot } = await stopped(DESKTOP);
	await browser.click(TOGGLE);
	await browser.wait(open);
	await has(MODELS, "53% left");
	const client = await opened.server.client(opened.as, context);
	const offered = await client.root(async (ctx: Ctx<PiRoamPrincipal>) => {
		const models = await ctx.get(SessionModels, { workspace: session, agents: "own" });
		return (await until(models.providers, ({ length }) => length > 0, within("the providers", ctx)))!;
	}, context);
	await opened.server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		for (const thing of offered) await things.remove({ thing }, ctx);
	}, context);
	await has(DRAWER, "No other model is offered here.");
	await browser.settled(DRAWER);
	await rest();
	await shot("models-empty");
	assert.equal(await browser.evaluate<number>(`document.querySelectorAll(${q(MODEL)}).length`), 0);
	assert.deepEqual(browser.errors, []);
});

it("unfolds on a phone", { skip: BROWSER_SKIP }, async () => {
	const { browser, has, shot } = await stopped(PHONE);
	await browser.wait(armed(true));
	await has(TOGGLE, "Resuming");
	await rest();
	await shot("phone");
	await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);
	const height = await browser.evaluate<number>(`document.querySelector(${q(ROW)}).getBoundingClientRect().height`);
	assert.ok(height >= 44, `the row is ${height}px`);
	await tap(browser, TOGGLE);
	await browser.wait(open);
	await has(QUOTA, "0% left");
	await browser.settled(DRAWER);
	await rest();
	await shot("open-phone");
	await assertButtonsReached(browser, FOOT, [AUTO, RAW, NOW]);
	assert.deepEqual(browser.errors, []);
});

it("flags a long wait warmly on the shelf", { skip: BROWSER_SKIP }, async () => {
	const { browser, has, shot } = await stopped(
		DESKTOP,
		`Go. ${scripted({ fail: "429 rate_limit_error: You've hit your usage limit. Try again in 3 days." })}`,
	);
	await browser.wait(armed(true));
	await browser.wait(`document.querySelector(${q(SHELF)})?.hasAttribute("data-long-wait") === true`);
	await has(TOGGLE, "Resuming");
	await has(TOGGLE, "3d 0h");
	await has(TOGGLE, "Long wait");
	await browser.wait(`${NOTICES}.length === 0`);
	await rest();
	await shot("long-wait-dark");
	await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);
	assert.deepEqual(browser.errors, []);
});

it("summarizes paused conversations in the usage card and cancels all", { skip: BROWSER_SKIP }, async () => {
	const { browser, has } = await stopped(DESKTOP);
	await browser.wait(armed(true));
	await browser.wait(`document.querySelector(${q(USAGE_BUTTON)})?.ariaLabel?.includes("1 paused") === true`);
	await browser.click(USAGE_BUTTON);
	await browser.wait(`document.querySelector(${q(CARD)})?.checkVisibility() === true`);
	await browser.wait(`document.querySelector(${q(PAUSED)})?.checkVisibility() === true`);
	await has(PAUSED, "Paused for reset");
	await has(PAUSED, "Claude");
	await has(PAUSED, "1 paused");
	await has(PAUSED, "resumes ");
	await browser.settled(PAUSED);
	await rest();
	await browser.screenshot(join(SHOTS, "provider-usage-recovery-paused-dark.png"));
	await assertButtonsReached(browser, PAUSED, [PAUSED_RESUME, PAUSED_CANCEL]);

	await browser.click(PAUSED_CANCEL);
	await browser.wait(`document.querySelector(${q(PAUSED)}) === null`);
	await browser.wait(`document.querySelector(${q(USAGE_BUTTON)})?.ariaLabel?.includes("paused") !== true`);
	if (await browser.evaluate<boolean>(`document.querySelector(${q(CARD)})?.checkVisibility() === true`))
		await browser.escape();
	await browser.wait(`document.querySelector(${q(CARD)}) === null`);
	await browser.wait(`document.querySelector(${q(SHELF)}) !== null && ${armed(false)}`);
	await has(PRIMARY, "Resume at reset");
	await browser.settled(SHELF);
	await assertButtonsReached(browser, ROW, [TOGGLE, PRIMARY]);
	assert.deepEqual(browser.errors, []);
});

it("resumes every paused conversation from the usage card", { skip: BROWSER_SKIP }, async () => {
	const { browser, has } = await stopped(DESKTOP);
	await browser.wait(armed(true));
	// Turn the default off so the limited stand-in's next failure is not armed again.
	await browser.click(TOGGLE);
	await browser.wait(open);
	await browser.wait(`document.querySelector(${q(AUTO)})?.getAttribute("aria-checked") === "true"`);
	await browser.click(AUTO);
	await browser.wait(`document.querySelector(${q(AUTO)})?.getAttribute("aria-checked") === "false"`);
	await browser.click(TOGGLE);
	await browser.wait(`document.querySelector(${q(DRAWER)})?.getBoundingClientRect().height === 0`);
	await browser.click(USAGE_BUTTON);
	await browser.wait(`document.querySelector(${q(PAUSED)})?.checkVisibility() === true`);
	await browser.settled(PAUSED);
	await assertButtonsReached(browser, PAUSED, [PAUSED_RESUME, PAUSED_CANCEL]);

	await browser.click(PAUSED_RESUME);
	await browser.wait(`document.querySelector(${q(PAUSED)}) === null`);
	await browser.wait(`document.querySelector(${q(USAGE_BUTTON)})?.ariaLabel?.includes("paused") !== true`);
	await browser.wait(`document.querySelector("main").textContent.includes("Continue where you left off.")`);
	if (await browser.evaluate<boolean>(`document.querySelector(${q(CARD)})?.checkVisibility() === true`))
		await browser.escape();
	await browser.wait(`document.querySelector(${q(SHELF)}) !== null && ${armed(false)}`);
	await has(PRIMARY, "Resume at reset");
	assert.deepEqual(browser.errors, []);
});

it("keeps a usage button in the title bar without gd-ui", { skip: BROWSER_SKIP }, async () => {
	answers = answerUsage();
	page = await openPage({ plugins: [PLUGIN, TEST_LOGINS], as: owner, viewport: DESKTOP }, context);
	await signIn(page.server, page.as, context);
	await page.open("/?app=pi.coding.app");
	const { browser } = page;
	await browser.wait(`document.querySelector("[data-provider-usage]")?.ariaLabel?.includes("Fable, 88% used")`);
	await browser.click("[data-provider-usage]");
	await browser.wait(`document.querySelector("[data-provider-usage-card]")?.checkVisibility() === true`);
	await rest();
	await browser.screenshot(join(SHOTS, "provider-usage-title-bar.png"));
	await browser.wait(onlyButtonIn("[data-title-bar]"));
	assert.deepEqual(browser.errors, []);
});

it("keeps Cancel visible when a newer reading clears the spent pool", { skip: BROWSER_SKIP }, async (test) => {
	const { browser, has } = await stopped(DESKTOP, `Go. ${scripted({ fail: "429 Too Many Requests" })}`);
	await browser.wait(armed(true));
	await has(PRIMARY, "Cancel");

	// A newer usage reading clears the exhausted pool before the scheduled reset: the shelf must stay so Cancel works.
	answers!.claude.session = 20;
	const { now } = Date;
	const later = test.mock.method(Date, "now", () => now() + 30_000);
	try {
		await browser.click(TOGGLE);
		await browser.wait(open);
		await has(QUOTA, "20%");
	} finally {
		later.mock.restore();
	}
	await browser.wait(armed(true));
	await has(PRIMARY, "Cancel");
	await browser.settled(SHELF);
	await browser.click(PRIMARY);
	await browser.wait(`document.querySelector(${q(SHELF)}) === null`);
	assert.deepEqual(browser.errors, []);
});
