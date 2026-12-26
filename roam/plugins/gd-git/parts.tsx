import { Button, IconButton, Skeleton, Tooltip } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	ExpandMoreIcon,
	Menu,
	MoreHorizIcon,
	OpenInNewIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactElement, ReactNode } from "react";
import styles from "./commits.module.css";
import type { Repository, Run, UpTo } from "./contract.ts";
import { kindOf } from "./kind.ts";
import { messages } from "./messages.ts";
import type { Part } from "./plan.ts";
import { refusalOf } from "./reach.ts";
import { actionWords } from "./run-words.ts";

/** A commit on its line of history. */
export function CommitIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="16"
			stroke="currentColor"
			strokeWidth="1.5"
			viewBox="0 0 16 16"
			width="16"
		>
			<circle cx="8" cy="8" r="2.75" />
			<path d="M1.5 8h3.75M10.75 8h3.75" strokeLinecap="round" />
		</svg>
	);
}

/** A branch coming back into another. */
export function PullIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="16"
			stroke="currentColor"
			strokeWidth="1.4"
			viewBox="0 0 16 16"
			width="16"
		>
			<circle cx="4" cy="3.5" r="1.75" />
			<circle cx="4" cy="12.5" r="1.75" />
			<circle cx="12" cy="12.5" r="1.75" />
			<path
				d="M4 5.25v5.5M12 10.75V6.5a2.5 2.5 0 0 0-2.5-2.5H7.75M9.5 2 7.5 4l2 2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** What is here going up to the remote. */
export function PushIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="16"
			stroke="currentColor"
			strokeWidth="1.5"
			viewBox="0 0 16 16"
			width="16"
		>
			<path d="M3 2.5h10M8 13.5v-8M4.75 8.5 8 5.25l3.25 3.25" strokeLinecap="round" strokeLinejoin="round" />
		</svg>
	);
}

export const Spinner = () => <span aria-hidden="true" className={styles.spinner} />;

export function Tool({
	label,
	children,
	onClick,
	disabled,
}: {
	readonly label: string;
	readonly children: ReactNode;
	readonly onClick: () => void;
	readonly disabled?: boolean;
}) {
	const button: ReactElement = (
		<IconButton
			aria-label={label}
			className={styles.tool}
			disabled={disabled}
			hierarchy="tertiary"
			onClick={onClick}
		/>
	);
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={button}>{children}</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner side="bottom">
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}

export function Counts({ added, removed }: { readonly added: number; readonly removed: number }) {
	return (
		<span className={styles.counts}>
			{added === 0 ? null : <span className={styles.added}>+{added}</span>}
			{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
		</span>
	);
}

/** `next`: the header's, which gd-ui joins to its card's button. */
export function PullLink({ pull, next }: { readonly pull: NonNullable<Run["pull"]>; readonly next?: boolean }) {
	const { t } = useMessages(messages);
	return (
		<a
			className={styles.pullLink}
			data-commits-pull=""
			data-gd-next={next ? "" : undefined}
			href={pull.url}
			rel="noreferrer"
			target="_blank"
		>
			<span className={styles.headerIcon} data-gd-next-icon="">
				<PullIcon />
			</span>
			<span className={styles.headerWords} data-gd-next-words="">
				{t("viewPull", pull.number)}
			</span>
			<OpenInNewIcon />
		</a>
	);
}

const REACHES: readonly UpTo[] = ["pull", "push", "commit"];

/** The main action, and beside it how far it goes. The choice changes the button; only the button runs. */
export function ActionButton({
	repository,
	commits,
	upTo,
	disabled,
	drafting,
	pending,
	onRun,
	onChoose,
}: {
	readonly repository: Repository;
	readonly commits: number;
	readonly upTo: UpTo;
	readonly disabled: boolean;
	/** Whether what it would run is still being written. */
	readonly drafting: boolean;
	readonly pending: boolean;
	readonly onRun: () => void;
	readonly onChoose: (upTo: UpTo) => void;
}) {
	const { t } = useMessages(messages);
	const reaches = REACHES.filter((each) => refusalOf(repository, each, commits) === undefined);
	return (
		<span className={styles.action}>
			<Button
				className={styles.actionMain}
				data-commits-run=""
				data-gd-solid=""
				density="compact"
				disabled={disabled}
				iconStart={pending ? <Spinner /> : undefined}
				onClick={onRun}
				pending={pending}
			>
				{actionWords(t, repository, upTo, commits)}
			</Button>
			{reaches.length < 2 ? null : (
				<Menu.Root>
					<Menu.Trigger
						render={
							<Button
								aria-label={t("more")}
								className={styles.actionMore}
								data-commits-more=""
								data-gd-solid=""
								density="compact"
								disabled={pending || drafting}
							/>
						}
					>
						<ExpandMoreIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={6}>
							<Menu.Popup className={styles.menu}>
								{reaches.map((each) => (
									<Menu.Item
										data-commits-up-to={each}
										endAdornment={each === upTo ? <CheckIcon /> : undefined}
										key={each}
										onClick={() => onChoose(each)}
									>
										{actionWords(t, repository, each, commits)}
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</span>
	);
}

/** A text that is its own field. The copy behind it gives it its height, and draws the kind of change in a title. */
export function TextField({
	value,
	onChange,
	label,
	placeholder,
	kind,
	max,
}: {
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly label: string;
	readonly placeholder: string;
	readonly kind: "title" | "body";
	readonly max: number;
}) {
	const title = kind === "title";
	return (
		<span className={`${styles.field} ${title ? styles.titleField : styles.bodyField}`}>
			<span aria-hidden="true" className={styles.copy}>
				{title ? <Title text={value} /> : value}
				{value === "" ? placeholder : "\u200B"}
			</span>
			<textarea
				aria-label={label}
				data-commits-field={kind}
				maxLength={max}
				onChange={(event) => onChange(title ? event.target.value.replace(/\s*\n\s*/g, " ") : event.target.value)}
				onKeyDown={(event) => {
					if (title && event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing)
						event.preventDefault();
				}}
				placeholder={placeholder}
				rows={1}
				spellCheck={!title}
				value={value}
			/>
		</span>
	);
}

/** A title with its kind as a tag. The tag's edges take no room, so every letter stays under the field's own. */
function Title({ text }: { readonly text: string }) {
	const kind = kindOf(text);
	if (kind === undefined) return text;
	return (
		<>
			<span className={styles.kind} data-breaking={kind.breaking ? "" : undefined} data-kind={kind.type}>
				{kind.prefix}
				<span className={styles.colon}>:</span>
			</span>
			{text.slice(kind.prefix.length + 1)}
		</>
	);
}

/** A branch's name. */
export function Branch({ name }: { readonly name: string }) {
	return (
		<code className={styles.branch}>
			<BranchIcon />
			<span>{name}</span>
		</code>
	);
}

function BranchIcon() {
	return (
		<svg
			aria-hidden="true"
			fill="none"
			height="12"
			stroke="currentColor"
			strokeWidth="1.3"
			viewBox="0 0 12 12"
			width="12"
		>
			<circle cx="3" cy="2.5" r="1.25" />
			<circle cx="3" cy="9.5" r="1.25" />
			<circle cx="9" cy="3.5" r="1.25" />
			<path d="M3 3.75v4.5M9 4.75c0 1.75-1.25 2-3 2.25S3 7.5 3 8.25" strokeLinecap="round" />
		</svg>
	);
}

const LINES = {
	one: ["62%", "84%"],
	split: ["62%", "74%", "48%"],
	pull: ["56%"],
} as const;

/** Lines where the words will be: a message, commits with their checks, or a pull request. */
export const Drafting = ({ lines }: { readonly lines: keyof typeof LINES }) => (
	<span className={styles.drafting}>
		{LINES[lines].map((width) => (
			<span className={styles.draftingLine} key={width}>
				<Skeleton className={styles.draftingNode} />
				<Skeleton style={{ inlineSize: width }} />
			</span>
		))}
	</span>
);

/** A part's file, its folder quiet before its name, and which of its lines it is. */
export function PartName({ part }: { readonly part: Part }) {
	const { t } = useMessages(messages);
	const { file, hunks } = part;
	const cut = file.path.lastIndexOf("/") + 1;
	const only = hunks?.length === 1 ? file.hunks[hunks[0]!] : undefined;
	const which =
		only !== undefined
			? only.to > only.from
				? t("lines", only.from, only.to)
				: t("line", only.from)
			: hunks !== undefined
				? t("partsOf", hunks.length, file.hunks.length)
				: file.status === "modified"
					? undefined
					: t(file.status);
	return (
		<span
			className={styles.path}
			title={file.previous === null ? file.path : t("renamedFrom", file.path, file.previous)}
		>
			<span className={styles.folder}>{file.path.slice(0, cut)}</span>
			<span className={styles.name}>{file.path.slice(cut)}</span>
			{which === undefined ? null : <span className={styles.part}>{which}</span>}
		</span>
	);
}

/** Where a part can go: each other commit, or a new one. */
export function MoveMenu({
	part,
	at,
	commits,
	onMove,
}: {
	readonly part: Part;
	/** The commit it is in. */
	readonly at: string;
	readonly commits: readonly { readonly id: string; readonly title: string; readonly changes: readonly string[] }[];
	readonly onMove: (to: string) => void;
}) {
	const { t } = useMessages(messages);
	const alone = commits.find(({ id }) => id === at)?.changes.length === part.changes.length;
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						aria-label={t("move", part.file.path)}
						className={`${styles.tool} ${styles.rowTool}`}
						data-commits-move=""
						hierarchy="tertiary"
					/>
				}
			>
				<MoreHorizIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="end" sideOffset={4}>
					<Menu.Popup className={styles.menu}>
						<Menu.Group>
							<Menu.GroupLabel className={styles.menuLabel}>{t("moveTo")}</Menu.GroupLabel>
							{commits
								.filter(({ id }) => id !== at)
								.map(({ id, title }) => (
									<Menu.Item key={id} onClick={() => onMove(id)}>
										{title === "" ? t("untitled") : title}
									</Menu.Item>
								))}
							{alone ? null : <Menu.Item onClick={() => onMove("new")}>{t("newCommit")}</Menu.Item>}
						</Menu.Group>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
