import { AddDialog } from "./add-dialog.tsx";
import { FoldersDialog } from "./folders-dialog.tsx";
import { adding, foldersOpen, foldersOpener } from "./open.ts";

/** Draws the dialog `open.ts` asked for, one for the page; a clone asked for from Folders is over it. */
export function FolderDialogs() {
	const add = adding.use();
	const place = foldersOpen.use();
	if (add !== undefined) return <AddDialog onClose={() => adding.set(undefined)} opener={add.opener} request={add} />;
	return place === undefined ? null : (
		<FoldersDialog key={place} onClose={() => foldersOpen.set(undefined)} opener={foldersOpener} place={place} />
	);
}
