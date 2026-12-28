// The ⋯ at the end of a session's bar on a phone, over one sheet with all that is behind it: the open views, what can be
// opened beside them, as Pi Roam's own strip, its + and its ⋯ do, and what else there is to do with the session.
import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChatBubbleIcon,
	CheckIcon,
	ChevronRightIcon,
	CloseIcon,
	DescriptionIcon,
	ErrorLine,
	MoreHorizIcon,
	RowSheet,
	useKindIcon,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import type { SessionTab, SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, type RefObject, useState } from "react";
import { flushSync } from "react-dom";
import type { Work } from "./card.tsx";
import { type ProjectLead, ViewShortcuts } from "./contract.web.ts";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import { LeadIcon } from "./project-lead.tsx";
import styles from "./views-sheet.module.css";

type Things = Extract<SessionTabs["things"], { readonly kind: "ready" }>["rows"];
const NONE: Things = [];

/** `line` is said beside the sheet's title. */
export function ViewsButton({
	tabs,
	line,
	session,
	actions,
	lead,
	work,
	button,
}: {
	readonly tabs: SessionTabs;
	readonly line: string;
	readonly session: SessionId;
	readonly actions: readonly { readonly part: string; readonly button: ReactNode }[];
	readonly lead: ProjectLead | null | undefined;
	readonly work: Work | undefined;
	readonly button: RefObject<HTMLButtonElement | null>;
}) {
	const { t } = useMessages(messages);
	const addView = useShows("addView");
	const iconOf = useKindIcon();
	const [open, setOpen] = useState(false);
	const { views, things, make } = tabs;
	const shortcuts = useRegistry(ViewShortcuts) ?? [];
	const other = actions.filter(({ part }) => !shortcuts.some((shortcut) => shortcut.button === part));
	const hints = new Map(
		shortcuts.map(({ part, hint: Hint }) => [
			`side:${part}`,
			<span className={styles.fact} key={part}>
				<Hint session={session} />
			</span>,
		]),
	);
	// Turning off Add does not remove a plugin's own header shortcuts.
	const entries = addView ? tabs.entries : tabs.entries.filter(({ part }) => hints.has(`side:${part}`));
	const unopened = addView && things.kind === "ready" ? things.rows : NONE;
	const failed = addView && things.kind === "failed" ? things.error : undefined;
	const news = unopened.length + views.filter((view) => view.unseen).length;
	const closable = views.flatMap((view) => (view.closable ? [view.pane] : []));
	const making = addView ? make : undefined;
	const adds = entries.length > 0 || failed !== undefined || making !== undefined;
	const acts = lead || work !== undefined || other.length > 0;
	if (views.length < 2 && news === 0 && !adds && !acts) return null;
	const viewRow = (view: SessionTab, close: () => void) => (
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
	);
	return (
		<>
			<IconButton
				aria-description={t("moreHas", views.length, news)}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-label={t("more")}
				className={styles.button}
				data-gd-views={views.length}
				hierarchy="tertiary"
				onClick={() => {
					// iOS gives a pressed button no focus, and the sheet returns it to what had it.
					button.current?.focus({ preventScroll: true });
					setOpen(true);
				}}
				ref={button}
			>
				<MoreHorizIcon />
				{news === 0 ? null : <span aria-hidden="true" className={styles.dot} data-gd-views-new="" />}
			</IconButton>
			{open ? (
				<RowSheet
					data={{ "data-gd-views-sheet": "" }}
					Icon={MoreHorizIcon}
					line=""
					onClose={() => setOpen(false)}
					title={t("more")}
				>
					{({ close }) => (
						<>
							<div className={styles.head}>
								<span aria-hidden="true" className={styles.heading}>
									{t("more")}
								</span>
								<span className={styles.line}>{line}</span>
								<IconButton
									aria-label={t("closeTab")}
									className={styles.dismiss}
									data-gd-views-dismiss=""
									hierarchy="tertiary"
									onClick={close}
								>
									<CloseIcon />
								</IconButton>
							</div>
							<div className={styles.groups}>
								<Group title={t("views")}>
									{views.filter((view) => !view.unseen).map((view) => viewRow(view, close))}
									{views.filter((view) => view.unseen).map((view) => viewRow(view, close))}
									{unopened.map(({ thing, name, kind }) => {
										const Icon = iconOf(kind);
										return (
											<Row
												data={{ "data-coding-add-thing": thing }}
												end={<Fresh />}
												fresh
												icon={<Icon />}
												key={thing}
												name={name}
												onChoose={() => {
													close();
													tabs.open({ kind: "thing", thing });
												}}
											/>
										);
									})}
									{closable.length < 2 ? null : (
										<Row
											data={{ "data-gd-views-close-all": "" }}
											icon={<CloseIcon />}
											name={t("closeAll")}
											onChoose={() => {
												close();
												tabs.close(closable);
											}}
										/>
									)}
								</Group>
								{adds ? (
									<Group data={{ "data-coding-add-menu": "" }} title={t("addView")}>
										{entries.map(({ part, title, icon: Icon }) => (
											<Row
												data={{ "data-coding-add-item": part }}
												end={hints.get(`side:${part}`)}
												icon={<Icon />}
												key={part}
												name={title}
												onChoose={() => {
													close();
													tabs.open({ kind: "part", part });
												}}
											/>
										))}
										{failed === undefined ? null : (
											<li>
												<ErrorLine text={failed} />
											</li>
										)}
										{making === undefined ? null : (
											<Row
												data={{ "data-coding-add-new": "" }}
												icon={<AddIcon />}
												name={t("addNew")}
												onChoose={() => {
													close();
													making();
												}}
												opens
											/>
										)}
									</Group>
								) : null}
								{acts ? (
									<Group title={t("session")}>
										{lead ? (
											<Row
												data={{ "data-gd-lead-button": "" }}
												end={
													lead.waiting === 0 ? null : (
														<span className={styles.waiting} data-gd-lead-waiting="">
															{lead.waiting}
														</span>
													)
												}
												icon={<LeadIcon lead={lead} />}
												label={`${t("quickNote", lead.name)}. ${lead.label}`}
												name={t("quickNote", lead.name)}
												onChoose={() => {
													flushSync(close);
													// The closed sheet gives the focus back to ⋯ in a microtask. The note's field takes it after that, still
													// within the press, or an iPhone keeps its keyboard down.
													queueMicrotask(lead.openNote);
												}}
												opens
											/>
										) : null}
										{work === undefined ? null : (
											<Row
												data={{ "data-gd-card": work.machine }}
												end={
													<span className={styles.fact} data-warm={work.warm ? "" : undefined}>
														{work.name}
													</span>
												}
												icon={work.sign}
												label={`${t("cardLabel")}. ${work.label}`}
												name={t("cardLabel")}
												onChoose={() => {
													close();
													work.open();
												}}
												opens
											/>
										)}
										{other.length === 0 ? null : (
											<li className={styles.actions} data-gd-view-actions="">
												{other.map((action) => action.button)}
											</li>
										)}
									</Group>
								) : null}
							</div>
						</>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

type Data = Readonly<Record<`data-${string}`, string>>;

function Group({
	title,
	data,
	children,
}: {
	readonly title: string;
	readonly data?: Data;
	readonly children: ReactNode;
}) {
	return (
		<section className={styles.group} {...data}>
			<h3 className={styles.title}>{title}</h3>
			<ul className={styles.rows}>{children}</ul>
		</section>
	);
}

/** Marks a view the person has not opened yet. */
function Fresh() {
	const { t } = useMessages(messages);
	return (
		<span className={styles.new}>
			<span aria-hidden="true" className={styles.newDot} />
			{t("newView")}
		</span>
	);
}

type RowProps = {
	readonly icon: ReactNode;
	readonly name: string;
	readonly onChoose: () => void;
	readonly end?: ReactNode;
	/** In place of the words shown. */
	readonly label?: string;
	/** It leads to a dialog. */
	readonly opens?: boolean;
	readonly current?: boolean;
	readonly fresh?: boolean;
	readonly pending?: boolean;
	readonly data: Data;
	/** Controls of its own, after the row's button. */
	readonly children?: ReactNode;
};

function Row({ icon, name, onChoose, end, label, opens, current, fresh, pending, data, children }: RowProps) {
	return (
		<li className={styles.row} data-current={current ? "" : undefined} data-fresh={fresh ? "" : undefined}>
			<button
				aria-current={current ? "true" : undefined}
				aria-haspopup={opens ? "dialog" : undefined}
				aria-label={label}
				className={styles.show}
				onClick={onChoose}
				type="button"
				{...data}
			>
				<span aria-hidden="true" className={styles.icon}>
					{icon}
				</span>
				<span className={styles.name} data-pending={pending ? "" : undefined}>
					{name}
				</span>
				{end}
				{current ? <CheckIcon /> : null}
				{opens ? <ChevronRightIcon /> : null}
			</button>
			{children}
		</li>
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
		<Row
			current={view.shown}
			data={{ "data-gd-view": view.pane }}
			end={
				<>
					{hint}
					{view.unseen ? <Fresh /> : null}
				</>
			}
			fresh={view.unseen}
			icon={<Icon />}
			name={view.title}
			onChoose={onShow}
			pending={view.pending}
		>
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
		</Row>
	);
}
