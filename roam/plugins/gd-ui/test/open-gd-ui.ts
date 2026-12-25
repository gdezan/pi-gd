// The way to gd-ui's own page in Settings, as a person takes it.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { OpenedPage } from "@earendil-works/pi-roam/v1/testing";
import { GROUPS } from "../pieces.ts";

const APPEARANCE = '[data-gd-settings-category="appearance"]';

/** Opens it at Global `pi`, pressing with `press`: a click, or a finger on a phone. */
export async function openGdUi(
	page: OpenedPage,
	pi: WorkspaceId,
	press = (selector: string) => page.browser.click(selector),
) {
	const { browser } = page;
	await page.open(`/w/${pi}/settings`);
	const head = `${APPEARANCE} > button`;
	await browser.wait(`document.querySelector('${head}') !== null`);
	if (await browser.evaluate<boolean>(`document.querySelector('${head}').getAttribute("aria-expanded") === "false"`))
		await press(head);
	await press(`${APPEARANCE} [data-gd-settings-item]`);
	await browser.wait(`document.querySelectorAll("[data-gd-group]").length === ${GROUPS.length}`);
}
