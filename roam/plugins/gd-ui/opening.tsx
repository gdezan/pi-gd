// What shows from a press on a way to a session or a lead's page until Pi Roam draws it: the destination's name in place
// of the page before, and the shapes of its messages. Once Pi Roam draws the loading rows, `opening.module.css` gives Pi Roam's own
// loading rows the same shapes.
import { Message, Prose, SkeletonText, Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { createPortal, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Destination, type ProjectLead } from "./contract.web.ts";
import { useTouch } from "./layout.ts";
import { messages } from "./messages.ts";
import styles from "./opening.module.css";
import phone from "./phone.module.css";
import { ProjectTile } from "./project-icon.tsx";
import { useKnownLead } from "./project-lead.tsx";
import { usePlaceName } from "./session-name.tsx";

// The outlines of two tickets, each with two lines. Set from here, as the plugin's build reads a `url()` in a stylesheet
// as an import.
const TICKETS = `url("data:image/svg+xml,${encodeURIComponent(
	`<svg xmlns='http://www.w3.org/2000/svg'>${[0, 124]
		.map(
			(top) =>
				// A box of its own cuts the outline to one even width.
				`<svg y='${top}' height='112'><rect width='100%' height='100%' rx='14' fill='none' stroke='black' stroke-width='2'/><g opacity='.7'><rect x='16' y='20' width='38%' height='10' rx='5'/><rect x='16' y='44' width='72%' height='10' rx='5'/></g></svg>`,
		)
		.join("")}</svg>`,
)}")`;

export function OpeningHold() {
	const { t } = useMessages(messages);
	const route = useRoute();
	const to = route.kind === "at" || route.kind === "target" ? route.target : undefined;
	const arrival = JSON.stringify(to);
	const resolving = route.kind === "at";
	const [pressed, setPressed] = usePageSlot(Destination);
	const lead = useKnownLead(resolving ? to : undefined);
	const session = to?.kind === "workspace" && pressed?.session === to.workspace ? pressed : undefined;
	useWaited(resolving || session !== undefined, arrival);
	// A press is spent once the page goes anywhere else: a later way to the same session says its own name.
	const leave = useEffectEvent(() => {
		if (!resolving && session === undefined) setPressed(undefined);
	});
	const place = `${route.kind} ${arrival}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change of address, not of what is pressed.
	useEffect(() => leave(), [place]);
	useLayoutEffect(() => {
		const { style } = document.documentElement;
		style.setProperty("--gd-still-words", JSON.stringify(t("stillLoading")));
		style.setProperty("--gd-ticket-shapes", TICKETS);
		return () => {
			style.removeProperty("--gd-still-words");
			style.removeProperty("--gd-ticket-shapes");
		};
	}, [t]);
	const main = document.querySelector<HTMLElement>("[data-coding-app] > main");
	if (main === null || to === undefined) return null;
	if (to.kind === "workspace") {
		// A link to what is already shown changes nothing there.
		if (!session || (resolving && main.querySelector(`:scope > [data-coding-session="${to.workspace}"]`)))
			return null;
		return (
			<Opening
				key={arrival}
				main={main}
				name={session.name}
				onDrawn={resolving ? undefined : () => setPressed(undefined)}
				project={session.project}
			/>
		);
	}
	if (!resolving || to.kind !== "thing" || lead === undefined) return null;
	if (main.querySelector(`[data-chief-page="${to.thing}"]`)) return null;
	return <Opening key={arrival} lead={lead} main={main} name={lead.name} project={to.workspace} />;
}

/** Tells the stylesheet how long the press on what is now shown is ago, for the loading rows that follow. */
function useWaited(standingIn: boolean, arrival: string | undefined): void {
	const pressed = useRef<{ readonly arrival: string | undefined; readonly at: number }>(undefined);
	useLayoutEffect(() => {
		if (standingIn) {
			pressed.current = { arrival, at: performance.now() };
			return;
		}
		const from = pressed.current;
		pressed.current = undefined;
		if (from === undefined || from.arrival !== arrival) return;
		const { style } = document.documentElement;
		style.setProperty("--gd-waited", `${performance.now() - from.at}ms`);
		return () => void style.removeProperty("--gd-waited");
	}, [standingIn, arrival]);
}

function Opening({
	main,
	name,
	project,
	lead,
	onDrawn,
}: {
	readonly main: HTMLElement;
	readonly name: string;
	readonly project: WorkspaceId | undefined;
	readonly lead?: ProjectLead;
	/** The address is the destination's: Pi Roam's frame there is blank until it has read the session. */
	readonly onDrawn?: (() => void) | undefined;
}) {
	const touch = useTouch();
	const place = usePlaceName(project);
	const view = useRef<HTMLOutputElement>(null);
	const [replaced, setReplaced] = useState(false);
	const arrived = onDrawn !== undefined;
	const look = useEffectEvent(() => {
		if (main.querySelector("[data-coding-frame-loading]") === null) onDrawn?.();
	});
	useLayoutEffect(() => {
		if (arrived) {
			const frame = new MutationObserver(() => look());
			frame.observe(main, { childList: true, subtree: true });
			look();
			return () => frame.disconnect();
		}
		if (replaced) return;
		// The page before stays drawn until the address resolves.
		const before = [...main.children].filter((each) => each !== view.current) as HTMLElement[];
		for (const each of before) each.inert = true;
		// Anything new there is Pi Roam's answer, such as that the address isn't available.
		const drawn = new MutationObserver((changes) => {
			if (changes.some(({ addedNodes }) => [...addedNodes].some((node) => node !== view.current))) setReplaced(true);
		});
		drawn.observe(main, { childList: true });
		return () => {
			drawn.disconnect();
			for (const each of before) each.inert = false;
		};
	}, [main, replaced, arrived]);
	if (replaced && !arrived) return null;
	const head = touch ? document.querySelector("[data-title-bar] [data-gd-phone-head]") : null;
	const title = touch ? (
		<div className={phone.lines} data-gd-destination="">
			<span className={phone.first}>
				{lead?.icon}
				<span>{name}</span>
			</span>
			<span className={phone.second}>
				{project === undefined || place === undefined ? null : (
					<>
						<ProjectTile name={place} place={project} />
						<span>{place}</span>
					</>
				)}
			</span>
		</div>
	) : (
		<div className={styles.crumbs} data-gd-destination="">
			{lead?.icon}
			{place === undefined ? null : (
				<>
					<span>{place}</span>
					<span aria-hidden="true">/</span>
				</>
			)}
			<strong>{name}</strong>
		</div>
	);
	return (
		<>
			{head === null ? null : createPortal(title, head)}
			{createPortal(
				<output className={styles.opening} ref={view}>
					{head === null ? title : <span className={styles.said}>{name}</span>}
					<Shapes lead={lead !== undefined} />
				</output>,
				main,
			)}
		</>
	);
}

/** As many lines in each answer as Pi Roam's loading rows have, built as they are so that one stylesheet draws both. */
const ANSWERS = [3, 4, 3] as const;

function Shapes({ lead }: { readonly lead: boolean }) {
	return (
		<div className={styles.column}>
			<div aria-hidden="true" data-gd-lead={lead ? "" : undefined} data-gd-shapes="">
				{ANSWERS.map((lines, turn) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the rows are a fixed list.
					<Fragment key={turn}>
						<Message.Skeleton align="end" lines={1} />
						<Prose>
							<Text>
								<SkeletonText lines={lines} />
							</Text>
						</Prose>
					</Fragment>
				))}
			</div>
		</div>
	);
}
