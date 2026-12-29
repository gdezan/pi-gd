// A quick note to a project's Chief over whatever is open: it goes without leaving, and its answer shows there briefly.
// The host's own message box sends it, so files, mentions and a failed send work as on Chief's page.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Drawer, Modal } from "@earendil-works/elanor-react";
import { AssistantEntry, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { AgentConversation, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckIcon,
	ChevronRightIcon,
	type Command,
	type EntryRecord,
	ErrorLine,
	KeyboardArrowDownIcon,
	useAction,
	useCommand,
	useHeld,
	useLinks,
	useMessages,
	useNarrowViewport,
	usePreHold,
	useRolePlaces,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useDialog, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { Composer, type ComposerProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Lead } from "./contract.ts";
import { ChiefIcon } from "./icon.tsx";
import { leadNote, useChiefAt, useNoteFor, useProjectShown } from "./lead.tsx";
import { messages } from "./messages.ts";
import styles from "./note.module.css";
import { usePi, useProjectName } from "./page-state.ts";
import { Pop, usePausedSessions } from "./parts.tsx";
import { chiefPlugin } from "./plugin.ts";
import { useChiefPress } from "./warm.tsx";

export const QuickNote: Command = {
	id: chiefPlugin.id("note"),
	title: messages.message("quickNote"),
	icon: ChiefIcon,
	keys: ["mod+j"],
};

/** Not `controls`: outside a session, those set up the session that is started next. */
const SLOTS = ["suggestions", "attach"] as const;
const FIELD = '[role="textbox"]';
const PAGE_FIELD = `[data-chief-page] main ${FIELD}`;
const ACTIVITY = ["activity"] as const;
const NOTHING = [] as const;
/** Chief needs sessions, so only the projects where the person may make one. */
const MAKES_SESSION = { makes: SessionWorkspace } as const;

/** Held by the page from its start: the key anywhere in a project, and the one box it opens. */
export function QuickNoteHold() {
	const [note, setNote] = useNoteFor();
	const shown = useProjectShown();
	const project = note === "" ? shown : note;
	return project === undefined ? null : (
		<>
			<QuickNoteKey open={note !== ""} project={project} setNote={setNote} />
			{note === "" ? null : <NoteBox onClosed={() => setNote("")} project={note} setNote={setNote} />}
		</>
	);
}

function QuickNoteKey({
	project,
	open,
	setNote,
}: {
	readonly project: WorkspaceId;
	readonly open: boolean;
	readonly setNote: (project: WorkspaceId) => void;
}) {
	const toPage = useToPage(project);
	useCommand(QuickNote, () => {
		const field = document.querySelector<HTMLElement>(PAGE_FIELD);
		if (open) toPage?.();
		else if (field !== null) field.focus();
		else setNote(project);
	});
	return null;
}

/** Opens Chief's page; `undefined` while its address isn't known. */
function useToPage(project: WorkspaceId): (() => void) | undefined {
	const links = useLinks();
	const preHold = usePreHold();
	const chief = useChiefAt(project);
	const thing = chief?.thing;
	const press = useChiefPress(project, thing, chief?.held.data.lead.session);
	if (thing === undefined) return undefined;
	return () => {
		press(preHold);
		links.open({ kind: "thing", workspace: project, thing });
	};
}

/** Tells the note's style where the main area beside the sidebar is, also while the sidebar folds. */
function overMain(viewport: HTMLElement | null) {
	const main = document.querySelector("[data-coding-app] > main");
	if (viewport === null || main === null) return;
	const observer = new ResizeObserver(() => {
		const { left, width } = main.getBoundingClientRect();
		viewport.style.setProperty("--main-left", `${left}px`);
		viewport.style.setProperty("--main-width", `${width}px`);
	});
	observer.observe(main);
	return () => observer.disconnect();
}

type BoxProps = { readonly project: WorkspaceId; readonly setNote: (project: WorkspaceId) => void };

function NoteBox({ onClosed, ...props }: BoxProps & { readonly onClosed: () => void }) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const scope = useOverlayCommandScope();
	const { sheet } = useDialog(onClosed);
	const opener = useRef(document.activeElement as HTMLElement | null);
	const Kind = narrow ? Drawer : Modal;
	const box = (
		<Kind.Portal>
			<Kind.Backdrop className={styles.backdrop} />
			<Kind.Viewport className={styles.viewport} ref={overMain}>
				<Kind.Popup
					aria-label={t("quickNote")}
					className={styles.note}
					data-chief-note={props.project}
					finalFocus={opener}
					initialFocus={false}
					ref={scope.ref}
				>
					<CommandScopeProvider scope={scope}>
						<Note close={sheet.close} key={props.project} {...props} />
					</CommandScopeProvider>
				</Kind.Popup>
			</Kind.Viewport>
		</Kind.Portal>
	);
	const root = { open: true, onOpenChange: (open: boolean) => open || sheet.close() };
	return narrow ? (
		<Drawer.Root {...root}>
			<Drawer.VirtualKeyboardProvider>{box}</Drawer.VirtualKeyboardProvider>
		</Drawer.Root>
	) : (
		<Modal.Root {...root}>{box}</Modal.Root>
	);
}

type Sent = {
	readonly session: SessionId;
	readonly said: string;
	/** When Chief had last answered as it was sent: a later answer is the one to it. */
	readonly answeredAt: number;
	/** What Chief did then; a failure of before says nothing of this message. */
	readonly live: Lead["live"];
};

function Note({ project, setNote, close }: BoxProps & { readonly close: () => void }) {
	const { t } = useMessages(messages);
	const chief = useChiefAt(project);
	const name = useProjectName(project) ?? "";
	const toPage = useToPage(project);
	const [sent, setSent] = useState<Sent>();
	const { overlap } = useAction(chief?.held);
	const lead = chief?.held.data.lead;
	const session = sent?.session ?? lead?.session ?? undefined;
	const summary = useSummary(session);
	const at = useRef<HTMLDivElement>(null);
	// Before the press that opened it ends (`openNote`), so not left to the dialog, which waits for a frame.
	useLayoutEffect(() => at.current?.querySelector<HTMLElement>(FIELD)?.focus({ preventScroll: true }), []);
	const live = lead?.live ?? "rest";
	if (sent !== undefined && live === "busy" && sent.live !== "busy") setSent({ ...sent, live });
	const send: ComposerProps["send"] = async (parts, _how, _ctx, handOver) => {
		const use = chief?.held.can.use;
		if (use === undefined) throw new Error(t("mayOnlyRead"));
		const made = await overlap((ctx) => use.open({}, ctx));
		if (made.kind !== "done") throw new Error(made.kind === "failed" ? made.error : t("errorNoProject"));
		handOver?.(made.value.session);
		setSent({
			session: made.value.session,
			said: parts.map((part) => (typeof part === "string" ? part : `@${part.label}`)).join(""),
			answeredAt: summary?.answeredAt ?? 0,
			live,
		});
	};
	const answered = sent !== undefined && summary?.busy === 0 && summary.answeredAt > sent.answeredAt;
	const bySession = usePausedSessions();
	const note = lead && leadNote(lead, bySession, t);
	return (
		<div data-chief-note-box="" ref={at}>
			<header className={styles.head}>
				<ChiefIcon />
				<ProjectChoice name={name} project={project} setNote={setNote} />
				<button
					className={styles.go}
					data-chief-note-page=""
					data-warm={note?.tone === "calls" ? "" : undefined}
					disabled={toPage === undefined}
					onClick={toPage}
					type="button"
				>
					{note?.tone === "calls" ? note.text : t("openChief")}
					<ChevronRightIcon />
				</button>
			</header>
			{sent === undefined ? null : (
				<div aria-live="polite" className={styles.said} data-selectable="">
					<p className={styles.mine}>{sent.said}</p>
					{answered ? (
						<Answer box={at} close={close} key={summary.answeredAt} session={sent.session} summary={summary} />
					) : (
						<p className={styles.state} data-chief-note-state={live}>
							{t(live === sent.live || live === "rest" || live === "busy" ? "noteSent" : NOTE_TROUBLE[live])}
						</p>
					)}
				</div>
			)}
			{chief && chief.held.can.use === undefined ? (
				<p className={styles.state}>{t("mayOnlyRead")}</p>
			) : (
				<Composer
					draft={`chief-note/${project}`}
					placeholder={t(sent === undefined ? "tellChiefShort" : "anythingElse")}
					send={send}
					slots={SLOTS}
					where={{ workspace: project }}
				/>
			)}
		</div>
	);
}

const NOTE_TROUBLE = { asks: "noteAsks", failed: "noteFailed" } as const;

function useSummary(session: SessionId | undefined) {
	const hold = useWorkspace(session, ACTIVITY);
	return hold.kind === "ready" ? (hold.held.data.activity.summary as SessionSummary | null) : null;
}

/** Chief's newest answer. The box closes a while later, unless the person writes on or reads there. */
function Answer({
	session,
	summary: { main },
	box,
	close,
}: {
	readonly session: SessionId;
	readonly summary: SessionSummary;
	readonly box: RefObject<HTMLElement | null>;
	readonly close: () => void;
}) {
	const hold = useHeld(AgentConversation, { session, conversation: main }, NOTHING);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, error } = useAction(held);
	const [text, setText] = useState<string>();
	const read = held?.can.read;
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		void overlap((ctx) => read.entries({ order: "descending", limit: 20 }, ctx)).then((page) => {
			if (current && page.kind === "done")
				setText((page.value.items as readonly EntryRecord[]).map(answerOf).find((words) => words !== ""));
		});
		return () => {
			current = false;
		};
	}, [read, overlap]);
	useEffect(() => {
		if (text === undefined) return;
		const timer = setTimeout(
			() => {
				const written = box.current?.querySelector<HTMLElement>(FIELD)?.innerText.trim();
				if (!written && !box.current?.matches(":hover")) close();
			},
			SHOWS_FOR + text.length * PER_LETTER,
		);
		return () => clearTimeout(timer);
	}, [text, box, close]);
	return (
		<div data-chief-note-answer="">
			<ErrorLine text={error} />
			{text === undefined ? null : <Markdown text={text} />}
		</div>
	);
}

/** In milliseconds: what a short answer gets, and a long one for each of its letters more. */
const SHOWS_FOR = 7_000;
const PER_LETTER = 40;

function answerOf(entry: EntryRecord): string {
	const message = AssistantEntry.is(entry) ? entry.model?.[0] : undefined;
	if (message?.role !== "assistant" || message.stopReason !== "stop") return "";
	return message.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("")
		.trim();
}

function ProjectChoice({ project, name, setNote }: BoxProps & { readonly name: string }) {
	const { t } = useMessages(messages);
	return (
		<Pop
			className={styles.to}
			label={t("noteTo", name)}
			name="note-to"
			trigger={
				<>
					<span>{name}</span>
					<KeyboardArrowDownIcon />
				</>
			}
		>
			<Projects project={project} setNote={setNote} />
		</Pop>
	);
}

function Projects({ project, setNote }: BoxProps) {
	const listed = useRolePlaces(usePi() ?? project, MAKES_SESSION);
	const rows = listed.kind === "ready" ? listed.rows.filter(({ kind }) => kind === Project.name) : [];
	return (
		<ul className={styles.projects}>
			{rows
				.sort((a, b) => a.name.localeCompare(b.name))
				.map(({ workspace, name }) => (
					<li key={workspace}>
						<button
							aria-current={workspace === project}
							data-chief-note-to={workspace}
							onClick={() => setNote(workspace)}
							type="button"
						>
							<span>{name}</span>
							{workspace === project ? <CheckIcon /> : null}
						</button>
					</li>
				))}
		</ul>
	);
}
