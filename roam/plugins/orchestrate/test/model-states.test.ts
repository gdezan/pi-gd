import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BROWSER_SKIP, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { assertButtonsReached } from "../../../test/pointer.ts";
import { GAPS, openShop } from "../../../test/shop.ts";

const plugins = ["orchestrate", "gd-git", "text-generator", "web-search", "gd-ui"].map((name) =>
	join(import.meta.dirname, "../..", name),
);

// Change only the page's model request, keeping the frame length: unknown workspace or invalid agents.
for (const state of ["failed", "unavailable"] as const) {
	it(`shows ${state} models in the orchestration menu and model settings`, { skip: BROWSER_SKIP }, async (test) => {
		const shop = await openShop(plugins);
		test.after(shop.close);
		const { browser, open } = shop.page;
		if (state === "unavailable") await browser.colorScheme("light");
		await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `const send = WebSocket.prototype.send;
WebSocket.prototype.send = function (data) {
	const frame = Array.from(new Uint8Array(data.buffer ?? data, data.byteOffset, data.byteLength), (byte) => String.fromCharCode(byte)).join("");
	if (!/"agents":"(own|new)"/.test(frame)) return send.call(this, data);
	const changed = ${state === "failed" ? `frame.replace(/"agents":"(own|new)"/, '"agents":"bad"')` : `frame.replace(/("workspace":"[^"]*)([^"])"/, (_, id, last) => id + (last === "0" ? "1" : "0") + '"')`};
	send.call(this, Uint8Array.from(changed, (char) => char.charCodeAt(0)));
};`,
		});
		const check = async (area: string, name: string) => {
			const message = state === "failed" ? "[data-error-line]" : "[data-things-not-available]";
			await browser.wait(`document.querySelector('${area} ${message}') !== null`);
			await browser.settled(area);
			await browser.screenshot(join(SHOTS, `models-${name}-${state}.png`));
			assert.match(
				await browser.evaluate<string>(`document.querySelector('${area} ${message}').innerText`),
				state === "failed" ? /agents/ : /Not available/,
			);
			assert.ok(await browser.evaluate(`!document.querySelector('${area} [data-providers-model-trigger]')`));
		};
		for (const [name, path] of [
			["start", "/"],
			["session", `/w/${shop.pi}/${shop.shop}/${shop.sessions[GAPS]}`],
		] as const) {
			await open(`${path}?app=pi.coding.app`);
			await browser.click("[data-orchestrate]");
			await check("[data-orchestrate-panel]", name);
			await assertButtonsReached(browser, "[data-orchestrate-panel]", ['[data-orchestrate-mode="team"]']);
			assert.ok(
				await browser.evaluate(`document.querySelector('[data-orchestrate-preset="Tiered"]').disabled`),
				"a preset needs to know the models offered",
			);
		}
		await open(`/w/${shop.pi}/settings`);
		for (const [category, title] of [
			["sessions", "Orchestrate"],
			["sessions", "Text generator"],
			["tools", "Web search"],
		] as const) {
			const section = `[data-gd-settings-category="${category}"]`;
			await browser.wait(`document.querySelector('${section} > button') !== null`);
			if (await browser.evaluate(`document.querySelector('${section} > button').ariaExpanded === "false"`))
				await browser.click(`${section} > button`);
			const row = `[...document.querySelectorAll('${section} [data-gd-settings-item]')].find((item) => item.firstElementChild?.textContent === "${title}")`;
			await browser.wait(`${row} !== undefined`);
			const id = await browser.evaluate<string>(`${row}.dataset.gdSettingsItem`);
			await browser.click(`[data-gd-settings-item="${id}"]`);
			await check(`[data-gd-settings-entry="${id}"]`, title);
		}
		assert.deepEqual(browser.errors, []);
	});
}
