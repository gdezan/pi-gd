// On a phone, a project's heading in the sessions list: one line that stays at the list's top while its project
// scrolls by. The name opens the lead, or folds a project without one.
import {
	AddIcon,
	EditSquareIcon,
	KeyboardArrowDownIcon,
	Menu,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type RailModel, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import type { ProjectLead } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./project-head.module.css";
import { pressLead, viewed } from "./project-lead.tsx";
import { type SessionRowOf, UnreadSign, WorkingSign } from "./session-row.tsx";
import { useUnreadAnswer } from "./session-words.tsx";

/** What a folded project says of what it holds. */
export type Folded = { readonly needs: number; readonly works: boolean; readonly unread: boolean };

/** How long a heading stays in view before its lead counts as one to hold ahead, so that a scroll past counts none. */
const DWELL_MS = 300;

/** The same project link, selection and accessible name for a finger and a mouse. */
export function useProjectLink(
	model: RailModel,
	place: SessionRowOf["workspace"],
	lead: ProjectLead | null | undefined,
) {
	const { target, label, press, selected = false } = lead ?? {};
	const preview = useUnreadAnswer(lead?.unread);
	const { href } = useLinks();
	const head = useRef<HTMLDivElement>(null);
	const own = useMemo<RailModel>(
		() => ({
			...model,
			...(target && {
				state: { ...model.state, useSelected: () => selected },
				linkOf: () => href(target),
				opensIn: () => undefined,
				press: (_, preHold) => pressLead({ target, press }, preHold),
			}),
			look: (row) => ({ ...model.look(row), lead: "icon", mark: undefined }),
		}),
		[model, href, target, press, selected],
	);
	useEffect(() => {
		let dwell: ReturnType<typeof setTimeout> | undefined;
		let leave: (() => void) | undefined;
		const stop = () => {
			clearTimeout(dwell);
			leave?.();
			leave = undefined;
		};
		const observer = new IntersectionObserver((entries) => {
			if (!entries.at(-1)!.isIntersecting) return stop();
			if (leave !== undefined) return;
			clearTimeout(dwell);
			dwell = setTimeout(() => {
				leave = viewed(place);
			}, DWELL_MS);
		});
		observer.observe(head.current!);
		return () => {
			observer.disconnect();
			stop();
		};
	}, [place]);
	// Pi Roam's row takes no label for its link.
	useLayoutEffect(() => {
		const link = head.current?.querySelector(`a[data-coding-row="${place}"]`);
		if (link) {
			link.ariaLabel = label ?? null;
			link.ariaDescription = preview ?? null;
		}
	}, [place, label, preview]);
	return {
		head,
		own,
		preview: preview && (
			<span data-gd-lead-preview="" aria-hidden="true">
				{preview}
			</span>
		),
	};
}

export function ProjectHead({
	row,
	model,
	open,
	onFold,
	folded,
	signs,
	startAt,
	lead,
}: {
	readonly row: SessionRowOf;
	readonly model: RailModel;
	readonly open: boolean;
	readonly onFold: () => void;
	readonly folded: Folded;
	/** What shows beside the name, folded or not. */
	readonly signs: ReactNode;
	readonly startAt: string;
	readonly lead: ProjectLead | null | undefined;
}) {
	const { t } = useMessages(messages);
	const place = row.workspace;
	const { head, own, preview } = useProjectLink(model, place, lead);
	const fold = () => {
		const bar = head.current!;
		const before = bar.getBoundingClientRect().top;
		flushSync(onFold);
		// Folded while it stood at the list's top, it would leave with the rows that scrolled past it.
		const moved = bar.getBoundingClientRect().top - before;
		if (open && moved < 0) bar.closest("[data-coding-rail-scroll]")!.scrollTop += moved;
	};
	const present = row.presence.kind === "present";
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: a long press on it does what its ⋯ does for a keyboard.
		<div
			className={styles.head}
			data-coding-item={place}
			data-coding-item-of="place"
			data-gd-slides={`place ${place}`}
			data-gd-sticks=""
			data-gd-lead-unread={lead?.unread ? "" : undefined}
			data-gd-waits={lead?.asks ? "" : undefined}
			onClickCapture={(event) => {
				if (lead || !present || (event.target as Element).closest(`a[data-coding-row="${place}"]`) === null) return;
				event.preventDefault();
				event.stopPropagation();
				fold();
			}}
			onContextMenu={(event) => {
				// Beside the chat Pi Roam's own menu answers.
				if (head.current!.closest("[data-coding-sidebar]")) return;
				event.preventDefault();
				head.current!.querySelector<HTMLElement>("[data-coding-more]")?.click();
			}}
			ref={head}
		>
			<RailRowView key={lead ? "lead" : "place"} model={own} row={row} />
			{preview}
			{signs}
			{open ? null : (
				<>
					{folded.needs === 0 ? null : (
						<span
							aria-label={t("needYou", folded.needs)}
							className={styles.needs}
							data-gd-needs={folded.needs}
							role="img"
						>
							{folded.needs}
						</span>
					)}
					{folded.works ? <WorkingSign /> : null}
					{folded.unread ? <UnreadSign /> : null}
				</>
			)}
			{present ? (
				<>
					<button
						aria-expanded={open}
						aria-label={t(open ? "hideSessions" : "showSessions", row.name)}
						className={styles.button}
						data-gd-fold=""
						onClick={fold}
						type="button"
					>
						<KeyboardArrowDownIcon />
					</button>
					{lead ? (
						<StartMenu href={startAt} lead={lead} name={row.name} />
					) : (
						<a
							aria-label={t("newSessionIn", row.name)}
							className={styles.button}
							data-gd-new-in=""
							href={startAt}
						>
							<AddIcon />
						</a>
					)}
				</>
			) : null}
		</div>
	);
}

/** The + of a project that has a lead: a session, or a word to the lead. */
function StartMenu({
	name,
	href,
	lead: { icon, noteTitle, openNote },
}: {
	readonly name: string;
	readonly href: string;
	readonly lead: ProjectLead;
}) {
	const { t } = useMessages(messages);
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<button aria-label={t("startInPlace", name)} className={styles.button} data-gd-new-in="" type="button" />
				}
			>
				<AddIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" side="bottom" sideOffset={4}>
					<Menu.Popup className={styles.menu} data-gd-start-menu={name}>
						<Menu.LinkItem closeOnClick data-gd-start-session="" href={href} icon={<EditSquareIcon />}>
							{t("newSession")}
						</Menu.LinkItem>
						<Menu.Item data-gd-start-note="" icon={icon} onClick={openNote}>
							{noteTitle}
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
