import type { Context } from "@earendil-works/pi-roam/v1";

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
