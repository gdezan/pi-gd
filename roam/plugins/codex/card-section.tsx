import { plugin } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	CheckRow,
	ErrorLine,
	RowList,
	SmartToyIcon,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { CardSection, CardSections as Sections } from "../gd-ui/contract.web.ts";
import { ASTRA, type Change, ConversationCodex, matches, messages, supported } from "./contract.ts";
import { Choice, useOpenAI } from "./settings.tsx";
export const CardSections: typeof Sections = plugin("gdezan.gd-ui").registry("card-sections", { version: 1 });
export const CodexSection: CardSection["component"] = ({ session, Section }) => {
	const { t } = useMessages(messages);
	const main = useMainConversation(session);
	const where = main.kind === "ready" ? { session, conversation: main.main } : undefined;
	const choice = useHeld(ConversationChoice, where, ["model"]);
	const model = choice.kind === "ready" ? choice.held.data.model : null;
	const provider = useOpenAI(session, model?.provider);
	const hold = useHeld(ConversationCodex, provider ? where : undefined, ["config"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	if (!provider || !held || !model) return null;
	const edit = held.can.configure;
	const change = (patch: Change) => void action.overlap((ctx) => edit!.change(patch, ctx));
	const { speed, verbosity, persistent } = held.data.config;
	const eligible = model.model === ASTRA && supported(provider);
	const on = eligible && matches(persistent, model);
	const facts = [
		speed && t(speed === "priority" ? "priority" : "fastOff"),
		verbosity && t("verbosityFact", t(verbosity)),
		on && t("persistent"),
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<Section icon={<SmartToyIcon />} lead={t("title")} facts={facts || t("defaults")}>
			<Choice
				name="speed"
				value={speed ?? "inherit"}
				disabled={!edit}
				change={(speed) => change({ speed: speed === "inherit" ? null : speed })}
			/>
			<Choice
				name="verbosity"
				value={verbosity ?? "inherit"}
				disabled={!edit}
				change={(verbosity) => change({ verbosity: verbosity === "inherit" ? null : verbosity })}
			/>
			{eligible && (
				<RowList>
					<CheckRow
						label={t("persistent")}
						data={{ "data-codex-persistent": "" }}
						checked={on}
						onChange={edit ? (persistent) => change({ persistent }) : undefined}
					/>
				</RowList>
			)}
			<ErrorLine text={action.error} />
		</Section>
	);
};
