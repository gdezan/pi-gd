// The command menu's page that asks for a folder on one machine. Pi Roam's own page can't be opened on a machine that a
// session doesn't work on yet.
import {
	appendedPath,
	type Context,
	type FolderPath,
	fromHome,
	isFullPath,
	lastName,
	parentPath,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	AddIcon,
	type CommandResult,
	ErrorLine,
	FolderIcon,
	type PlainAccess,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	CommandGroup,
	CommandItem,
	useCommandMenuInput,
	useCommandMenuQuery,
} from "@earendil-works/pi-roam/v1/web/commands";
import { useEffect, useState } from "react";
import { pending, useFolders, useFound } from "./folders/use-folders.tsx";
import { messages } from "./messages.ts";
import styles from "./run-on.module.css";
import type { MachineSeen } from "./session-feeds.tsx";

type Calls = Pick<PlainAccess<typeof Files>, "search" | "complete" | "folder" | "makeFolder" | "nearestFolder">;

/** What a query names: the folders to choose from, and for a typed path the path and whether it is there. */
type Found = {
	readonly folders: readonly string[];
	readonly path?: { readonly full: string; readonly there: boolean };
};

const HOME = ["home"] as const;
const PAUSE_MS = 80;
const SHOWN = 12;
/** A clone's folder while it is under way: half a clone is no folder to work in. */
const HALF = /^\..+\.pi-/;

/** A path as compared: without a trailing separator, and in any case where the machine reads it so. */
function plain(path: string): string {
	const slashed = path.replaceAll("\\", "/").replace(/(?<=[^:/])\/+$/, "");
	return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed;
}

/** With nothing typed, the folders called `name`, or the home's when there is none. */
async function find(files: Calls, home: string, typed: string, name: string, ctx: Context): Promise<Found> {
	const full = typed.startsWith("~") ? appendedPath(home, typed.slice(2)) : isFullPath(typed) ? typed : undefined;
	const words = typed === "" ? name : typed;
	if (words !== "" && full === undefined) {
		const { files: found } = await files.search({ folder: home, query: words, only: "folders" }, ctx);
		const folders = found.flatMap(({ path }) => appendedPath(home, path) ?? []);
		if (typed !== "") return { folders };
		const called = folders.filter((folder) => lastName(folder).toLowerCase() === name.toLowerCase());
		if (called.length > 0) return { folders: called };
	}
	const path = full ?? home;
	const inside = typed === "" || typed === "~" || /[\\/]$/.test(typed);
	const listed = { folder: inside ? path : (parentPath(path) ?? path), prefix: inside ? "" : lastName(path) };
	const [{ missing }, folders] = await Promise.all([
		files.nearestFolder({ path }, ctx),
		// A folder that isn't there has none inside; the row that creates it says so.
		files
			.complete(listed, ctx)
			.then(
				({ folder, entries }) =>
					entries.flatMap(({ kind, name }) => (kind === "directory" ? (appendedPath(folder, name) ?? []) : [])),
				() => [],
			),
	]);
	if (typed === "") return { folders };
	return { folders: folders.filter((each) => each !== path), path: { full: path, there: missing.length === 0 } };
}

export function FolderPage({
	workspace,
	machine,
	name,
	onPick,
}: {
	readonly workspace: WorkspaceId;
	readonly machine: MachineSeen;
	/** What the folder is likely called: the page opens on those. */
	readonly name: string;
	readonly onPick: (at: Location) => CommandResult;
}) {
	const { t } = useMessages(messages);
	const query = useCommandMenuQuery().trim();
	const { setQuery } = useCommandMenuInput();
	const hold = useHeld(Files, { workspace, machine: machine.id }, HOME);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const files = held?.plain;
	const read = held?.data.home;
	const home = read?.kind === "found" ? read.home : undefined;
	const refused =
		hold.kind === "failed"
			? hold.error
			: hold.kind === "unavailable"
				? hold.why
				: read?.kind === "failed"
					? read.details
					: undefined;
	const action = useAction(held);
	const { overlap } = action;
	const [answer, setAnswer] = useState<{ readonly query: string; readonly found: Found }>();
	useEffect(() => {
		if (files === undefined || home === undefined) return;
		const aborted = new AbortController();
		const timer = setTimeout(async () => {
			const result = await overlap((ctx) => find(files, home, query, name, withAbortSignal(aborted.signal, ctx)));
			if (!aborted.signal.aborted)
				setAnswer({ query, found: result.kind === "done" ? result.value : { folders: [] } });
		}, PAUSE_MS);
		return () => {
			clearTimeout(timer);
			aborted.abort();
		};
	}, [files, home, query, name, overlap]);
	const project = useFolders(workspace);
	const { found: copies, remote } = useFound(project);
	const here = (at: Location) => at.machine === machine.id;
	// The repository's folders first, and the folders a clone is still writing last.
	const cloning: readonly string[] =
		project?.clones.filter((clone) => here(clone) && pending(clone)).map((clone) => clone.folder) ?? [];
	const listed = project?.all.filter((each) => each.repository !== "" || (remote === true && each.isDefault)) ?? [];
	const reserved = cloning.map(plain);
	/** In a clone's destination or in the temporary folder beside it. */
	const half = (folder: string) =>
		plain(folder)
			.split("/")
			.some((part) => HALF.test(part)) ||
		reserved.some((each) => plain(folder) === each || plain(folder).startsWith(`${each}/`));
	const same = new Set<string>(
		[...listed, ...copies]
			.filter(here)
			.map((each) => each.folder)
			.filter((folder) => !half(folder)),
	);
	const stale = answer?.query !== query;
	const said = (folder: string) => (home === undefined ? undefined : fromHome(folder, home)) ?? folder;
	// The machine spells the folder, so that two sessions in one folder are seen to share it.
	const take = (place: (calls: Calls, ctx: Context) => Promise<FolderPath>) => async () => {
		if (files === undefined) return;
		const placed = await overlap(async (ctx) => {
			const folder = await place(files, ctx);
			await project?.calls?.add({ machine: machine.id, folder, ifSame: true }, ctx);
			return folder;
		});
		return placed.kind === "done" ? onPick({ machine: machine.id, folder: placed.value }) : placed;
	};
	const into = (folder: string) => () => setQuery(`${said(folder)}${folder.includes("\\") ? "\\" : "/"}`);
	const { folders = [], path } = answer?.found ?? {};
	const named = (folder: string) =>
		[said(folder), folder].some((name) => plain(name).toLowerCase().includes(plain(query).toLowerCase()));
	const repositories = [...same].filter(named);
	const others = folders.filter((folder) => !same.has(folder) && !half(folder)).slice(0, SHOWN);
	// A typed path into a clone shows as the clone's folder does, whatever way it was written.
	const barred = path !== undefined && half(path.full) ? path.full : undefined;
	const beingCloned = cloning.filter((folder) => named(folder) || (barred && plain(folder) === plain(barred)));
	if (barred !== undefined && !beingCloned.some((folder) => plain(folder) === plain(barred))) beingCloned.push(barred);
	const row = (folder: string, hint?: string) => (
		<CommandItem
			disabled={stale && hint === undefined}
			hint={hint}
			icon={FolderIcon}
			key={folder}
			onContinue={into(folder)}
			onPick={take((calls, ctx) => calls.folder({ path: folder }, ctx))}
			title={said(folder)}
		/>
	);
	const typed = barred === undefined ? path : undefined;
	return (
		<CommandGroup title={messages.message("folderOn", machine.name)}>
			{typed?.there === true && !same.has(typed.full) ? (
				<CommandItem
					disabled={stale}
					icon={FolderIcon}
					key={typed.full}
					onContinue={into(typed.full)}
					onPick={take((calls, ctx) => calls.folder({ path: typed.full }, ctx))}
					title={t("useFolder", said(typed.full))}
				/>
			) : null}
			{repositories.map((folder) => row(folder, t("sameRepo")))}
			{others.map((folder) => row(folder))}
			{typed?.there === false ? (
				<CommandItem
					disabled={stale}
					icon={AddIcon}
					key={typed.full}
					onPick={take((calls, ctx) => calls.makeFolder({ path: typed.full }, ctx))}
					title={t("createFolder", said(typed.full))}
				/>
			) : null}
			{beingCloned.map((folder) => (
				<CommandItem
					disabled
					hint={t("beingCloned")}
					icon={FolderIcon}
					key={folder}
					onContinue={into(folder)}
					title={said(folder)}
				/>
			))}
			{answer !== undefined &&
			!stale &&
			path === undefined &&
			others.length + repositories.length + beingCloned.length === 0 &&
			action.error === undefined ? (
				<p className={styles.nothing}>{t("noFolder")}</p>
			) : null}
			<ErrorLine text={refused ?? action.error} />
		</CommandGroup>
	);
}
