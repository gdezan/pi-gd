// In the sidebar, under a project's name, for as long as a clone runs or needs an answer.
import { Popover, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";
import { messages } from "../messages.ts";
import { keyOf, type MachineSeen, useMachineList } from "../session-feeds.tsx";
import { ClonePopup, CloneSign, needsSight, phaseOf, useProgress } from "./clone-body.tsx";
import type { Clone } from "./contract.ts";
import styles from "./folders.module.css";
import type { ProjectFolders } from "./use-folders.tsx";

export function CloneRows({ folders }: { readonly folders: ProjectFolders }) {
	const machines = useMachineList(folders.place);
	const clones = folders.clones.filter(needsSight);
	return clones.length === 0 ? null : (
		<ul>
			{clones.map((clone) => (
				<li data-gd-slides={`clone ${folders.place} ${keyOf(clone)}`} key={keyOf(clone)}>
					<CloneRow
						clone={clone}
						folders={folders}
						machine={machines?.find((each) => each.id === clone.machine)}
					/>
				</li>
			))}
		</ul>
	);
}

function CloneRow({
	clone,
	folders,
	machine,
}: {
	readonly clone: Clone;
	readonly folders: ProjectFolders;
	readonly machine: MachineSeen | undefined;
}) {
	const { t } = useMessages(messages);
	const progress = useProgress(clone);
	const popup = usePopup();
	const name = machine?.name ?? "";
	const phase = phaseOf(clone);
	const words =
		phase === "failed"
			? t("rowFailed", name)
			: phase === "cancelled"
				? t("rowCancelled", name)
				: phase === "files"
					? t("rowCopyFailed", name)
					: clone.saved !== null
						? t("copyingTo", name)
						: t("rowCloning", name);
	const row = useRef<HTMLButtonElement>(null);
	const opened = useRef(false);
	opened.current = popup.open;
	// The row left with its popover open: the clone is done. The focus goes to the project's line.
	useLayoutEffect(() => {
		const project = row.current?.closest("[data-gd-project]");
		return () => {
			if (opened.current) project?.querySelector<HTMLElement>("a[data-coding-row]")?.focus();
		};
	}, []);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={<button className={styles.cloneRow} data-gd-clone-row={clone.machine} ref={row} type="button" />}
			>
				<CloneSign clone={clone} />
				<span>{words}</span>
				{progress.stalled === undefined ? null : <span className={styles.warm}>{t("isStalled")}</span>}
			</Popover.Trigger>
			<ClonePopup calls={folders.calls} clone={clone} label={words} machine={machine} project={folders.name} />
		</Popover.Root>
	);
}
