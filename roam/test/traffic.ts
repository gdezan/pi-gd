import type { Browser } from "@earendil-works/pi-roam/v1/testing";

/** Observe the next page's incoming data without keeping frames or changing their delivery. */
export async function trackReceived(browser: Browser, ...markers: string[]) {
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `
   const markers = ${JSON.stringify(markers)};
   window.receivedMarkers = new Set();
   window.WebSocket = class extends WebSocket {
    constructor(...args) {
     super(...args);
     this.addEventListener("message", ({data}) => {
      const words = typeof data === "string" ? data : new TextDecoder().decode(data);
      for (const marker of markers) if (words.includes(marker)) receivedMarkers.add(marker);
     });
    }
   };
  `,
	});
	return () => browser.evaluate("[...receivedMarkers]");
}
