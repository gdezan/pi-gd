import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { InboxDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { Now } from "./follow.ts";

const LOOK_MS = 1_000;

/** Waits until one of the subagents at work no longer is, `main` has a message to read, or `until` came. */
export async function untilNews(
	until: number,
	now: () => Promise<Now>,
	mail: () => { readonly open: OpenHarness; readonly main: ConversationId } | undefined,
	context: Context,
): Promise<void> {
	const working = atWork(await now());
	while (working.size > 0 && Date.now() < until) {
		const still = atWork(await now());
		if ([...working].some((each) => !still.has(each))) return;
		const box = mail();
		const inbox = await box?.open.durable.snapshot(InboxDoc, box.main, context);
		if (inbox?.items.some(({ mode }) => mode === "steer") === true) return;
		await pause(Math.min(LOOK_MS, Math.max(0, until - Date.now())), context);
	}
}

const atWork = ({ lines, starting }: Now) =>
	new Set([...starting, ...lines.filter(({ state }) => state === "working").map(({ conversation }) => conversation)]);

export function pause(ms: number, context: Context): Promise<void> {
	return new Promise((resolve, reject) => {
		const signal = context.abortSignal;
		const stop = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		if (signal?.aborted === true) stop();
		else signal?.addEventListener("abort", stop, { once: true });
	});
}
