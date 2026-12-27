// The projects of the list for a finger, in one column or two. Each project has an element of its own that only moves
// from one column to the other, so that what is open, written or focused in it stays when the screen folds or unfolds.
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTwoColumns } from "./layout.ts";
import styles from "./session-list.module.css";

/** How long the projects may take to fill a page that opens, and their columns to follow. */
const FILLING_MS = 1500;

/** Which column each project stands in: in turn the shorter one, by `heightOf`, after what stands in them already. */
function assign(
	ids: readonly string[],
	kept: ReadonlyMap<string, number>,
	heightOf: (id: string) => number,
): ReadonlyMap<string, number> {
	const sides = new Map(ids.flatMap((id) => (kept.has(id) ? [[id, kept.get(id)!] as const] : [])));
	const heights = [0, 0];
	for (const [id, side] of sides) heights[side]! += heightOf(id);
	for (const id of ids) {
		if (sides.has(id)) continue;
		const side = heights[1]! < heights[0]! ? 1 : 0;
		sides.set(id, side);
		heights[side]! += heightOf(id);
	}
	return sides;
}

function moveTo(column: HTMLElement, items: readonly HTMLElement[]): void {
	items.forEach((item, at) => {
		const before = column.children[at] ?? null;
		if (before === item) return;
		// Only `moveBefore` keeps the focus, and with it the keyboard.
		if (item.isConnected && "moveBefore" in column) (column.moveBefore as Element["insertBefore"])(item, before);
		else column.insertBefore(item, before);
	});
}

export function ProjectColumns({
	ids,
	top,
	children,
}: {
	readonly ids: readonly string[];
	/** Whether they are the list's own, and not inside another project. */
	readonly top: boolean;
	readonly children: (id: string) => ReactNode;
}) {
	const two = useTwoColumns() && top && ids.length > 1;
	const first = useRef<HTMLUListElement>(null);
	const items = useRef(new Map<string, HTMLElement>()).current;
	const itemOf = (id: string) => {
		let item = items.get(id);
		if (item === undefined) {
			item = document.createElement("li");
			item.className = styles.project!;
			item.dataset.gdProject = id;
			items.set(id, item);
		}
		return item;
	};
	return (
		<div className={styles.places} data-gd-columns={two ? "2" : undefined}>
			<ul ref={first} />
			<ul />
			{/* Before the projects, whose own effects then find them on the page. */}
			<Place ids={ids} items={items} first={first} two={two} />
			{ids.map((id) => createPortal(children(id), itemOf(id), id))}
		</div>
	);
}

function Place({
	ids,
	items,
	first,
	two,
}: {
	readonly ids: readonly string[];
	readonly items: Map<string, HTMLElement>;
	readonly first: { readonly current: HTMLElement | null };
	readonly two: boolean;
}) {
	const sides = useRef<ReadonlyMap<string, number>>(new Map());
	const opened = useRef(performance.now());
	const pressed = useRef(false);
	const key = ids.join();
	useLayoutEffect(() => {
		const element = first.current!.parentElement!;
		const columns = [first.current!, first.current!.nextElementSibling as HTMLElement] as const;
		const all = key.split(",");
		for (const [id, item] of items)
			if (!all.includes(id)) {
				item.remove();
				items.delete(id);
			}
		const place = () => {
			for (const side of [0, 1] as const)
				moveTo(
					columns[side],
					all.filter((id) => (sides.current.get(id) ?? 0) === side).map((id) => items.get(id)!),
				);
		};
		if (!two) sides.current = new Map();
		place();
		if (!two) return;
		const press = () => {
			pressed.current = true;
		};
		const arrange = () => {
			if (element.offsetHeight === 0) return;
			const filling = !pressed.current && performance.now() - opened.current < FILLING_MS;
			const kept = new Map([...sides.current].filter(([id]) => all.includes(id)));
			const lopsided = new Set(kept.values()).size < 2;
			if (kept.size === all.length && !lopsided && !filling) return;
			sides.current = assign(all, filling || lopsided ? new Map() : kept, (id) => items.get(id)!.offsetHeight);
			place();
		};
		arrange();
		// The list of a closed drawer has no height until it opens.
		const grown = new ResizeObserver(arrange);
		grown.observe(element);
		element.addEventListener("pointerdown", press, { passive: true });
		element.addEventListener("keydown", press, { passive: true });
		return () => {
			grown.disconnect();
			element.removeEventListener("pointerdown", press);
			element.removeEventListener("keydown", press);
		};
	}, [key, two, items, first]);
	return null;
}
