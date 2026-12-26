// What the page keeps about commits: the session whose dialog is open, each session's review, and the run it watches.
import { idOf, PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import { plugin, useAction, useHeld, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { CommitsKind, DEFAULT_SETTINGS, type Draft, SessionCommits, type Split, type UpTo } from "./contract.ts";
import type { Commit } from "./plan.ts";

const page = plugin("gdezan.git");

export type Mode = "one" | "split";
export type Words = { readonly title: string; readonly body: string };
export type Review = {
	/** The draft belongs to these contents. Only the open dialog holds the current changes. */
	readonly snapshot: string;
	/** As the model wrote it; `undefined` until it has. */
	readonly draft: Draft | undefined;
	/** The commits to split into: none while nobody asked, or when one fits (`why`). */
	readonly division: Split | undefined;
	readonly mode: Mode;
	readonly split: readonly Commit[];
	/** The changes that stay uncommitted, whichever way the rest is committed. */
	readonly off: readonly string[];
	/** What the person wrote over the draft's words. */
	readonly one: Partial<Words>;
	readonly pull: Partial<Words>;
};

export const DialogOf = page.pageSlot<SessionId | "">("dialog", { initial: "" });
export const ReviewOf = page.pageSlot<Review | undefined>("review", { initial: undefined });
/** The run a person's page saw going, so its result shows once and not again at the next load. */
export const WatchedRun = page.pageSlot<string>("watched", { initial: "" });
/** Whether a header shows the commit button, and with it how far a run is. */
export const ButtonShown = page.pageSlot<boolean>("button", { initial: false });

export const REPOSITORY = ["repository", "run"] as const;
export const RUN = ["run"] as const;

export function useCommits<R extends typeof REPOSITORY | typeof RUN>(session: SessionId, read: R) {
	const hold = useHeld(SessionCommits, { session }, read);
	return hold.kind === "ready" ? hold.held : undefined;
}

const INFO = ["info"] as const;
const SETTINGS = ["settings"] as const;

/** How far the main button goes, and its setter for whoever may change the plugin's settings. */
export function useUpTo(): { readonly upTo: UpTo; readonly choose: ((upTo: UpTo) => void) | undefined } {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const at = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(PI_WORKSPACE, { kind: CommitsKind, from: "here" });
	const row = listed.kind === "ready" ? listed.rows[0] : undefined;
	const thing = at === undefined || row === undefined ? undefined : idOf(CommitsKind, row);
	const hold = useThing(CommitsKind, at ?? PI_WORKSPACE, thing, SETTINGS);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const edit = held?.can.edit;
	return {
		upTo: held?.data.settings.upTo ?? DEFAULT_SETTINGS.upTo,
		choose: edit === undefined ? undefined : (upTo) => void action.overlap((ctx) => edit.setFields({ upTo }, ctx)),
	};
}
