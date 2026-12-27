import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { bool, nullable, num, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DockToRightIcon, plugin, useMessages, useNarrowViewport, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import styles from "./chief.module.css";
import { messages } from "./messages.ts";

const page = plugin("gdezan.chief");
/** `null`: as the room allows. */
const Shown = page.pageSlot<boolean | null>("tickets-shown", {
	initial: null,
	stored: { version: 1, schema: nullable(bool()) },
});
const Width = page.pageSlot<number | null>("ticket-width", {
	initial: null,
	stored: { version: 1, schema: nullable(num()) },
});

const MIN_TICKETS = 224;
const MIN_TALK = 256;
/** The least width where both stand beside each other for a finger, unless asked for. */
const MIN_BOTH = 640;

/** Use the two tabs when even the smallest split won't fit beside the app's sidebar. */
export function useTicketColumn(root: RefObject<HTMLElement | null>, workspace: WorkspaceId) {
	const id = useId();
	const [asked, setAsked] = usePageSlot(Shown, workspace);
	const phone = useNarrowViewport();
	const [width, setWidth] = useState(0);
	useLayoutEffect(() => {
		const element = root.current!;
		const measure = () => setWidth(element.clientWidth);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [root]);
	const room = phone || width < MIN_TICKETS + MIN_TALK ? undefined : width;
	const shown = asked ?? (width >= MIN_BOTH || !matchMedia("(pointer: coarse)").matches);
	return { id, workspace, room, hidden: room !== undefined && !shown, toggle: () => setAsked(!shown) };
}

type Column = ReturnType<typeof useTicketColumn>;

export function TicketToggle({ column }: { readonly column: Column }) {
	const { t } = useMessages(messages);
	if (column.room === undefined) return null;
	const label = t(column.hidden ? "showTickets" : "hideTickets");
	return (
		<Tooltip.Root>
			<Tooltip.Trigger
				render={
					<IconButton
						aria-controls={column.id}
						aria-expanded={!column.hidden}
						aria-label={label}
						className={styles.ticketToggle}
						data-chief-toggle-tickets=""
						onClick={column.toggle}
					>
						<DockToRightIcon aria-hidden="true" />
					</IconButton>
				}
			/>
			<Tooltip.Portal>
				<Tooltip.Positioner side="bottom">
					<Tooltip.Popup data-coding-tip="">{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

export function TicketColumn({
	column: { id, workspace, room, hidden },
	children,
}: {
	readonly column: Column;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [kept, keep] = usePageSlot(Width, workspace);
	const split = room !== undefined && !hidden;
	const side = useRef<HTMLElement>(null);
	const handle = useRef<HTMLDivElement>(null);
	const drag = useRef<{ pointer: number; origin: number; desired: number } | null>(null);
	const max = room === undefined ? MIN_TICKETS : Math.min(560, room - MIN_TALK);
	const clamp = (value: number) => Math.max(MIN_TICKETS, Math.min(max, Math.round(value)));
	const width = clamp(kept ?? Math.max(260, Math.min(348, (room ?? 0) * 0.3)));

	// Only the divider and the column change during a drag. Save once, on release.
	const preview = (next: number) => {
		side.current!.style.inlineSize = `${next}px`;
		handle.current!.ariaValueNow = String(next);
		handle.current!.ariaValueText = t("ticketWidth", next);
	};
	useLayoutEffect(() => {
		if (!split) drag.current = null;
		else if (drag.current) preview(clamp(drag.current.desired));
	});
	const move = (event: PointerEvent<HTMLDivElement>) => {
		const start = drag.current;
		if (start?.pointer !== event.pointerId) return;
		start.desired = start.origin - event.clientX;
		const next = clamp(start.desired);
		preview(next);
		if (event.type === "pointerup") {
			drag.current = null;
			if (next !== width) keep(next);
		}
	};
	const cancel = (event: PointerEvent<HTMLDivElement>) => {
		if (drag.current?.pointer !== event.pointerId) return;
		drag.current = null;
		preview(width);
	};
	return (
		<>
			{!split ? null : (
				// biome-ignore lint/a11y/useSemanticElements: A focusable separator is a splitter, not a thematic break.
				<div
					aria-controls={id}
					aria-label={t("resizeTickets")}
					aria-orientation="vertical"
					aria-valuemax={max}
					aria-valuemin={MIN_TICKETS}
					aria-valuenow={width}
					aria-valuetext={t("ticketWidth", width)}
					className={styles.divider}
					onKeyDown={(event) => {
						if (event.altKey || event.ctrlKey || event.metaKey) return;
						const next = { ArrowLeft: width + 16, ArrowRight: width - 16, Home: MIN_TICKETS, End: max }[
							event.key
						];
						if (next === undefined) return;
						event.preventDefault();
						event.stopPropagation();
						keep(clamp(next));
					}}
					onPointerDown={(event) => {
						if (event.button !== 0 || !event.isPrimary || drag.current) return;
						event.preventDefault();
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = { pointer: event.pointerId, origin: width + event.clientX, desired: width };
					}}
					onPointerMove={move}
					onPointerUp={move}
					onPointerCancel={cancel}
					onLostPointerCapture={cancel}
					ref={handle}
					role="separator"
					tabIndex={0}
				/>
			)}
			<aside
				aria-label={t("tickets")}
				className={styles.side}
				data-chief-side=""
				hidden={hidden}
				id={id}
				ref={side}
				style={{ inlineSize: split ? width : undefined }}
			>
				{children}
			</aside>
		</>
	);
}
