import { IconButton } from "@earendil-works/elanor-react";
import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	AutoAwesomeIcon,
	BoltIcon,
	BuildIcon,
	CalendarMonthIcon,
	ChatBubbleIcon,
	CloudIcon,
	CodeIcon,
	ErrorLine,
	FolderIcon,
	GroupIcon,
	HomeIcon,
	ImageIcon,
	KeyIcon,
	LanIcon,
	LayersIcon,
	MemoryIcon,
	MenuBookIcon,
	MonitoringIcon,
	NotAvailable,
	PublicIcon,
	SmartToyIcon,
	TerminalIcon,
	useAction,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { type CSSProperties, useRef, useState } from "react";
import { cell } from "./cell.ts";
import { Frame } from "./folders/frame.tsx";
import panel from "./folders/panel.module.css";
import { Act, Solid, Spinner } from "./folders/parts.tsx";
import { ICONS, type Identity, IdentityKind, IMAGE_SIZE } from "./identity.ts";
import { useTouch } from "./layout.ts";
import { messages } from "./messages.ts";
import { gdUiPlugin } from "./plugin.ts";
import styles from "./project-icon.module.css";
import { ProjectImages, pictureURL } from "./project-images.tsx";

const glyphs = {
	globe: PublicIcon,
	code: CodeIcon,
	terminal: TerminalIcon,
	bot: SmartToyIcon,
	chip: MemoryIcon,
	cloud: CloudIcon,
	bolt: BoltIcon,
	sparkles: AutoAwesomeIcon,
	tools: BuildIcon,
	layers: LayersIcon,
	chart: MonitoringIcon,
	network: LanIcon,
	book: MenuBookIcon,
	calendar: CalendarMonthIcon,
	chat: ChatBubbleIcon,
	team: GroupIcon,
	home: HomeIcon,
	key: KeyIcon,
};

const editing = cell<{ place: WorkspaceId; name: string; opener: HTMLElement | null } | undefined>(undefined);

function useIcon(place: WorkspaceId) {
	const list = useThings(place, { kind: IdentityKind, from: "here" });
	const row = list.kind === "ready" ? list.rows[0] : undefined;
	const hold = useThing(IdentityKind, place, row && idOf(IdentityKind, row), ["icon"]);
	if (list.kind !== "ready") return list;
	if (!row) return { kind: "unavailable" } as const;
	return hold;
}

export const projectRow: CodingRailRow = {
	kind: Project.name,
	icon: ({ row }) => <ProjectTile name={row.name} place={row.workspace} />,
	actions: [
		{
			id: gdUiPlugin.id("project-icon"),
			title: messages.message("iconItem"),
			icon: ImageIcon,
			order: 34,
			run: async (row) => {
				const opener = document.querySelector<HTMLElement>(
					`[data-coding-item="${row.workspace}"] [data-coding-more]`,
				);
				editing.set({ place: row.workspace, name: row.name, opener });
			},
		},
	],
};

const hueOf = (name: string) => [...name].reduce((hue, letter) => (hue * 31 + letter.codePointAt(0)!) % 360, 7);

/** A project's icon; for a finger a tile in the project's own color, with its first letters until an icon is chosen. */
export function ProjectTile({ place, name }: { readonly place: WorkspaceId; readonly name: string }) {
	const hold = useIcon(place);
	const value = hold.kind === "ready" ? hold.held.data.icon : null;
	const touch = useTouch();
	if (!touch || (value !== null && typeof value === "object")) return <Icon value={value} />;
	const Glyph = value === null ? undefined : glyphs[value];
	return (
		<span
			aria-hidden="true"
			className={styles.tile}
			data-gd-project-icon={value ?? "folder"}
			style={{ "--hue": hueOf(name) } as CSSProperties}
		>
			{Glyph === undefined ? [...name.toLowerCase()].slice(0, 2).join("") : <Glyph />}
		</span>
	);
}

function Icon({ value }: { readonly value: Identity | null }) {
	const [broken, setBroken] = useState<string>();
	const src =
		value && typeof value === "object"
			? "png" in value
				? `data:image/png;base64,${value.png}`
				: pictureURL(value)
			: undefined;
	const Glyph = typeof value === "string" ? glyphs[value] : FolderIcon;
	const image = src !== undefined && src !== broken;
	return (
		<span
			aria-hidden="true"
			className={styles.icon}
			data-gd-project-icon={image ? "image" : typeof value === "string" ? value : "folder"}
		>
			{image ? <img alt="" draggable={false} onError={() => setBroken(src)} src={src} /> : <Glyph />}
		</span>
	);
}

export function ProjectIconDialog() {
	const request = editing.use();
	const { t } = useMessages(messages);
	return request === undefined ? null : (
		<Frame
			key={request.place}
			data={{ "data-gd-icon-dialog": "" }}
			hidden={false}
			title={t("iconTitle")}
			opener={request.opener}
			onClose={() => editing.set(undefined)}
		>
			{(close) => <Picker place={request.place} name={request.name} close={close} />}
		</Frame>
	);
}

function Picker({
	place,
	name,
	close,
}: {
	readonly place: WorkspaceId;
	readonly name: string;
	readonly close: () => void;
}) {
	const { t } = useMessages(messages);
	const hold = useIcon(place);
	const edit = hold.kind === "ready" ? hold.held.can.edit : undefined;
	const action = useAction(edit);
	const [draft, choose] = useState<Identity | null>();
	const [browsing, browse] = useState(false);
	const [revision, setRevision] = useState<string>();
	const project = useRef<HTMLButtonElement>(null);
	const [reading, setReading] = useState(false);
	const [error, setError] = useState<string>();
	const [invalid, setInvalid] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	if (hold.kind === "loading")
		return (
			<div className={panel.body}>
				<Spinner />
			</div>
		);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	const saved = hold.held.data.icon;
	const value = draft === undefined ? saved : draft;
	const file = value && typeof value === "object" && "path" in value ? value : undefined;
	const busy = reading || action.pending;
	const save = async () => {
		if (!edit) return;
		const result = await action.run((ctx) =>
			value === null
				? edit.reset({}, ctx)
				: file
					? edit.set({ icon: { path: file.path }, revision }, ctx)
					: edit.set({ icon: value }, ctx),
		);
		if (result.kind === "done") close();
		if (result.kind === "failed") setError(result.error);
	};
	const select = (next: Identity | null) => {
		choose(next);
		setError(undefined);
		setInvalid(false);
	};
	const upload = async (file: File) => {
		setReading(true);
		try {
			select({ png: await thumbnail(file) });
		} catch {
			setInvalid(true);
		} finally {
			setReading(false);
		}
	};
	if (browsing && edit)
		return (
			<ProjectImages
				edit={edit}
				back={(picked) => {
					if (picked) {
						select(picked.picture);
						setRevision(picked.revision);
					}
					browse(false);
					requestAnimationFrame(() => project.current?.focus());
				}}
			/>
		);
	return (
		<div className={panel.body}>
			<div className={styles.preview} data-selectable="">
				<Icon value={value} />
				<div className={styles.label}>
					<div dir="auto">{name}</div>
					{file && (
						<div className={styles.path} title={file.path}>
							{file.path}
						</div>
					)}
				</div>
			</div>
			{!edit ? (
				<ErrorLine text={t("iconReadOnly")} />
			) : (
				<>
					<div className={styles.grid} data-gd-icons="">
						{ICONS.map((icon) => {
							const Glyph = glyphs[icon];
							const label = t(`icon_${icon}`);
							return (
								<IconButton
									key={icon}
									className={styles.pick}
									hierarchy="tertiary"
									aria-label={label}
									title={label}
									aria-pressed={icon === value}
									data-gd-icon={icon}
									onClick={() => select(icon)}
									disabled={busy}
								>
									<Glyph />
								</IconButton>
							);
						})}
					</div>
					<div className={styles.files} data-gd-icon-files="">
						<input
							ref={input}
							hidden
							type="file"
							accept="image/png,image/jpeg,image/webp"
							onChange={(event) => {
								const file = event.currentTarget.files?.[0];
								event.currentTarget.value = "";
								if (file) void upload(file);
							}}
						/>
						<Act ref={project} outlined disabled={busy} onClick={() => browse(true)} data-gd-icon-project="">
							<FolderIcon />
							{t("iconProject")}
						</Act>
						<Act outlined disabled={busy} data-gd-icon-upload="" onClick={() => input.current?.click()}>
							{reading ? <Spinner /> : <ImageIcon />}
							{t("iconUpload")}
						</Act>
					</div>
					{file && value !== saved && (
						<div className={styles.copy} data-selectable="">
							{t("iconCopy")}
						</div>
					)}
					<ErrorLine text={invalid ? t("iconBadImage") : error} />
					<footer className={styles.footer}>
						<Act disabled={busy || value === null} onClick={() => select(null)} data-gd-icon-reset="">
							{t("iconReset")}
						</Act>
						<Act data-gd-icon-cancel="" onClick={close}>
							{t("cancel")}
						</Act>
						<Solid
							busy={action.pending}
							disabled={busy || invalid || value === saved}
							onClick={() => void save()}
						>
							{t("iconSave")}
						</Solid>
					</footer>
				</>
			)}
		</div>
	);
}

async function thumbnail(file: File) {
	if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error();
	const image = await createImageBitmap(file);
	try {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = IMAGE_SIZE;
		const context = canvas.getContext("2d")!;
		const side = Math.min(image.width, image.height);
		context.imageSmoothingQuality = "high";
		context.drawImage(
			image,
			(image.width - side) / 2,
			(image.height - side) / 2,
			side,
			side,
			0,
			0,
			IMAGE_SIZE,
			IMAGE_SIZE,
		);
		return canvas.toDataURL("image/png").split(",")[1]!;
	} finally {
		image.close();
	}
}
