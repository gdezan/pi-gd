import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { Browser } from "@earendil-works/pi-roam/v1/testing";

/** Count incoming WebSocket payload bytes on the next page without retaining the frames. */
export async function trackReceived(browser: Browser, ...markers: string[]) {
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `
   const markers = ${JSON.stringify(markers)};
   const encoder = new TextEncoder();
   const decoder = new TextDecoder();
   window.receivedMarkers = new Set();
   window.receivedBytes = 0;
   window.WebSocket = class extends WebSocket {
    constructor(...args) {
     super(...args);
     this.addEventListener("message", async ({data}) => {
      receivedBytes += typeof data === "string" ? encoder.encode(data).byteLength : data.size ?? data.byteLength;
      const words = typeof data === "string" ? data : data instanceof Blob ? await data.text() : decoder.decode(data);
      for (const marker of markers) if (words.includes(marker)) receivedMarkers.add(marker);
     });
    }
   };
  `,
	});
	return {
		markers: () => browser.evaluate("[...receivedMarkers]"),
		async checkBytes(t: TestContext) {
			const bytes = await browser.evaluate<number>("window.receivedBytes");
			t.diagnostic(`Received ${bytes} WebSocket payload bytes before opening tickets`);
			assert.ok(bytes > 0 && bytes < 256 * 1024, `Expected less than 256 KiB, received ${bytes} bytes`);
		},
	};
}
