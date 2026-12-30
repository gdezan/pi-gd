// How a clone ended, at the top right, where nothing on the page shows it.
import { type IdOf, PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	CloseIcon,
	createPortal,
	ErrorLine,
	useAction,
	useMessages,
	useSelection,
	useThing,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { useMachineList } from "../session-feeds.tsx";
import { LIST_SCREEN } from "../session-lists.ts";
import { CloneProblem, phaseOf } from "./clone-body.tsx";
import { noticed } from "./clone-notice.tsx";
import { type Clone, FoldersKind, ProjectFolderThings } from "./contract.ts";
import styles from "./folders.module.css";
import { useShort } from "./frame.tsx";
import { foldersOpen } from "./open.ts";
import panel from "./panel.module.css";
import { Act, cx, Tool } from "./parts.tsx";
import { useFolders, useNewSession } from "./use-folders.tsx";

/** How long the card of a whole clone stays, unless pointed at or focused. */
const DONE_MS = 8000;

type Ended = { readonly project: WorkspaceId; readonly clone: Clone };

export function CloneCards() {
	const things = useSelection(ProjectFolderThings, { workspace: PI_WORKSPACE, screen: LIST_SCREEN });
	const { overlap } = useAction();
	const more = things.kind === "ready" && things.moreAfter ? things.more : undefined;
	useEffect(() => {
		if (more !== undefined) void overlap(more);
	}, [more, overlap]);
	const [cards, setCards] = useState<readonly Ended[]>([]);
	const add = useCallback((ended: Ended) => setCards((now) => [...now, ended]), []);
	const card = cards.at(-1);
	const close = useCallback((id: string) => setCards((now) => now.filter(({ clone }) => clone.id !== id)), []);
	const rows = things.kind === "ready" ? things.rows : [];
	return (
		<>
			{rows.map((row) =>
				row.kind === FoldersKind.name ? (
					<Watch
						key={row.row}
						onEnd={add}
						project={row.parent as WorkspaceId}
						thing={row.row as IdOf<typeof FoldersKind>}
					/>
				) : null,
			)}
			{card === undefined
				? null
				: createPortal(<Card card={card} key={card.clone.id} onClose={close} />, document.body)}
		</>
	);
}

const CLONES = ["clones"] as const;

/** Tells `onEnd` of each clone of one project that ends while the page is open and nothing shows it. */
function Watch({
	project,
	thing,
	onEnd,
}: {
	readonly project: WorkspaceId;
	readonly thing: IdOf<typeof FoldersKind>;
	readonly onEnd: (ended: Ended) => void;
}) {
	const hold = useThing(FoldersKind, project, thing, CLONES);
	const clones = hold.kind === "ready" ? hold.held.data.clones : undefined;
	const known = useRef<ReadonlyMap<string, Clone["state"]>>(undefined);
	useEffect(() => {
		if (clones === undefined) return;
		const before = known.current;
		known.current = new Map(clones.map((clone) => [clone.id, clone.state]));
		if (before === undefined) return;
		for (const clone of clones) {
			const ended = clone.state === "done" || clone.state === "failed";
			if (!ended || before.get(clone.id) === clone.state) continue;
			if (!noticed(project, clone) && foldersOpen.now() !== project) onEnd({ project, clone });
		}
	}, [clones, project, onEnd]);
	return null;
}

function Card({ card, onClose }: { readonly card: Ended; readonly onClose: (id: string) => void }) {
	const { t } = useMessages(messages);
	const { project } = card;
	const folders = useFolders(project);
	const live = folders?.clones.find((each) => each.id === card.clone.id);
	const clone = live ?? card.clone;
	const phase = phaseOf(clone);
	const kind = phase === "done" || phase === "files" ? phase : "failed";
	const machine = useMachineList(project)?.find((each) => each.id === clone.machine);
	const short = useShort(project, clone.machine);
	const newSession = useNewSession(project);
	const action = useAction(folders?.calls);
	const close = () => onClose(card.clone.id);
	// One that needs an answer leaves with its clone: dismissed or run again elsewhere.
	const gone = folders !== undefined && live === undefined && kind !== "done";
	useEffect(() => {
		if (gone) onClose(card.clone.id);
	}, [gone, onClose, card.clone.id]);
	const box = useRef<HTMLOutputElement>(null);
	const [leaving, leave] = useState(false);
	useEffect(() => {
		if (kind !== "done") return;
		const timer = setInterval(() => {
			if (!box.current?.matches(":hover, :focus-within")) leave(true);
		}, DONE_MS);
		return () => clearInterval(timer);
	}, [kind]);
	const call = (run: "rerun" | "dismiss") => () => {
		const calls = folders?.calls;
		if (calls !== undefined)
			void action
				.run((ctx) => calls[run]({ id: clone.id }, ctx))
				.then((result) => {
					if (result.kind === "done") close();
				});
	};
	const off = machine?.off !== false;
	const name = machine?.name ?? "";
	const title = folders?.name ?? "";
	const folder = clone.saved ?? clone.folder;
	const start = (main: boolean) =>
		newSession === undefined ? null : (
			<Act
				main={main}
				onClick={() => {
					newSession({ machine: clone.machine, folder });
					close();
				}}
				outlined={!main}
			>
				{t("newSession")}
			</Act>
		);
	return (
		<output
			className={panel.notice}
			data-commits-notice={kind === "failed" ? "failed" : "done"}
			data-gd-clone-card={kind}
			data-leaving={leaving ? "" : undefined}
			onTransitionEnd={(event) => {
				if (leaving && event.target === box.current && event.propertyName === "opacity") close();
			}}
			ref={box}
		>
			<div className={panel.noticeRow}>
				<span className={cx(panel.mark, kind === "files" && styles.notCopied)}>
					{kind === "done" ? <CheckIcon /> : kind === "failed" ? <CloseIcon /> : <WarningIcon />}
				</span>
				<div className={panel.noticeText}>
					<strong>{kind === "failed" ? t("cloneFailedTitle", title, name) : t("cloned", title, name)}</strong>
					{kind === "done" ? (
						<span className={panel.quiet}>{short(folder)}</span>
					) : kind === "files" ? (
						<span className={cx(panel.quiet, styles.warm)}>
							{t("copyFailed", clone.failed.length || clone.total)}
						</span>
					) : null}
				</div>
				{kind === "done" ? start(false) : null}
				<Tool label={t("closeIt")} onClick={close}>
					<CloseIcon />
				</Tool>
			</div>
			<CloneProblem clone={clone} machine={name} />
			{kind === "done" || folders?.calls === undefined ? null : (
				<div className={styles.acts} style={{ marginBlockStart: 8, justifyContent: "flex-end" }}>
					{kind === "failed" ? (
						<>
							<Act onClick={call("dismiss")}>{t("removeFromProject")}</Act>
							<Act disabled={off} main onClick={call("rerun")}>
								{t("retry")}
							</Act>
						</>
					) : (
						<>
							<Act disabled={off} onClick={call("rerun")}>
								{t("tryAgain")}
							</Act>
							{start(true)}
						</>
					)}
				</div>
			)}
			<ErrorLine text={action.error} />
		</output>
	);
}
