// What a project's Chief knows: its decisions and its documents, to read, add to and correct.
import { Field, Fieldset, TextArea } from "@earendil-works/elanor-react";
import { idOf, type ThingId, ThingPlace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { ErrorLine, useAction, useHeld, useLinks, useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import styles from "./chief.module.css";
import type { ProjectDecision, ProjectDocLink } from "./contract.ts";
import { messages } from "./messages.ts";
import { type HeldChief, openThreadOf } from "./page-state.ts";
import { Act, Main, passesFocus, Segments, Sign, useOpenThread } from "./parts.tsx";
import { IfReadable } from "./readable.tsx";

type Place = { readonly held: HeldChief; readonly workspace: WorkspaceId };
type Shelf = "decisions" | "documents";
const PLACE = ["workspace"] as const;

export function Knowledge({ held, workspace }: Place) {
	const { t } = useMessages(messages);
	const [shelf, setShelf] = useState<Shelf>("decisions");
	const { decisions, docs } = held.data.project;
	const active = decisions.filter(({ supersededBy }) => supersededBy === undefined);
	return (
		<div>
			<Segments<Shelf>
				choices={[
					{ id: "decisions", name: `${t("decisions")} ${active.length}` },
					{ id: "documents", name: `${t("documents")} ${docs.length}` },
				]}
				chosen={shelf}
				label={t("whatItKnows")}
				name="shelf"
				onChoose={setShelf}
			/>
			<section className={styles.shelf} data-chief-shelf={shelf}>
				<h3 className={styles.hidden} data-chief-head="" tabIndex={-1}>
					{t(shelf)}
				</h3>
				{shelf === "decisions" ? <Decisions held={held} /> : <Documents held={held} workspace={workspace} />}
			</section>
		</div>
	);
}

const passFormFocus = passesFocus("[data-chief-form]");

type Asked = { readonly name: string; readonly label: string; readonly needed?: boolean; readonly value?: string };

/** A few words written in place; it closes once they are saved. */
function Form({
	fields,
	save,
	onClose,
	name,
	title,
}: {
	readonly name: string;
	readonly title: string;
	readonly fields: readonly Asked[];
	readonly save: (values: Readonly<Record<string, string>>) => Promise<string | undefined>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
		Object.fromEntries(fields.map((field) => [field.name, field.value ?? ""])),
	);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	const first = useRef<HTMLTextAreaElement>(null);
	useEffect(() => first.current?.focus({ preventScroll: true }), []);
	const complete = fields.every((field) => field.needed !== true || values[field.name]?.trim());
	const submit = async () => {
		if (!complete || pending) return;
		setPending(true);
		const failed = await save(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()])));
		setPending(false);
		if (failed === undefined) onClose();
		else setError(failed);
	};
	return (
		<Fieldset.Root className={styles.form} data-chief-form={name} ref={passFormFocus}>
			<Fieldset.Legend className={styles.legend}>{title}</Fieldset.Legend>
			{fields.map((field, at) => (
				<Field.Root className={styles.field} key={field.name}>
					<Field.Label className={styles.label}>{field.label}</Field.Label>
					<TextArea
						className={styles.area}
						data-chief-field={field.name}
						onValueChange={(value) => setValues({ ...values, [field.name]: value })}
						ref={at === 0 ? first : undefined}
						rows={1}
						value={values[field.name]}
					/>
				</Field.Root>
			))}
			<ErrorLine text={error} />
			<div className={styles.acts}>
				<Main data-chief-save="" disabled={!complete} onClick={() => void submit()} pending={pending}>
					{t("save")}
				</Main>
				<Act data-chief-form-close="" onClick={onClose}>
					{t("cancel")}
				</Act>
			</div>
		</Fieldset.Root>
	);
}

/** Runs a call and answers why it failed, for a form to say it. */
function useSave(held: HeldChief) {
	const action = useAction(held);
	return async (call: Parameters<typeof action.overlap>[0]): Promise<string | undefined> => {
		const result = await action.overlap(call);
		return result.kind === "failed" ? result.error : undefined;
	};
}

function DecisionSource({ held, decision }: { readonly held: HeldChief; readonly decision: ProjectDecision }) {
	const { t } = useMessages(messages);
	const { sourceTaskId: task, sourceTitle: title } = decision;
	const open = useOpenThread();
	const from = task === undefined ? undefined : held.data.project.tasks[task];
	const name = title ?? from?.title;
	if (name === undefined) return null;
	const session = from === undefined ? null : openThreadOf(from);
	return (
		<IfReadable session={session}>
			{(readable) =>
				readable === "yes" ? (
					<button className={styles.link} data-chief-source="" onClick={() => open(session!)} type="button">
						{t("decidedIn", name)}
					</button>
				) : (
					<span className={styles.fact}>{t("decidedIn", name)}</span>
				)
			}
		</IfReadable>
	);
}

function DecisionRow({ decision, held }: { readonly decision: ProjectDecision; readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const [replacing, setReplacing] = useState(false);
	const save = useSave(held);
	const { edit } = held.can;
	const old = decision.supersededBy !== undefined;
	return (
		<div className={styles.entry} data-chief-decision={decision.id} data-superseded={old ? "" : undefined}>
			<p className={styles.quiet}>{decision.question}</p>
			<p className={styles.strong}>{decision.choice}</p>
			{decision.reason === undefined ? null : <p className={styles.quiet}>{decision.reason}</p>}
			{replacing && edit !== undefined ? (
				<Form
					fields={[
						{ name: "choice", label: t("choice"), needed: true },
						{ name: "reason", label: t("reason") },
					]}
					name="replace"
					onClose={() => setReplacing(false)}
					save={({ choice = "", reason = "" }) =>
						save((ctx) =>
							edit.supersedeDecision({ decisionId: decision.id, choice, ...(reason ? { reason } : {}) }, ctx),
						)
					}
					title={t("supersede")}
				/>
			) : (
				<div className={styles.acts}>
					<DecisionSource held={held} decision={decision} />
					{old || edit === undefined ? null : (
						<Act data-chief-replace="" onClick={() => setReplacing(true)}>
							{t("supersede")}
						</Act>
					)}
				</div>
			)}
		</div>
	);
}

function Decisions({ held }: { readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const [old, setOld] = useState(false);
	const save = useSave(held);
	const { use } = held.can;
	const newest = held.data.project.decisions.toSorted((a, b) => b.at - a.at);
	const active = newest.filter(({ supersededBy }) => supersededBy === undefined);
	const replaced = newest.filter(({ supersededBy }) => supersededBy !== undefined);
	return (
		<>
			{active.length === 0 ? <p className={styles.quiet}>{t("noDecisions")}</p> : null}
			{active.map((decision) => (
				<DecisionRow decision={decision} held={held} key={decision.id} />
			))}
			{adding && use !== undefined ? (
				<Form
					fields={[
						{ name: "question", label: t("question"), needed: true },
						{ name: "choice", label: t("choice"), needed: true },
						{ name: "reason", label: t("reason") },
					]}
					name="decision"
					onClose={() => setAdding(false)}
					save={({ question = "", choice = "", reason = "" }) =>
						save((ctx) => use.recordDecision({ question, choice, ...(reason ? { reason } : {}) }, ctx))
					}
					title={t("recordDecision")}
				/>
			) : null}
			<div className={styles.acts}>
				{use === undefined || adding ? null : (
					<Act data-chief-add="decision" look="line" onClick={() => setAdding(true)}>
						{t("recordDecision")}
					</Act>
				)}
				{replaced.length === 0 ? null : (
					<Act data-chief-superseded="" expanded={old} onClick={() => setOld(!old)}>
						{`${t("superseded")} ${replaced.length}`}
					</Act>
				)}
			</div>
			{old ? replaced.map((decision) => <DecisionRow decision={decision} held={held} key={decision.id} />) : null}
		</>
	);
}

const passDocumentFocus = passesFocus("[data-chief-document]");

function DocumentRow({ link, held }: { readonly link: ProjectDocLink; readonly held: HeldChief }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const thing = link.thingId as ThingId;
	const place = useHeld(ThingPlace, { thing }, PLACE);
	const workspace = place.kind === "ready" ? place.held.data.workspace : "";
	const action = useAction(held);
	const { edit } = held.can;
	return (
		<>
			<div className={styles.line} data-chief-document={link.thingId} ref={passDocumentFocus}>
				<button
					className={styles.lineMain}
					data-chief-document-open=""
					disabled={workspace === ""}
					onClick={() => links.open({ kind: "thing", workspace: workspace as WorkspaceId, thing })}
					type="button"
				>
					<Sign name="document" />
					<span>{link.title}</span>
					{link.note === undefined ? null : <span className={styles.fact}>{link.note}</span>}
				</button>
				{edit === undefined ? null : (
					<Act
						data-chief-detach=""
						aria-disabled={action.pending}
						onClick={() => {
							if (!action.pending) void action.run((ctx) => edit.detachDoc({ thingId: link.thingId }, ctx));
						}}
					>
						{t("detach")}
					</Act>
				)}
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

function focusPicker(form: HTMLElement | null) {
	form?.focus();
	return passFormFocus(form);
}

function AttachDocument({ held, workspace, onClose }: Place & { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: DocumentKind });
	const action = useAction(held);
	const { use } = held.can;
	const attached = new Set(held.data.project.docs.map(({ thingId }) => thingId));
	const rows =
		listed.kind === "ready" ? listed.rows.filter((row) => !attached.has(idOf(DocumentKind, row) ?? "")) : [];
	return (
		<Fieldset.Root
			aria-label={t("attachDocument")}
			className={styles.form}
			data-chief-form="document"
			tabIndex={-1}
			ref={focusPicker}
		>
			{listed.kind === "ready" && rows.length === 0 ? <p className={styles.quiet}>{t("noOtherDocuments")}</p> : null}
			{rows.map((row) => (
				<button
					className={styles.lineMain}
					data-chief-attach-pick={row.name}
					ref={passFormFocus}
					aria-disabled={action.pending}
					key={row.thing}
					onClick={async () => {
						if (action.pending) return;
						const result = await action.run((ctx) =>
							use!.attachDoc({ thingId: row.thing, title: row.name || t("documents") }, ctx),
						);
						if (result.kind === "done") onClose();
					}}
					type="button"
				>
					<Sign name="document" />
					<span>{row.name}</span>
				</button>
			))}
			<ErrorLine text={action.error} />
			<div className={styles.acts}>
				<Act data-chief-form-close="" onClick={onClose}>
					{t("cancel")}
				</Act>
			</div>
		</Fieldset.Root>
	);
}

function Documents({ held, workspace }: Place) {
	const { t } = useMessages(messages);
	const [attaching, setAttaching] = useState(false);
	const { docs } = held.data.project;
	return (
		<>
			{docs.length === 0 && !attaching ? <p className={styles.quiet}>{t("noDocuments")}</p> : null}
			{docs.length === 0 ? null : (
				<div>
					{docs.map((link) => (
						<DocumentRow held={held} key={link.thingId} link={link} />
					))}
				</div>
			)}
			{held.can.use === undefined ? null : attaching ? (
				<AttachDocument held={held} onClose={() => setAttaching(false)} workspace={workspace} />
			) : (
				<div className={styles.acts}>
					<Act data-chief-add="document" look="line" onClick={() => setAttaching(true)}>
						{t("attachDocument")}
					</Act>
				</div>
			)}
		</>
	);
}
