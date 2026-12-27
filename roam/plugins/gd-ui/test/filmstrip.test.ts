import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { BROWSER_SKIP, callAnswer, DESKTOP, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached, tap } from "../../../test/pointer.ts";
import { openShop, type Shop } from "../../../test/shop.ts";

let opens: Shop;
let fixture: string;
afterEach(async () => {
	await opens?.close();
	if (fixture) await rm(fixture, { recursive: true, force: true });
});

const labels = [
	{ caption: "Overview", filename: "first.png" },
	{ filename: "readings.png" },
	{ caption: "Upload", error: "Station offline" },
	null,
	{ caption: "Connection errors" },
	{ filename: "outages.png" },
	{ caption: "Last reading from the weather station on the west pier" },
];

// A direct tool with image metadata in its result. Pi only permits a test plugin outside the plugin under test.
async function screenshots() {
	fixture = await mkdtemp(join(tmpdir(), "station-"));
	const plugin = join(fixture, "plugin");
	await mkdir(plugin);
	await writeFile(
		join(plugin, "plugin.json"),
		JSON.stringify({ name: "gdezan.station", version: "0.1.0", title: "Stations", description: "Test images." }),
	);
	await writeFile(
		join(plugin, "worker.ts"),
		`
import { readFile } from "node:fs/promises";
import { contribute, defineFacet, obj, plugin } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
const name = plugin("gdezan.station").id("tools");
const tool = defineTool({
	name: "station_images", direct: true, description: "Show readings.", parameters: obj({}),
	execute: async () => ({
		output: JSON.parse(await readFile(${JSON.stringify(join(fixture, "shots.json"))}, "utf8")),
		details: { images: ${JSON.stringify(labels)} },
	}),
});
export default defineFacet((host) => {
	contribute(host, name, (self) => self.contribute(HarnessPlugins, [defineExtension({ name, tools: [tool] })]));
});`,
	);
	return plugin;
}

for (const viewport of [DESKTOP, PHONE]) {
	const phone = viewport.phone;
	const device = phone ? "phone" : "desktop";
	it(`inspects one result in source order on ${device}`, { skip: BROWSER_SKIP }, async () => {
		opens = await openShop([join(import.meta.dirname, ".."), await screenshots()], viewport);
		const { pi, shop, page, start, folder } = opens;
		const { browser } = page;
		const shot = (step: string) => browser.screenshot(join(SHOTS, `gd-ui-filmstrip-${device}-${step}.png`));
		const press = (selector: string) => (phone ? tap(browser, selector) : browser.click(selector));
		await page.open("/?app=pi.coding.app");
		const images = await browser.evaluate<{ data: string }[]>(`Array.from({length:7}, (_, i) => {
			const canvas = document.createElement('canvas');
			canvas.width = 480 + i; canvas.height = 300;
			const ctx = canvas.getContext('2d');
			ctx.fillStyle = '#19232d'; ctx.fillRect(0,0,500,300);
			ctx.fillStyle = '#eef4fa'; ctx.font = '24px sans-serif'; ctx.fillText('Station 0' + (i + 1), 20, 44);
			ctx.font = 'bold 46px sans-serif'; ctx.fillText((31 + i * 4) + ' mm', 20, 111);
			ctx.fillStyle = 'hsl(' + (170 + i * 11) + ' 60% 68%)';
			for(let j = 0; j < 55; j++) ctx.fillRect(21 + j*8, 274, 5, -75 - 49*Math.sin(j*0.33 + i) - j/2);
			return {type:'image', mimeType:'image/png', data:canvas.toDataURL().split(',')[1]};
		})`);
		await writeFile(join(fixture, "shots.json"), JSON.stringify(images));
		await writeFile(join(folder, "pier.png"), Buffer.from(images[0]!.data, "base64"));
		const session = await start(shop, "Compare tide station readings", "here", [
			callAnswer("station_images", {}),
			callAnswer("read", { path: "pier.png" }),
			callAnswer("codemode", {
				code: 'const picture = await tools.read({path:"pier.png"}); image(picture); image(picture)',
			}),
			"Station 7 has the highest reading.",
		]);
		await page.open(`/w/${pi}/${shop}/${session}?app=pi.coding.app`);
		await browser.wait(`document.querySelector('[data-transcript-answer]')?.textContent.includes('highest')`);
		await press("[data-transcript-activity]");
		const open = async (name: string) => {
			const step = `[data-transcript-step=${name}]`;
			await browser.wait(`document.querySelector('${step}') !== null`);
			await browser.evaluate(`document.querySelector('${step}').scrollIntoView({block:'nearest'})`);
			await browser.settled(step);
			await press(`${step} > :first-child button`);
			await browser.wait(`document.querySelector('${step} button [data-transcript-image=loaded]') !== null`);
		};
		await open("station_images");
		const strip = "[data-transcript-step=station_images] [data-gd-filmstrip]";
		const viewer = "[data-gd-picture]";
		const current = `${viewer} [data-current] [data-image-viewer-picture]`;
		const stripInPage = `document.querySelector('${strip}')`;
		await browser.wait(`[...document.querySelectorAll('${strip} img')].filter(i=>i.naturalWidth).length===7`);
		await browser.settled("[data-transcript-step=station_images]");
		await browser.evaluate(`${stripInPage}.scrollIntoView({block:'center'})`);
		await shot("after");
		assert.deepEqual(
			await browser.evaluate(
				`[...${stripInPage}.querySelectorAll('button')].map(b=>[b.querySelector('img').naturalWidth,b.innerText,b.hasAttribute('data-gd-image-error')])`,
			),
			[
				[480, "Overview", false],
				[481, "readings.png", false],
				[482, "Error · Upload", true],
				[483, "", false],
				[484, "Connection errors", false],
				[485, "outages.png", false],
				[486, labels[6]!.caption, false],
			],
		);
		await assertButtonsReached(browser, strip, ["button:first-child", "button:nth-child(2)"]);
		const { x, y, width } = await browser.box(strip);
		await browser.evaluate(
			`${stripInPage}.addEventListener('scrollend', event=> event.target.dataset.scrolled='yes', {once:true})`,
		);
		if (phone) {
			for (let step = 0; step <= 10; step++)
				await browser.call("Input.dispatchTouchEvent", {
					type: step ? "touchMove" : "touchStart",
					touchPoints: [{ x: x + width * (0.9 - step * 0.08), y: y + 45 }],
				});
			await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		} else
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseWheel",
				x: x + 50,
				y: y + 45,
				deltaX: 800,
				deltaY: 0,
			});
		await browser.wait(`${stripInPage}.dataset.scrolled==='yes' && ${stripInPage}.scrollLeft>100`);
		if (phone) {
			await browser.evaluate(`${stripInPage}.children[2].scrollIntoView({block:'nearest', inline:'start'})`);
			await shot("error");
		}
		await browser.evaluate(`${stripInPage}.scrollLeft=${stripInPage}.scrollWidth`);
		const last = `${strip} button:last-child`;
		await browser.settled(last);
		await shot("end");
		await press(last);
		await browser.wait(`document.querySelector('${current}')?.naturalWidth===486`);
		await browser.settled(viewer);
		await assertButtonsReached(browser, viewer, ['[aria-label="Close"]', '[aria-label="Download"]']);
		await shot("viewer");
		if (!phone) {
			await press(`${viewer} [aria-label="Previous image"]`);
			await browser.wait(`document.querySelector('${current}')?.naturalWidth===485`);
			assert.equal(await browser.evaluate(`document.querySelector('${viewer} a').download`), "outages.png");
			await press(`${viewer} [aria-label="Next image"]`);
			await browser.wait(`document.querySelector('${current}')?.naturalWidth===486`);
		}
		if (phone) await browser.back();
		else await browser.escape();
		await browser.wait(`!document.querySelector('${viewer}')`);
		await browser.settled(last);
		assert.ok(
			await browser.evaluate(
				`${stripInPage}.scrollLeft>100 && ${stripInPage}.lastElementChild.getBoundingClientRect().right <= ${stripInPage}.getBoundingClientRect().right + 1`,
			),
		);
		await shot("returned");
		await open("read");
		const read = "[data-transcript-step=read] [data-transcript-images]";
		await browser.settled("[data-transcript-step=read]");
		await browser.settled(read);
		await assertButtonsReached(browser, read, ["button"]);
		await press(`${read} button`);
		await browser.wait(`document.querySelector('[data-transcript-viewer] [data-current] img')?.naturalWidth===480`);
		await browser.escape();
		await browser.wait(`!document.querySelector('[data-transcript-viewer]')`);
		await open("codemode");
		const code = "[data-transcript-step=codemode] [data-gd-filmstrip]";
		await browser.wait(`document.querySelector('${code}') !== null`);
		assert.deepEqual(
			await browser.evaluate(`[...document.querySelectorAll('${code} button')].map(b=>b.textContent)`),
			["image-1.png", "image-1.png"],
		);
		await browser.wait(
			`document.querySelector('[data-transcript-step=codemode]').getAnimations({subtree:true}).length===0`,
		);
		await browser.evaluate(`document.querySelector('${code}').scrollIntoView({block:'center'})`);
		await browser.settled(code);
		await shot("code");
		await assertButtonsReached(browser, code, ["button:first-child", "button:last-child"]);
		await browser.colorScheme("light");
		await browser.evaluate(`${stripInPage}.children[1].scrollIntoView({block:'center', inline:'start'})`);
		await browser.settled(strip);
		await shot("light");
		assert.deepEqual(browser.errors, []);
	});
}
