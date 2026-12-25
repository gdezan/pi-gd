// What Settings does to the place itself: its name and Manage, what it inherits, and Share.
import { Button } from "@earendil-works/elanor-react";
import { compareNames, type ManagedRow, type OpensWith, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type Action,
	ActionRow,
	Apps,
	ArchiveIcon,
	ConfirmSheet,
	DeleteIcon,
	ErrorLine,
	LockIcon,
	MoveDialog,
	PickRow,
	RowList,
	RowNote,
	Share,
	SwitchRow,
	useAction,
	useKindIcon,
	useLinks,
	useLocate,
	useMessages,
	useMessageText,
	useNames,
	useRegistry,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useOpensWith, useViewChoices } from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import { messages } from "../messages.ts";
import styles from "./screen.module.css";

const INFO = ["info"] as const;
const NO_READ = [] as const;
const SETTINGS = { kind: "settings" } as const;

/** What a place offers of Manage to this reader, with what each row needs. */
export function useManage(workspace: WorkspaceId, offered: ReadonlySet<string>) {
	const held = useWorkspace(workspace, INFO);
	const ready = held.kind === "ready" ? held.held : undefined;
	const info = ready?.data.info;
	const present = info?.present === true ? info : undefined;
	const parent = useWorkspace(present?.parent ?? undefined, NO_READ);
	const move = parent.kind === "ready" ? parent.held.can.move : undefined;
	const inner = present && present.parent !== null;
	const rename = ready?.can.rename;
	const hide = ready?.can.hide;
	return {
		ready,
		info: present,
		// The root's stored name is no one's to read, so no one renames it here.
		renames: inner ? rename : undefined,
		opens: offered.has("opensWith") ? rename : undefined,
		// A move changes who gets the place: only who may share it moves it.
		moves: inner && move && ready?.can.share !== undefined && offered.has("move"),
		archives: inner && offered.has("archive") ? move : undefined,
		deletes: inner && offered.has("delete") ? move : undefined,
		inherits: inner && offered.has("inheritThings") ? hide : undefined,
	};
}

export function Manage({
	workspace,
	offered,
}: {
	readonly workspace: WorkspaceId;
	readonly offered: ReadonlySet<string>;
}) {
	const { t } = useMessages(messages);
	const names = useNames();
	const manage = useManage(workspace, offered);
	const { info, renames, moves, archives, deletes, inherits } = manage;
	const action = useAction(manage.ready);
	// Archive is the parent's call: its own action on that object, so a call out keeps the parent held.
	const archiving = useAction(archives);
	const links = useLinks();
	const [asking, setAsking] = useState<"move" | "delete">();
	const [draft, setDraft] = useState<string>();
	const located = useLocate({ kind: "workspace", workspace });
	const above = located.kind === "ready" ? located.path.at(-2) : undefined;
	if (info === undefined) return null;
	const name = names.place(info.kind, info.name);
	const commit = () => {
		const next = draft?.trim();
		setDraft(undefined);
		if (renames && next && next !== name) action.run((ctx) => renames.setName({ name: next }, ctx));
	};
	return (
		<>
			<div className={styles.card} data-gd-settings-manage="">
				<RowList>
					{renames ? (
						draft === undefined ? (
							<ValueRow
								data={{ "data-gd-settings-place-name": "" }}
								label={t("screenName")}
								onChoose={() => setDraft(name)}
								value={name}
							/>
						) : (
							<li className={styles.renameRow}>
								<input
									aria-label={t("screenName")}
									// biome-ignore lint/a11y/noAutofocus: the person's own press opened the field.
									autoFocus
									className={styles.rename}
									data-gd-settings-rename=""
									onBlur={commit}
									onChange={(event) => setDraft(event.target.value)}
									onFocus={(event) => event.target.select()}
									onKeyDown={(event) => {
										if (event.key === "Enter") commit();
										if (event.key === "Escape") {
											event.stopPropagation();
											setDraft(undefined);
										}
									}}
									value={draft}
								/>
							</li>
						)
					) : null}
					<OpensWithRow action={action} manage={manage} offered={offered} workspace={workspace} />
					{inherits ? (
						<SwitchRow
							checked={info.showsThings}
							data={{ "data-gd-settings-shows-things": "" }}
							description={
								info.showsThings || above === undefined
									? undefined
									: t("screenShowsThingsLine", names.place(above.kind, above.name))
							}
							disabled={action.pending}
							label={t("screenShowsThings")}
							onChange={(shown) => action.run((ctx) => inherits.setShowsThings({ shown }, ctx))}
						/>
					) : null}
					{moves ? (
						<ActionRow
							data={{ "data-gd-settings-place-move": "" }}
							label={t("screenMove")}
							onChoose={() => setAsking("move")}
							plain
						/>
					) : null}
					{archives ? (
						<ActionRow
							danger
							data={{ "data-gd-settings-place-archive": "" }}
							disabled={archiving.pending}
							Icon={ArchiveIcon}
							label={t("screenArchive")}
							onChoose={() =>
								archiving.run((ctx) => archives.archiveWorkspace({ workspace, archived: true }, ctx))
							}
						/>
					) : null}
					{deletes ? (
						<ActionRow
							danger
							data={{ "data-gd-settings-place-delete": "" }}
							Icon={DeleteIcon}
							label={t("screenDelete")}
							onChoose={() => setAsking("delete")}
						/>
					) : null}
				</RowList>
			</div>
			<ErrorLine text={action.error} />
			<ErrorLine text={archiving.error} />
			{asking === "move" && info.parent !== null ? (
				<MoveDialog
					kind={info.kind}
					moving="workspace"
					onClose={() => setAsking(undefined)}
					parent={info.parent}
					workspace={workspace}
				/>
			) : null}
			{asking === "delete" && deletes && info.parent !== null ? (
				<ConfirmSheet
					act={t("screenDeleteAct")}
					data={{ "data-gd-settings-confirm-delete": "" }}
					onClose={() => setAsking(undefined)}
					onConfirm={async (ctx) => {
						await deletes.removeWorkspace({ workspace }, ctx);
						if (ctx.abortSignal?.aborted !== true)
							links.open({ kind: "workspace", workspace: info.parent! }, SETTINGS);
					}}
					text={t("screenDeletePlaceText")}
					title={t("screenDeleteTitle", info.name)}
				/>
			) : null}
		</>
	);
}

/** The place's Opens with: its own views and the apps that show places. */
function OpensWithRow({
	workspace,
	offered,
	manage,
	action,
}: {
	readonly workspace: WorkspaceId;
	readonly offered: ReadonlySet<string>;
	readonly manage: ReturnType<typeof useManage>;
	readonly action: Action;
}) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const views = useViewChoices({ kind: "workspace", workspace }, "page");
	const apps = useRegistry(Apps);
	const above = useOpensWith(workspace);
	const now: OpensWith = manage.info?.opensWith ?? null;
	if (!offered.has("opensWith") || manage.info === undefined) return null;
	const choices: { value: string; label: string; opensWith: OpensWith }[] = [
		...(views ?? []).flatMap((choice) =>
			choice.kind === "view"
				? [
						{
							value: `view ${choice.view}`,
							label: text(choice.title),
							opensWith: { kind: "view" as const, view: choice.view },
						},
					]
				: [],
		),
		...[...(apps?.byId.values() ?? [])]
			.filter(({ value: app }) => app.listed || (now?.kind === "app" && now.app === app.id))
			.map(({ value: app }) => ({
				value: `app ${app.id}`,
				label: text(app.title),
				opensWith: { kind: "app" as const, app: app.id },
			})),
	];
	if (choices.length === 0) return null;
	const rename = manage.opens;
	const fallback = above === undefined ? t("screenDefaultView") : t("screenInherited", text(above.title));
	const value = now === null ? "" : now.kind === "view" ? `view ${now.view}` : `app ${now.app}`;
	return (
		<PickRow
			data={{ "data-gd-settings-opens-with": "" }}
			label={t("screenOpensWith")}
			onPick={
				rename &&
				((picked) =>
					void action.overlap((ctx) =>
						rename.setOpensWith(
							{ opensWith: choices.find((choice) => choice.value === picked)?.opensWith ?? null },
							ctx,
						),
					))
			}
			options={[{ value: "", label: fallback }, ...choices]}
			value={value}
		/>
	);
}

/** The things from above turned off here, each with the way to have it back. */
export function Disabled({
	workspace,
	rows,
}: {
	readonly workspace: WorkspaceId;
	readonly rows: readonly ManagedRow[];
}) {
	const { t } = useMessages(messages);
	const names = useNames();
	const icon = useKindIcon();
	const held = useWorkspace(workspace, NO_READ);
	const ready = held.kind === "ready" ? held.held : undefined;
	const hide = ready?.can.hide;
	const action = useAction(ready);
	const located = useLocate({ kind: "workspace", workspace });
	const path = located.kind === "ready" ? located.path : [];
	if (rows.length === 0) return <RowNote>{t("screenNothingDisabled")}</RowNote>;
	return (
		<>
			<div className={styles.card}>
				<RowList data={{ "data-gd-settings-disabled": "" }}>
					{[...rows].sort(compareNames).map((row) => {
						const name = names.thing(row.kind, row.name);
						const step = path.find((each) => each.workspace === row.from);
						const source = step === undefined ? undefined : t("screenFrom", names.place(step.kind, step.name));
						return (
							<ValueRow
								control={
									hide === undefined || !row.places ? undefined : (
										<Button
											aria-label={t("screenEnableNamed", name)}
											className={styles.quietButton}
											data-gd-settings-enable={row.thing}
											density="compact"
											disabled={action.pending}
											hierarchy="tertiary"
											onClick={() =>
												action.run((ctx) => hide.hideThing({ thing: row.thing, shown: true }, ctx))
											}
										>
											{t("screenEnable")}
										</Button>
									)
								}
								description={source}
								Icon={icon(row.kind)}
								key={row.thing}
								label={name}
							/>
						);
					})}
				</RowList>
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

export function SharePage({ workspace, top }: { readonly workspace: WorkspaceId; readonly top: boolean }) {
	const { t } = useMessages(messages);
	return (
		<>
			<Share workspace={workspace} />
			{top ? (
				<RowNote data={{ "data-gd-settings-top-fixed": "" }} Icon={LockIcon}>
					{t("screenTopFixed")}
				</RowNote>
			) : null}
		</>
	);
}
