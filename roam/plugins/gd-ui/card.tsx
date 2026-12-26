// The button at the end of a session's header, and the card it opens: one line per section, saying where the session
// works and how its work stands.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	CallSplitIcon,
	CloudOffIcon,
	ComputerIcon,
	KeyboardArrowDownIcon,
	Popover,
	RowSheet,
	useMessages,
	useNarrowViewport,
	usePopup,
	useRegistry,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { SessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { LocationCommand, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import styles from "./card.module.css";
import { type Card, CardContext, EntryContext, type MachineFace, Section } from "./card-section.tsx";
import { ChangesSection, Counts, type Repository } from "./changes.tsx";
import { type CardSection, CardSections } from "./contract.web.ts";
import { CloneSign } from "./folders/clone-body.tsx";
import { useShows } from "./look.tsx";
import { messages } from "./messages.ts";
import { MachineSection } from "./run-on.tsx";
import { ViewsButton } from "./views-sheet.tsx";

type Entry = Omit<CardSection, "group"> & { readonly group: "where" | CardSection["group"] };

const GROUPS = ["where", "work", "runs"] as const;
const OWN: readonly Entry[] = [
	{ id: "machine", group: "where", component: MachineSection },
	{ id: "changes", group: "work", component: ChangesSection },
];
const MAIN = ["main"] as const;

/**
 * The card's button, joined to the next step, and what other plugins add to a session's header, which Pi Roam's own
 * Coding screen has no place for. On phones only Git stays beside the card.
 */
export function SessionCard({
	session,
	repository,
	phone,
}: {
	readonly session: SessionId;
	readonly repository: Repository | undefined;
	readonly phone?: { readonly line: string; readonly tabs: SessionTabs };
}) {
	const agent = useSessionAgent(session, MAIN);
	const conversation = agent.kind === "ready" ? agent.held.data.main : null;
	const parts = useRegistry(SessionParts);
	const inline = [];
	const actions = [];
	for (const entry of parts ?? []) {
		if (entry.slot !== "header" || conversation === null) continue;
		const button = <entry.component conversation={conversation} key={entry.part} session={session} />;
		if (!phone || entry.part === "gdezan.git.button") inline.push(button);
		else actions.push({ part: entry.part, button });
	}
	return (
		<>
			<span className={styles.joint} data-gd-brief={phone ? "" : undefined} data-gd-joint="">
				{conversation === null ? null : (
					<CardButton conversation={conversation} repository={repository} session={session} />
				)}
				{inline}
			</span>
			{phone ? <ViewsButton {...phone} actions={actions} session={session} /> : null}
		</>
	);
}

function CardButton({
	session,
	conversation,
	repository,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly repository: Repository | undefined;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const changes = useShows("changes");
	const others = useRegistry(CardSections);
	const popup = usePopup();
	const [sheet, setSheet] = useState(false);
	const [unfolded, unfold] = useState<string | null>(null);
	const [told, setTold] = useState<Readonly<Record<string, { readonly attention: string | undefined }>>>({});
	const [machine, tellMachine] = useState<MachineFace>();
	const [slots, setSlots] = useState<Readonly<Record<string, HTMLElement>>>({});
	const [movedOn, setMoved] = useState(0);
	const button = useRef<HTMLButtonElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const closeSheet = useRef<() => void>(() => undefined);

	const entries: readonly Entry[] = [...OWN, ...(others ?? [])];
	const present = GROUPS.flatMap((group) => entries.filter((each) => each.group === group && told[each.id]));

	const tell = useCallback<Card["tell"]>((id, now) => {
		setTold((all) => {
			const { [id]: _, ...rest } = all;
			return now === undefined ? rest : { ...rest, [id]: now };
		});
	}, []);
	const onOpenChange = popup.onOpenChange;
	const close = useCallback(() => {
		if (narrow) closeSheet.current();
		else onOpenChange(false);
	}, [narrow, onOpenChange]);
	const slot = useCallback((element: HTMLDivElement) => {
		const id = element.dataset.gdCardSlot!;
		setSlots((all) => ({ ...all, [id]: element }));
		return () =>
			setSlots((all) => {
				const { [id]: _, ...rest } = all;
				return rest;
			});
	}, []);
	useLayoutEffect(() => {
		if (movedOn > 0)
			box.current?.querySelector<HTMLElement>("[data-gd-section-toggle]")?.focus({ preventScroll: true });
	}, [movedOn]);

	const card: Card = {
		slots,
		unfolded,
		alone: present.length === 1,
		offline: machine?.off === true,
		working: present.some((each) => each.group === "work"),
		repository,
		tell,
		tellMachine,
		unfold,
		close,
		moved: () => {
			unfold(null);
			setMoved((count) => count + 1);
		},
		button,
	};

	const off = card.offline;
	const attention = present.map((each) => told[each.id]?.attention).find(Boolean);
	const clone = off || attention ? undefined : machine?.clone;
	const status = changes && !off && !attention ? repository : undefined;
	const { added = 0, removed = 0, ahead = 0, behind = 0 } = status ?? {};
	const lines = added + removed > 0;
	const commits = ahead + behind > 0;
	const Sign = off ? CloudOffIcon : attention ? WarningIcon : machine ? ComputerIcon : CallSplitIcon;
	const label = [
		machine?.tip ?? t("cardLabel"),
		machine?.going,
		attention,
		status?.files.length && t("filesChanged", status.files.length),
		lines && t("uncommittedLines", added, removed),
		ahead && t("outgoing", ahead),
		behind && t("incoming", behind),
	]
		.filter(Boolean)
		.join(". ");
	const face = (
		<button
			aria-haspopup="dialog"
			aria-label={label}
			className={styles.work}
			data-gd-card={machine?.id ?? ""}
			data-offline={off ? "" : undefined}
			data-warm={off || attention ? "" : undefined}
			onClick={
				narrow
					? () => {
							unfold(null);
							setSheet(true);
						}
					: undefined
			}
			ref={button}
			title={label}
			type="button"
		>
			<span className={styles.sign} data-plain={machine && !off && !attention && !clone ? "" : undefined}>
				{clone ? <CloneSign clone={clone} /> : <Sign />}
			</span>
			{machine === undefined ? null : <span className={styles.who}>{machine.name}</span>}
			{off || attention ? (
				<span className={styles.fact}>{off ? t("offline") : attention}</span>
			) : lines || commits ? (
				<span className={`${styles.fact} ${styles.status}`}>
					{lines ? <Counts added={added} removed={removed} /> : null}
					{commits ? (
						<span className={styles.commits}>
							{ahead > 0 ? (
								<span data-gd-ahead="">
									<ArrowUpwardIcon />
									{ahead}
								</span>
							) : null}
							{behind > 0 ? (
								<span data-gd-behind="">
									<ArrowDownwardIcon />
									{behind}
								</span>
							) : null}
						</span>
					) : null}
				</span>
			) : null}
			<KeyboardArrowDownIcon className={styles.down} />
		</button>
	);

	const body = <CardBody box={box} conversation={conversation} entries={entries} session={session} slot={slot} />;

	return (
		<CardContext value={card}>
			{present.length === 0 ? null : narrow ? (
				<>
					{face}
					{sheet ? (
						<RowSheet
							data={{ "data-gd-card-sheet": "" }}
							Icon={ComputerIcon}
							line=""
							onClose={() => setSheet(false)}
							title={t("cardLabel")}
						>
							{({ close }) => {
								closeSheet.current = close;
								return body;
							}}
						</RowSheet>
					) : null}
				</>
			) : (
				<Popover.Root
					popup={{
						...popup,
						onOpenChange: (next) => {
							if (next) unfold(null);
							popup.onOpenChange(next);
						},
					}}
				>
					<Popover.Trigger render={face} />
					<Popover.Portal>
						<Popover.Positioner
							align="end"
							// Under the button and the step joined to it, not the button alone.
							anchor={() => button.current?.closest("[data-gd-joint]") ?? null}
							sideOffset={6}
						>
							<Popover.Popup aria-label={t("cardLabel")} className={styles.card} data-gd-card-popup="">
								{body}
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>
			)}
			{entries.map((entry) => (
				<EntryContext key={entry.id} value={entry}>
					<entry.component Section={Section} session={session} />
				</EntryContext>
			))}
		</CardContext>
	);
}

/** The rows the sections draw into, by group. */
function CardBody({
	session,
	conversation,
	entries,
	box,
	slot,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly entries: readonly Entry[];
	readonly box: RefObject<HTMLDivElement | null>;
	readonly slot: (element: HTMLDivElement) => () => void;
}) {
	const keys = useCallback(
		(element: HTMLDivElement) => {
			box.current = element;
			// The focus starts on the popup itself, around this.
			const around = element.closest<HTMLElement>("[data-gd-card-popup], [data-gd-card-sheet]") ?? element;
			around.addEventListener("keydown", walk);
			return () => around.removeEventListener("keydown", walk);
		},
		[box],
	);
	return (
		<div className={styles.rows} data-gd-card-body="" ref={keys}>
			{/* "Another folder…" runs this command, which finds its handler around the press. */}
			<LocationCommand conversation={conversation} kind="conversation" session={session} />
			{GROUPS.map((group) => (
				<div className={styles.group} key={group}>
					{entries
						.filter((each) => each.group === group)
						.map((each) => (
							<div data-gd-card-slot={each.id} key={each.id} ref={slot} />
						))}
				</div>
			))}
		</div>
	);
}

/** The arrows, Home and End go over what the card shows, as in a menu. */
function walk(event: KeyboardEvent) {
	if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
	const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button, a[href]")].filter(
		(each) => each.closest("[inert]") === null && each.ariaDisabled !== "true" && each.checkVisibility(),
	);
	const at = items.indexOf(document.activeElement as HTMLElement);
	const to = { Home: 0, End: -1, ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1 }[event.key] as number;
	items.at(to % items.length)?.focus();
	event.preventDefault();
}
