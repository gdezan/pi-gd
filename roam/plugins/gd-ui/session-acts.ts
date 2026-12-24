// What the sidebar's buttons do to a session, on the page at once and on the server after: archive, snooze, wake, and
// the way back from each.
import type { Context, EpochMs, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { homePath, useAction, useLinkHref, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type RefObject, useMemo, useRef } from "react";
import { cell } from "./cell.ts";
import { drawer } from "./drawer.ts";
import { snoozing } from "./look.tsx";
import { messages } from "./messages.ts";
import { whenOf } from "./standing.ts";

/** What moved a row. Nothing moves for a key: it is pressed too often. */
export type How = "pointer" | "key";
export const howOf = (event: { readonly detail: number }): How => (event.detail === 0 ? "key" : "pointer");

/** Sessions on their way out of the list: hidden before the server's answer takes them out. */
export const leaving = cell<ReadonlySet<string>>(new Set());

/** The part of the list each of them left. */
export const leftFrom = new Map<string, string>();

export function settle(ids: readonly string[]): void {
	if (!ids.some((id) => leaving.now().has(id))) return;
	leaving.set(new Set([...leaving.now()].filter((id) => !ids.includes(id))));
}

export type Notice = {
	readonly key: number;
	readonly text: string;
	readonly how: How;
	readonly undo: () => void;
};
export const notice = cell<Notice | undefined>(undefined);

/** Moves a session's place can make: with it, sessions there can be archived. */
export type Move = {
	readonly archiveWorkspace: (
		args: { readonly workspace: WorkspaceId; readonly archived: boolean },
		ctx: Context,
	) => Promise<unknown>;
};
export type Listed = {
	readonly id: WorkspaceId;
	readonly name: string;
	readonly place: WorkspaceId;
	/** The part of the list it is in: its place, or the pinned ones. */
	readonly from: string;
};
export type SessionActs = ReturnType<typeof useSessionActs>;

/** The coding app's own address of its start screen, before the place a new session starts at. */
export const START = "~new";

export function useShown(): WorkspaceId | undefined {
	const route = useRoute();
	return route.kind === "target" ? route.target.workspace : undefined;
}

export function useSessionActs(list: RefObject<HTMLElement | null>) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const href = useLinkHref();
	const action = useAction();
	const shown = useShown();
	const latest = useRef({ shown, links, href, t, locale });
	latest.current = { shown, links, href, t, locale };
	const { overlap } = action;
	const acts = useMemo(() => {
		const open = (workspace: WorkspaceId) => latest.current.links.replace({ kind: "workspace", workspace });

		/** Takes `gone` out of the list; the session after them opens where the one shown was among them. */
		const leave = (gone: readonly Listed[]) => {
			const ids = gone.map(({ id }) => id as string);
			const was = gone.find(({ id }) => id === latest.current.shown);
			let next: string | undefined;
			if (was !== undefined) {
				const rows = [
					...(list.current?.querySelectorAll<HTMLElement>("[data-gd-session]:not([data-gd-shelved])") ?? []),
				].map((row) => row.dataset.gdSession!);
				const at = rows.indexOf(was.id);
				next = [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0)).reverse()].find((id) => !ids.includes(id));
			}
			for (const { id, from } of gone) leftFrom.set(id, from);
			leaving.set(new Set([...leaving.now(), ...ids]));
			if (was === undefined) return undefined;
			// The drawer's history entry goes first, so that what opens takes the place of the session that left.
			drawer.now()?.();
			if (next !== undefined) open(next as WorkspaceId);
			else {
				const { links: now } = latest.current;
				now.replace({ kind: "workspace", workspace: was.place }, { kind: "app", app: CodingApp, piece: [START] });
			}
			return was.id;
		};

		const say = (text: string, how: How, undo: () => void) =>
			notice.set({ key: (notice.now()?.key ?? 0) + 1, text, how, undo });

		/** Runs `change`, then nothing or its undoing; a refusal puts the rows back and shows its words. */
		const run = (ids: readonly string[], change: (ctx: Context) => Promise<unknown>) => {
			const done = overlap(async (ctx) => {
				try {
					await change(ctx);
				} catch (error) {
					settle(ids);
					notice.set(undefined);
					throw error;
				}
			});
			return (back: (ctx: Context) => Promise<unknown>, was: WorkspaceId | undefined) => () => {
				void overlap(async (ctx) => {
					await done;
					await back(ctx);
					settle(ids);
					if (was !== undefined) open(was);
				});
			};
		};

		return {
			archive: (gone: readonly Listed[], move: Move, working: boolean, how: How) => {
				if (gone.length === 0) return;
				const was = leave(gone);
				const all = (archived: boolean) => (ctx: Context) =>
					Promise.all(gone.map(({ id }) => move.archiveWorkspace({ workspace: id, archived }, ctx)));
				const undone = run(
					gone.map(({ id }) => id),
					all(true),
				);
				const { t: say_ } = latest.current;
				const text = gone.length === 1 ? say_("archivedOne", gone[0]!.name) : say_("archivedMany", gone.length);
				say(working ? `${text}. ${say_("archivedWorking")}` : text, how, undone(all(false), was));
			},
			snooze: (session: Listed, until: EpochMs, how: How) => {
				const { edit, snoozes } = snoozing.now();
				if (edit === undefined) return;
				const before = snoozes[session.id];
				const was = leave([session]);
				const undone = run([session.id], (ctx) => edit.snooze({ session: session.id as SessionId, until }, ctx));
				const back = (ctx: Context) =>
					before !== undefined && before.until > Date.now()
						? edit.snooze({ session: session.id as SessionId, until: before.until }, ctx)
						: edit.wake({ session: session.id as SessionId }, ctx);
				say(
					latest.current.t("snoozedUntil", whenOf(until, Date.now(), latest.current.locale)),
					how,
					undone(back, was),
				);
			},
			wake: (session: WorkspaceId) => {
				const { edit } = snoozing.now();
				if (edit !== undefined) void overlap((ctx) => edit.wake({ session: session as SessionId }, ctx));
			},
			startAt: (place: WorkspaceId) => latest.current.href(homePath([START, place], CodingApp)),
			overlap,
			show: (workspace: WorkspaceId) => latest.current.links.open({ kind: "workspace", workspace }),
		};
	}, [list, overlap]);
	return useMemo(() => ({ ...acts, error: action.error }), [acts, action.error]);
}
