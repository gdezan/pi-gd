// The views of a session on a phone: a button with how many are open, over a sheet that shows and closes them and opens
// others, as Pi Roam's own strip, its + and its ⋯ do.
import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	AddIcon,
	ChatBubbleIcon,
	ChoiceRow,
	CloseIcon,
	DescriptionIcon,
	ErrorLine,
	MoreHorizIcon,
	RowHeading,
	RowList,
	RowSheet,
	useKindIcon,
	useMessages,
	useRegistry,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { SessionTab, SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, useRef, useState } from "react";
import { ViewShortcuts } from "./contract.web.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import styles from "./views-sheet.module.css";

/** `line` is said under the sheet's title. */
export function ViewsButton({
	tabs,
	line,
	session,
	actions,
}: {
	readonly tabs: SessionTabs;
	readonly line: string;
	readonly session: SessionId;
	readonly actions: readonly { readonly part: string; readonly button: ReactNode }[];
}) {
	const { t } = useMessages(messages);
	const addView = useShows("addView");
	const [open, setOpen] = useState(false);
	const { views, things, make } = tabs;
	const shortcuts = useRegistry(ViewShortcuts) ?? [];
	const other = actions.filter(({ part }) => !shortcuts.some(({ button }) => button === part));
	const hints = new Map(
		shortcuts.map(({ part, hint: Hint }) => [
			`side:${part}`,
			<span className={styles.hint} key={part}>
				<Hint session={session} />
			</span>,
		]),
	);
	// Turning off Add does not remove a plugin's own header shortcuts.
	const entries = addView ? tabs.entries : tabs.entries.filter(({ part }) => hints.has(`side:${part}`));
	const unopened = addView && things.kind === "ready" && things.rows.length > 0;
	const news = unopened || views.some((view) => view.unseen);
	const adds = entries.length > 0 || unopened || (addView && (things.kind === "failed" || make !== undefined));
	const making = useRef(false);
	if (views.length < 2 && !adds && other.length === 0) return null;
	return (
		<>
			<IconButton
				aria-haspopup="dialog"
				aria-label={t(news ? "viewsNew" : "viewsOpen", views.length)}
				className={styles.button}
				data-gd-views={views.length}
				hierarchy="tertiary"
				onClick={() => setOpen(true)}
			>
				<MoreHorizIcon />
				{views.length > 1 ? (
					<span aria-hidden="true" className={styles.count}>
						{views.length}
					</span>
				) : null}
				{news ? <span aria-hidden="true" className={styles.dot} data-gd-views-new="" /> : null}
			</IconButton>
			{open ? (
				<RowSheet
					data={{ "data-gd-views-sheet": "" }}
					Icon={ViewAgendaIcon}
					line={line}
					onClose={() => {
						setOpen(false);
						// Making one opens a sheet of its own, which takes the history entry this one leaves.
						if (making.current) make?.();
						making.current = false;
					}}
					title={t("views")}
				>
					{({ close }) => (
						<div className={styles.sheet}>
							<div className={styles.actions} data-gd-view-actions="">
								{other.map(({ button }) => button)}
							</div>
							<Open close={close} hints={hints} tabs={tabs} />
							{adds ? (
								<Add
									addView={addView}
									close={close}
									entries={entries}
									hints={hints}
									make={() => {
										making.current = true;
										close();
									}}
									tabs={tabs}
								/>
							) : null}
						</div>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

type InSheet = {
	readonly tabs: SessionTabs;
	readonly close: () => void;
	readonly hints: ReadonlyMap<string, ReactNode>;
};

function Open({ tabs, close, hints }: InSheet) {
	const { t } = useMessages(messages);
	const closable = tabs.views.flatMap((view) => (view.closable ? [view.pane] : []));
	return (
		<RowList>
			{tabs.views.map((view) => (
				<View
					hint={hints.get(view.pane)}
					key={view.pane}
					onClose={() => {
						// Closing the view shown moves the page's address, which the open sheet holds.
						if (view.shown) close();
						tabs.close([view.pane]);
					}}
					onKeep={() => tabs.keep(view.pane)}
					onShow={() => {
						close();
						tabs.show(view.pane);
					}}
					view={view}
				/>
			))}
			{closable.length < 2 ? null : (
				<ActionRow
					data={{ "data-gd-views-close-all": "" }}
					Icon={CloseIcon}
					label={t("closeAll")}
					onChoose={() => {
						close();
						tabs.close(closable);
					}}
					plain
				/>
			)}
		</RowList>
	);
}

function View({
	hint,
	view,
	onShow,
	onClose,
	onKeep,
}: {
	readonly hint: ReactNode;
	readonly view: SessionTab;
	readonly onShow: () => void;
	readonly onClose: () => void;
	readonly onKeep: () => void;
}) {
	const { t } = useMessages(messages);
	const Icon = view.icon ?? (view.kind === "transcript" ? ChatBubbleIcon : DescriptionIcon);
	return (
		<li className={styles.view} data-current={view.shown ? "" : undefined}>
			<button
				aria-current={view.shown ? "true" : undefined}
				className={styles.show}
				data-gd-view={view.pane}
				onClick={onShow}
				type="button"
			>
				<Icon />
				<span className={styles.title} data-pending={view.pending ? "" : undefined}>
					{view.title}
				</span>
				{hint}
				{view.unseen ? <span className={styles.fresh}>{t("newView")}</span> : null}
			</button>
			{view.pending ? (
				<button
					aria-label={t("keepView", view.title)}
					className={styles.keep}
					data-gd-view-keep={view.pane}
					onClick={onKeep}
					type="button"
				>
					{t("keep")}
				</button>
			) : null}
			{view.closable ? (
				<IconButton
					aria-label={t("close", view.title)}
					className={styles.close}
					data-gd-view-close={view.pane}
					hierarchy="tertiary"
					onClick={onClose}
				>
					<CloseIcon />
				</IconButton>
			) : null}
		</li>
	);
}

function Add({
	entries,
	addView,
	hints,
	make,
	close,
	tabs,
}: InSheet & {
	readonly entries: SessionTabs["entries"];
	readonly addView: boolean;
	readonly make: () => void;
}) {
	const { t } = useMessages(messages);
	const iconOf = useKindIcon();
	const { things, open } = tabs;
	return (
		<div data-coding-add-menu="">
			{addView ? <RowHeading>{t("add")}</RowHeading> : null}
			<RowList>
				{entries.map(({ part, title, icon }) => (
					<ChoiceRow
						data={{ "data-coding-add-item": part }}
						end={hints.get(`side:${part}`)}
						Icon={icon}
						key={part}
						name={title}
						onChoose={() => {
							close();
							open({ kind: "part", part });
						}}
					/>
				))}
				{!addView || things.kind !== "ready"
					? null
					: things.rows.map(({ thing, name, kind }) => (
							<ChoiceRow
								data={{ "data-coding-add-thing": thing }}
								end={<span aria-hidden="true" className={styles.unopened} />}
								Icon={iconOf(kind)}
								key={thing}
								name={name}
								onChoose={() => {
									close();
									open({ kind: "thing", thing });
								}}
							/>
						))}
				{!addView || tabs.make === undefined ? null : (
					<ChoiceRow data={{ "data-coding-add-new": "" }} Icon={AddIcon} name={t("addNew")} onChoose={make} />
				)}
			</RowList>
			{addView && things.kind === "failed" ? <ErrorLine text={things.error} /> : null}
		</div>
	);
}
