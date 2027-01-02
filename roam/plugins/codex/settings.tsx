import { Field, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { idOf, type ThingListRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { builtInKindOf, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useThing,
	useThings,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type CodexKind, connection, messages, type Settings } from "./contract.ts";
import styles from "./settings.module.css";

const OpenAI = builtInKindOf("openai")!;
const Codex = builtInKindOf("openai-codex")!;
const INFO = ["info"] as const;
function useProvider(workspace: WorkspaceId, provider: ProviderId | undefined, kind: typeof OpenAI) {
	const listed = useThings(workspace, { kind });
	const row = listed.kind === "ready" ? listed.rows.find((r) => r.thing === provider) : undefined;
	const login = useThing(kind, workspace, row && idOf(kind, row), INFO);
	return login.kind === "ready" ? login.held.data.info : undefined;
}
export function useOpenAI(workspace: WorkspaceId, provider: ProviderId | undefined) {
	const openai = useProvider(workspace, provider, OpenAI);
	const codex = useProvider(workspace, provider, Codex);
	return openai ?? codex;
}

type Method = NonNullable<ReturnType<typeof connection>>;
type ConnectionProps = {
	workspace: WorkspaceId;
	method: Method;
	rows: readonly ThingListRow[];
	index: number;
	status: "loading" | "unavailable" | "disconnected";
};
function Connection(props: ConnectionProps) {
	const { workspace, method, rows, index, status } = props;
	const { t } = useMessages(messages);
	const kind = method === "codexOAuth" ? Codex : OpenAI;
	const row = rows[index];
	const hold = useThing(kind, workspace, row && idOf(kind, row), INFO);
	const connected = hold.kind === "ready" && connection(hold.held.data.info) === method;
	if (row && !connected) {
		const next = hold.kind === "ready" ? status : hold.kind === "loading" ? "loading" : "unavailable";
		return <Connection {...props} index={index + 1} status={next} />;
	}
	const api = method === "openaiApiKey";
	return (
		<ValueRow
			label={t(api ? "apiKey" : kind === OpenAI ? "openai" : "codex")}
			description={api ? undefined : t(kind === OpenAI ? "chat" : "plus")}
			value={t(connected ? "connected" : status)}
		/>
	);
}
function Providers({ workspace }: { workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const openai = useThings(workspace, { kind: OpenAI });
	const codex = useThings(workspace, { kind: Codex });
	function line(method: Method) {
		const list = method === "codexOAuth" ? codex : openai;
		return (
			<Connection
				workspace={workspace}
				index={0}
				rows={list.kind === "ready" ? list.rows : []}
				method={method}
				status={list.kind === "ready" ? "disconnected" : list.kind === "loading" ? "loading" : "unavailable"}
			/>
		);
	}
	return (
		<div data-codex-providers="">
			<RowHeading>{t("providers")}</RowHeading>
			<RowList>
				{line("openaiOAuth")}
				{line("codexOAuth")}
				{line("openaiApiKey")}
			</RowList>
			<RowNote>{t("needs")}</RowNote>
		</div>
	);
}
const levels = ["low", "medium", "high"] as const;
const verbosity = ["default", ...levels] as const;
const speed = ["default", "priority"] as const;
const options = {
	defaultSpeed: speed,
	defaultVerbosity: verbosity,
	speed: ["inherit", ...speed],
	verbosity: ["inherit", ...verbosity],
	imageAccess: ["subscription", "api"],
	imageApiModel: ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"],
	imageApiQuality: ["auto", ...levels, "xhigh", "max"],
	imageApiComplexity: levels,
	videoBackend: ["auto", "hosted", "local"],
} as const;
type FieldName = keyof typeof options;
export function Choice<K extends FieldName>({
	name,
	value,
	disabled,
	change,
}: {
	name: K;
	value: (typeof options)[K][number];
	disabled: boolean;
	change: (v: (typeof options)[K][number]) => void;
}) {
	const { t } = useMessages(messages);
	const label = t(name as FieldName);
	return (
		<div className={styles.choice} data-codex-field={name}>
			<span data-selectable="">{label}</span>
			<SegmentedControl.Root
				aria-label={label}
				density="compact"
				disabled={disabled}
				value={[value]}
				onValueChange={([next]) => {
					if (next) change(next);
				}}
			>
				{options[name].map((v) => (
					<SegmentedControl.Item key={v} value={v} data-codex-option={v}>
						{t(
							v === "default" && (name === "speed" || name === "defaultSpeed")
								? "off"
								: v === "auto" && name === "videoBackend"
									? "automatic"
									: v,
						)}
					</SegmentedControl.Item>
				))}
			</SegmentedControl.Root>
		</div>
	);
}
export const READ = ["settings"] as const;
export function CodexSettings({ held, workspace, readOnly }: ThingSettingsProps<typeof CodexKind, typeof READ>) {
	const { t } = useMessages(messages);
	const { settings } = held.data;
	const edit = readOnly ? undefined : held.can.configure;
	const action = useAction(held);
	const [draft, setDraft] = useState<string>();
	const save = (patch: Partial<Settings>) => action.overlap((ctx) => edit!.setFields(patch, ctx));
	const commit = async () => {
		if (draft === undefined || !edit) return;
		const result = await save({ mediaDir: draft });
		if (result.kind === "done") setDraft((now) => (now === draft ? undefined : now));
	};
	const choice = (name: Exclude<keyof Settings, "mediaDir">) => (
		<Choice name={name} disabled={!edit} value={settings[name]} change={(value) => void save({ [name]: value })} />
	);
	return (
		<div className={styles.settings} data-selectable="">
			<Providers workspace={workspace} />
			<div>
				<RowHeading>{t("requests")}</RowHeading>
				{choice("defaultSpeed")}
				{choice("defaultVerbosity")}
				<RowNote>{t("quota")}</RowNote>
			</div>
			<div>
				<RowHeading>{t("images")}</RowHeading>
				{choice("imageAccess")}
				{settings.imageAccess === "api" && (
					<>
						{choice("imageApiModel")}
						{choice("imageApiQuality")}
						{choice("imageApiComplexity")}
					</>
				)}
				<RowNote>{t("billingNote")}</RowNote>
			</div>
			<div>
				<RowHeading>{t("inspection")}</RowHeading>
				{choice("videoBackend")}
				<RowNote>{t("decoderNote")}</RowNote>
			</div>
			<Field.Root className={styles.folder}>
				<Field.Label>{t("mediaDir")}</Field.Label>
				<Input
					data-codex-folder=""
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					disabled={!edit}
					value={draft ?? settings.mediaDir}
					onValueChange={setDraft}
					onBlur={() => void commit()}
					onKeyDown={(e) => {
						if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
					}}
				/>
				<Field.Description>{t("folderNote")}</Field.Description>
			</Field.Root>
			{action.error && <ErrorLine text={action.error} />}
		</div>
	);
}
