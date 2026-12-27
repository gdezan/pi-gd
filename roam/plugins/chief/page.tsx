// Chief's page of a project: its conversation, with the project's tickets beside it. The conversation is an ordinary
// session, which Pi Roam draws; around it stand the header, the tickets, the rules and what Chief knows.
import { SegmentedControl } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionView } from "@earendil-works/pi-roam/v1/transcript";
import {
	ErrorLine,
	HostedView,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	useNarrowViewport,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { Composer, type ComposerProps, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./chief.module.css";
import type { ChiefKind } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { Knowledge } from "./knowledge.tsx";
import { messages } from "./messages.ts";
import {
	ChiefHere,
	type HeldChief,
	lastShown,
	type READ,
	useModels,
	useOpened,
	useProjectName,
	useRules,
	useShipWays,
} from "./page-state.ts";
import { Act, Drawer, Main, Pop, SHIP_WORDS, Sign, type SignName, useOpenThread } from "./parts.tsx";
import { ownCount, RulesSheet } from "./rules-sheet.tsx";
import { SideContent, type SideView, useSide, useSideTitle } from "./side-view.tsx";
import { TicketColumn, useSplitWidth } from "./ticket-column.tsx";
import { Tickets } from "./tickets.tsx";

const SLOTS = ["controls", "suggestions", "attach"] as const;
const FLOATING = '[data-chief-popup], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

type Beside = "rules" | "knowledge" | SideView;

export function ChiefPage({ workspace, thing, held }: ThingViewProps<typeof ChiefKind, typeof READ>) {
	const { t } = useMessages(messages);
	const { project: board, lead } = held.data;
	const name = useProjectName(workspace) ?? "";
	const models = useModels(workspace);
	const setup = { rules: useRules(lead.used ? board.rules : NOTHING_OWN), ways: useShipWays(workspace), models };
	const [tab, setTab] = useState<"talk" | "tickets">("talk");
	const [last, setBeside] = useState<Beside>();
	const sheet = useSheet();
	const beside = sheet.isOpen("beside") ? last : undefined;
	const [opened, setOpened] = useOpened(workspace);
	const root = useRef<HTMLDivElement>(null);
	const room = useSplitWidth(root);
	const talk = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLElement>(null);
	const back = useBack(workspace, lead.session);
	useEscape(root, () => {
		if (beside !== undefined) sheet.close();
		else if (lead.live !== "busy") back();
	});
	const show = (next: "rules" | "knowledge") => {
		if (beside === next) return sheet.close();
		opener.current = document.activeElement as HTMLElement | null;
		setBeside(next);
		sheet.open("beside");
	};
	const { open } = sheet;
	const showView = useCallback(
		(view: SideView) => {
			// A folder that opens one of its files keeps the way back to the conversation.
			const from = document.activeElement as HTMLElement | null;
			if (from?.closest("[data-chief-drawer]") == null) opener.current = from === document.body ? null : from;
			setBeside(view);
			open("beside");
		},
		[open],
	);
	const side = useSide(lead.session, showView);
	const sideTitle = useSideTitle();
	const toCard = (id: string) => {
		const card = talk.current?.querySelector<HTMLElement>(`[data-chief-ask="${CSS.escape(id)}"]`);
		if (card == null) return false;
		setTab("talk");
		// The transcript goes to its end in the first frame it is shown in.
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				card.scrollIntoView({ block: "start" });
				card.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
			}),
		);
		return true;
	};
	const own = ownCount(board.rules);
	const waits = lead.waiting > 0;
	const count = waits
		? lead.waiting
		: Object.values(board.tasks).filter(({ workState }) => OPEN.has(workState)).length;
	return (
		<div
			className={styles.page}
			data-chief-page={thing}
			data-orchestrate-none=""
			data-tab={room === undefined ? tab : undefined}
			ref={root}
		>
			<header className={styles.head}>
				<div className={styles.crumb}>
					<ChiefIcon />
					<h1>{name}</h1>
				</div>
				<SegmentedControl.Root<"talk" | "tickets">
					aria-label={t("chief")}
					className={styles.tabs}
					onValueChange={([next]) => {
						if (next !== undefined) setTab(next);
					}}
					value={[tab]}
				>
					<SegmentedControl.Item data-chief-tab="talk" value="talk">
						{t("conversation")}
					</SegmentedControl.Item>
					<SegmentedControl.Item data-chief-tab="tickets" value="tickets">
						{t("tickets")}
						{count === 0 ? null : <span data-warm={waits ? "" : undefined}>{count}</span>}
					</SegmentedControl.Item>
				</SegmentedControl.Root>
				<span className={styles.gap} />
				{lead.used ? (
					<Tool
						data-chief-knows=""
						expanded={beside === "knowledge"}
						name={t("whatItKnows")}
						onClick={() => show("knowledge")}
						sign="knowledge"
					/>
				) : null}
				{lead.session === null ? null : <StartFresh held={held} />}
				<Tool
					data-chief-rules-open=""
					expanded={beside === "rules"}
					fact={!lead.used ? undefined : own === 0 ? t("allShared") : t("onlyHereCount", own)}
					name={t("rules")}
					onClick={() => show("rules")}
					sign="rules"
				/>
				<button aria-label={t("back")} className={styles.tool} data-chief-back="" onClick={back} type="button">
					<Sign name="back" />
					<span>{t("back")}</span>
					<kbd>Esc</kbd>
				</button>
			</header>
			<div className={styles.in}>
				<main className={styles.talk} ref={talk} tabIndex={-1}>
					{lead.session === null ? (
						<NewConversation held={held} name={name} setup={setup} workspace={workspace} />
					) : (
						<SessionSideProvider value={side}>
							<ChiefHere value={held}>
								<Conversation key={lead.session} session={lead.session} />
							</ChiefHere>
						</SessionSideProvider>
					)}
				</main>
				<TicketColumn room={room} workspace={workspace}>
					<Tickets held={held} opened={opened} setOpened={setOpened} setup={setup} toCard={toCard} />
				</TicketColumn>
			</div>
			{beside === undefined ? null : typeof beside === "object" ? (
				lead.session === null ? null : (
					<Drawer
						key={beside.part}
						name="view"
						onClose={sheet.close}
						main={talk}
						opener={opener}
						title={sideTitle(beside)}
						wide
					>
						<SessionSideProvider value={side}>
							<SideContent
								onPiece={(piece) => setBeside({ ...beside, piece })}
								session={lead.session}
								view={beside}
							/>
						</SessionSideProvider>
					</Drawer>
				)
			) : (
				<Drawer
					key={beside}
					name={beside}
					onClose={sheet.close}
					main={talk}
					opener={opener}
					title={t(beside === "rules" ? "howChiefWorks" : "whatItKnows")}
				>
					{beside === "rules" ? (
						<RulesSheet models={models} project={{ held, workspace, name }} ways={setup.ways} />
					) : (
						<Knowledge held={held} workspace={workspace} />
					)}
				</Drawer>
			)}
		</div>
	);
}

const NOTHING_OWN = {};
const OPEN = new Set(["queued", "launching", "working", "shipping", "needs_you", "ready", "failed"]);

/** One of the page's own controls: with its name in the header, its sign alone on a phone. */
function Tool({
	name,
	sign,
	fact,
	expanded,
	onClick,
	...data
}: {
	readonly name: string;
	readonly sign: SignName;
	readonly fact?: string | undefined;
	readonly expanded: boolean;
	readonly onClick: () => void;
} & { readonly [data: `data-${string}`]: string }) {
	return (
		<button
			aria-expanded={expanded}
			aria-label={name}
			className={styles.tool}
			onClick={onClick}
			type="button"
			{...data}
		>
			<Sign name={sign} />
			<span>{name}</span>
			{fact === undefined ? null : <small>{fact}</small>}
		</button>
	);
}

/** Leads to the session shown last, else to the project's start screen. */
function useBack(project: WorkspaceId, chief: SessionId | null) {
	const links = useLinks();
	return () => {
		const last = lastShown();
		const known = last !== undefined && last.workspace !== chief;
		links.open(known ? last : { kind: "workspace", workspace: project });
	};
}

/** Escape reaches the page only where nothing else takes it: no list or question is open over it, no words are written. */
function useEscape(root: RefObject<HTMLElement | null>, act: () => void) {
	const latest = useRef(act);
	latest.current = act;
	useEffect(() => {
		let covered = false;
		const before = (event: KeyboardEvent) => {
			if (event.key === "Escape") covered = document.querySelector(FLOATING) !== null;
		};
		const after = (event: KeyboardEvent) => {
			const at = event.target as Element;
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || covered) return;
			if (at !== document.body && root.current?.contains(at) !== true) return;
			if (at.matches("textarea, input:not([type=radio])")) return (at as HTMLElement).blur();
			latest.current();
		};
		window.addEventListener("keydown", before, true);
		window.addEventListener("keydown", after);
		return () => {
			window.removeEventListener("keydown", before, true);
			window.removeEventListener("keydown", after);
		};
	}, [root]);
}

const Conversation = ({ session }: { readonly session: SessionId }) => {
	const [piece, setPiece] = useState<readonly string[]>([]);
	return (
		<HostedView
			onPiece={setPiece}
			piece={piece}
			target={{ kind: "workspace", workspace: session }}
			view={SessionView}
		/>
	);
};

const useKept = (held: HeldChief) => {
	const { t } = useMessages(messages);
	const { tasks, decisions, docs } = held.data.project;
	return t("kept", Object.keys(tasks).length, decisions.length, docs.length);
};

function StartFresh({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const kept = useKept(held);
	const { use } = held.can;
	if (use === undefined) return null;
	return (
		<Pop
			className={styles.tool}
			label={t("startFresh")}
			name="fresh"
			trigger={
				<>
					<Sign name="fresh" />
					<span>{t("startFresh")}</span>
				</>
			}
		>
			{(close) => (
				<div className={styles.fresh}>
					<h3>{t("freshAsk")}</h3>
					<p className={styles.quiet}>{t("freshLoses")}</p>
					<p data-chief-kept="">{t("freshKeeps", kept)}</p>
					<ErrorLine text={action.error} />
					<div className={styles.acts}>
						<Main
							data-chief-fresh=""
							onClick={async () => {
								const result = await action.run((ctx) => use.startFresh({}, ctx));
								if (result.kind === "done") close();
							}}
							pending={action.pending}
						>
							{t("startFresh")}
						</Main>
						<Act onClick={close}>{t("cancel")}</Act>
					</div>
					<Earlier held={held} />
				</div>
			)}
		</Pop>
	);
}

/** The conversation before this one, an ordinary session to read. */
function Earlier({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const open = useOpenThread();
	const session = held.data.lead.past.at(-1);
	return session === undefined ? null : (
		<button className={styles.link} data-chief-earlier="" onClick={() => open(session)} type="button">
			{t("readEarlier")}
		</button>
	);
}

type SendContext = Parameters<ComposerProps["send"]>[2];

const STARTERS = ["starterIssues", "starterTests", "starterSlow"] as const;

/** Before the first message: in a project where Chief was never used what it does, else what it kept. */
function NewConversation({
	held,
	name,
	setup: { rules, models },
	workspace,
}: {
	readonly held: HeldChief;
	readonly name: string;
	readonly setup: { readonly rules: ReturnType<typeof useRules>; readonly models: ReturnType<typeof useModels> };
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction(held);
	const narrow = useNarrowViewport();
	const at = useRef<HTMLDivElement>(null);
	const kept = useKept(held);
	const { use } = held.can;
	const { used } = held.data.lead;
	const rows = models.offered.kind === "ready" ? models.offered.rows : undefined;
	const model = rules?.chiefModel;
	const footer = useMemo(
		() => (model === undefined ? null : <ModelPicker models={rows} value={model} variant="ghost" />),
		[rows, model],
	);
	useEffect(() => {
		if (!narrow) at.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus({ preventScroll: true });
	}, [narrow]);
	/** Makes the project's board and conversation, gives it what was said, and goes to the board's own address. */
	const begin = async (ctx: SendContext, give: (session: SessionId) => unknown) => {
		const { session, thing } = await use!.open({}, ctx);
		await give(session);
		links.replace({ kind: "thing", workspace, thing });
	};
	// Marked as Pi's start screen, whose model gd-ui draws inside the box.
	const box =
		use === undefined ? (
			<p className={styles.quiet}>{t("mayOnlyRead")}</p>
		) : (
			<div data-coding-start-composer={workspace}>
				<Composer
					draft={`chief/${workspace}`}
					footer={footer}
					placeholder={used ? t("tellChief", name) : t("firstHint")}
					send={(_parts, _how, ctx, handOver) => begin(ctx, (session) => handOver?.(session))}
					slots={SLOTS}
					where={{ workspace }}
				/>
			</div>
		);
	if (used)
		return (
			<div className={styles.anew} data-chief-anew="" ref={at}>
				<div>
					<Earlier held={held} />
					<Rift words={t("newConversation")} />
					<p className={styles.quiet}>{t("keptLine", kept)}</p>
				</div>
				{box}
			</div>
		);
	return (
		<div className={styles.first} data-chief-first="" ref={at}>
			<ChiefIcon />
			<h2>{t("firstAsk", name)}</h2>
			<p className={styles.quiet}>{t("firstDoes")}</p>
			{box}
			{use === undefined ? null : (
				<ul>
					{STARTERS.map((words) => (
						<li key={words}>
							<button
								data-chief-starter=""
								disabled={action.pending}
								onClick={() => void action.run((ctx) => begin(ctx, () => use.tell({ text: t(words) }, ctx)))}
								type="button"
							>
								<span>{t(words)}</span>
								<Sign name="forward" />
							</button>
						</li>
					))}
				</ul>
			)}
			<ErrorLine text={action.error} />
			{rules === undefined ? null : (
				<p className={styles.fact}>{t("firstRules", rules.threads, t(SHIP_WORDS[rules.ship][2]))}</p>
			)}
			<p className={styles.fact}>{t("firstCost")}</p>
		</div>
	);
}

/** A line across the conversation, with words at its start. */
export const Rift = ({ words, children }: { readonly words: string; readonly children?: ReactNode }) => (
	<div className={styles.rift}>
		<span data-chief-head="" tabIndex={-1}>
			{words}
			{children}
		</span>
	</div>
);
