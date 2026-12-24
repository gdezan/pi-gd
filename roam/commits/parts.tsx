import { Button, IconButton, Menu, Skeleton, Tooltip } from "@earendil-works/elanor-react";
import { CheckIcon, ExpandMoreIcon, MoreHorizIcon, OpenInNewIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactElement, type ReactNode, useLayoutEffect, useRef } from "react";
import styles from "./commits.module.css";
import type { Repository, Run, UpTo } from "./contract.ts";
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

export function PullLink({ pull }: { readonly pull: NonNullable<Run["pull"]> }) {
	const { t } = useMessages(messages);
	return (
		<a className={styles.pullLink} data-commits-pull="" href={pull.url} rel="noreferrer" target="_blank">
			{t("viewPull", pull.number)}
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
	pending,
	onRun,
	onChoose,
}: {
	readonly repository: Repository;
	readonly commits: number;
	readonly upTo: UpTo;
	readonly disabled: boolean;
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
								density="compact"
								disabled={pending}
							/>
						}
					>
						<ExpandMoreIcon />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="end" sideOffset={6}>
							<Menu.Popup>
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

/** A text that is its own field, as tall as what it says. */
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
	const area = useRef<HTMLTextAreaElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the text decides the height.
	useLayoutEffect(() => {
		const element = area.current;
		if (element === null) return;
		let width = -1;
		const observer = new ResizeObserver(() => {
			if (element.clientWidth === width) return;
			width = element.clientWidth;
			fit(element);
		});
		fit(element);
		observer.observe(element);
		return () => observer.disconnect();
	}, [value]);
	const title = kind === "title";
	return (
		<textarea
			aria-label={label}
			className={`${styles.field} ${title ? styles.titleField : styles.bodyField}`}
			data-commits-field={kind}
			maxLength={max}
			onChange={(event) => onChange(title ? event.target.value.replace(/\s*\n\s*/g, " ") : event.target.value)}
			onKeyDown={(event) => {
				if (title && event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.nativeEvent.isComposing)
					event.preventDefault();
			}}
			placeholder={placeholder}
			ref={area}
			rows={1}
			value={value}
		/>
	);
}

function fit(element: HTMLTextAreaElement): void {
	element.style.blockSize = "0";
	element.style.blockSize = `${element.scrollHeight}px`;
}

export const Drafting = ({ lines }: { readonly lines: readonly string[] }) => (
	<span className={styles.drafting}>
		{lines.map((width) => (
			<Skeleton className={styles.draftingLine} key={width} style={{ inlineSize: width }} />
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

/** Where a part can go: each other commit, a new one, or none. */
export function MoveMenu({
	part,
	at,
	commits,
	onMove,
}: {
	readonly part: Part;
	/** The commit it is in; none while it stays uncommitted. */
	readonly at: string | undefined;
	readonly commits: readonly { readonly id: string; readonly title: string; readonly changes: readonly string[] }[];
	readonly onMove: (to: string) => void;
}) {
	const { t } = useMessages(messages);
	const here = commits.find(({ id }) => id === at);
	const alone = here?.changes.length === part.changes.length;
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
					<Menu.Popup className={styles.moveMenu}>
						<Menu.Group>
							<Menu.GroupLabel>{t("moveTo")}</Menu.GroupLabel>
							{commits
								.filter(({ id }) => id !== at)
								.map(({ id, title }) => (
									<Menu.Item key={id} onClick={() => onMove(id)}>
										{title === "" ? t("untitled") : title}
									</Menu.Item>
								))}
							{alone ? null : <Menu.Item onClick={() => onMove("new")}>{t("newCommit")}</Menu.Item>}
						</Menu.Group>
						{at === undefined ? null : (
							<>
								<Menu.Separator />
								<Menu.Item disabled={alone && commits.length === 1} onClick={() => onMove("left")}>
									{t("leave")}
								</Menu.Item>
							</>
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
