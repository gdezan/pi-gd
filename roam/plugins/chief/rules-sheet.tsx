// How Chief works: the rules every project shares and, over them, the ones a project has of its own.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { ModelPicker } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import type { OverridesChange, ReaderChoice } from "../orchestrate/contract.ts";
import { OverrideRows, orchestrateMessages, useDefaults } from "../orchestrate/contract.web.ts";
import styles from "./chief.module.css";
import type { OwnRules, RulesChange } from "./contract.ts";
import { messages } from "./messages.ts";
import { type HeldChief, type useModels, useShared } from "./page-state.ts";
import {
	APPROVER_WORDS,
	Radios,
	Segments,
	SHIP_WORDS,
	useDesignChoices,
	useShipChoices,
	VARIANTS,
	WHEN_WORDS,
} from "./parts.tsx";
import { rulesOf } from "./rules.ts";
import type { Setup } from "./ticket.tsx";

const THREADS = ["1", "2", "3", "4", "5", "6"] as const;

/** How many values a project has of its own. */
export const ownCount = ({ heavy: _heavy, designRules, ...own }: OwnRules) =>
	Object.keys(own).length + Object.keys(designRules ?? {}).length;

type Scope = "here" | "every";
type Models = ReturnType<typeof useModels>;
type Project = { readonly held: HeldChief; readonly workspace: WorkspaceId; readonly name: string };

/** `project`: the one it is open in, whose own rules it shows too; none in Settings, where only the shared ones are. */
export function RulesSheet({
	project,
	ways,
	models,
}: {
	readonly project?: Project;
	readonly ways?: Setup["ways"];
	readonly models: Models;
}) {
	const { t } = useMessages(messages);
	const { t: tOrchestrate } = useMessages(orchestrateMessages);
	const shared = useShared();
	const defaults = useDefaults();
	const saving = useAction();
	const ships = useShipChoices(ways);
	const { whens, approvers } = useDesignChoices();
	const [scope, setScope] = useState<Scope>("here");
	if (shared === undefined || defaults === undefined) return <p className={styles.quiet}>{t("loading")}</p>;
	// A project without a board is seen through Pi's own, which holds no rules of the project's.
	const own = project?.held.data.lead.used ? project : undefined;
	const here = own !== undefined && scope === "here" ? own : undefined;
	const ownRules = own?.held.data.overview.rules ?? {};
	const sharedOwn = shared.held.data.overview.rules;
	const sharedRules = rulesOf(defaults.data.overrides, sharedOwn);
	const rules = here === undefined ? sharedRules : rulesOf(defaults.data.overrides, sharedOwn, ownRules);
	const target = here?.held ?? shared.held;
	const { edit } = target.can;
	const change =
		edit === undefined
			? undefined
			: (changed: RulesChange) => void saving.overlap((ctx) => edit.setRules(changed, ctx));
	const standing = (mine: boolean, words: string, back: RulesChange) =>
		here === undefined || !mine ? null : (
			<p className={styles.standing} data-chief-only-here="">
				<b>{t("onlyHere")}</b>
				{change === undefined ? null : (
					<button className={styles.link} data-chief-use-shared="" onClick={() => change(back)} type="button">
						{t("useShared", words)}
					</button>
				)}
			</p>
		);
	const row = (
		id: string,
		title: string,
		does: string,
		value: ModelChoice,
		common: ModelChoice,
		mine: boolean,
		changeOf: (model: ModelChoice | null) => RulesChange,
	) => (
		<li data-chief-rule={id} key={id}>
			<span>
				{title}
				<small>{does}</small>
			</span>
			<span className={styles.picked}>
				<ModelPicker
					models={models.offered.kind === "ready" ? models.offered.rows : undefined}
					value={value}
					variant="ghost"
					{...(change === undefined ? {} : { onChange: (model: ModelChoice) => change(changeOf(model)) })}
				/>
			</span>
			{standing(mine, models.nameOf(common), changeOf(null))}
		</li>
	);
	const count = ownCount(ownRules);
	const { edit: editDefaults } = defaults.can;
	// The shared reader and reviewer are Orchestrate's own setting. One still in the rules, from before, would hide it.
	const changeSharedOverrides =
		change === undefined || editDefaults === undefined
			? undefined
			: (changed: OverridesChange) =>
					void saving.overlap(async (ctx) => {
						const hides = Object.keys(changed).filter((kind) => kind in sharedOwn);
						if (hides.length > 0)
							await edit!.setRules(Object.fromEntries(hides.map((kind) => [kind, "shared"])), ctx);
						await editDefaults.setOverrides(changed, ctx);
					});
	const overrideWords = (choice: ReaderChoice) =>
		choice === null
			? tOrchestrate("sameAsSession")
			: "provider" in choice
				? models.nameOf(choice)
				: tOrchestrate("sessionThinking", choice.thinking);
	return (
		<div className={styles.rules} data-chief-rules={here === undefined ? "every" : "here"}>
			{own === undefined ? null : (
				<Segments<Scope>
					choices={[
						{ id: "here", name: t("onlyProject", own.name) },
						{ id: "every", name: t("everyProject") },
					]}
					chosen={scope}
					label={t("changesCountFor")}
					name="scope"
					onChoose={setScope}
				/>
			)}
			<p className={styles.quiet} data-chief-rules-say="">
				{here !== undefined
					? t("ownValues", count, here.name)
					: project !== undefined && own === undefined
						? t("rulesBeforeUse", project.name)
						: t("everyFollows")}
			</p>
			<ErrorLine text={saving.error} />
			{models.offered.kind === "failed" ? <ErrorLine text={models.offered.error} /> : null}

			<h3>{t("finishedWork")}</h3>
			<Radios
				choices={here === undefined ? ships.map(({ refused: _elsewhere, ...choice }) => choice) : ships}
				chosen={rules.ship}
				label={t("finishedWork")}
				name="ship"
				onChoose={change === undefined ? undefined : (ship) => change({ ship })}
			/>
			{standing(ownRules.ship !== undefined, t(SHIP_WORDS[sharedRules.ship][0]), { ship: null })}

			<h3>{t("designWhen")}</h3>
			<Radios
				choices={whens}
				chosen={rules.designRules.when}
				label={t("designWhen")}
				name="design-when"
				onChoose={change === undefined ? undefined : (when) => change({ designRules: { when } })}
			/>
			{standing(ownRules.designRules?.when !== undefined, t(WHEN_WORDS[sharedRules.designRules.when][0]), {
				designRules: { when: null },
			})}

			<h3>{t("designVariants")}</h3>
			<Segments
				choices={VARIANTS.map((id) => ({ id, name: id }))}
				chosen={String(rules.designRules.variants) as (typeof VARIANTS)[number]}
				label={t("designVariants")}
				name="design-variants"
				onChoose={
					change === undefined ? undefined : (variants) => change({ designRules: { variants: Number(variants) } })
				}
			/>
			{standing(ownRules.designRules?.variants !== undefined, String(sharedRules.designRules.variants), {
				designRules: { variants: null },
			})}

			<h3>{t("designApprover")}</h3>
			<Radios
				choices={approvers}
				chosen={rules.designRules.approver}
				label={t("designApprover")}
				name="design-approver"
				onChoose={change === undefined ? undefined : (approver) => change({ designRules: { approver } })}
			/>
			{standing(
				ownRules.designRules?.approver !== undefined,
				t(APPROVER_WORDS[sharedRules.designRules.approver][0]),
				{ designRules: { approver: null } },
			)}

			<h3>{t("models")}</h3>
			<div className={styles.models}>
				<ul className={styles.ruleRows}>
					{row(
						"default",
						t("defaultModel"),
						t("defaultModelDoes"),
						rules.defaultModel,
						sharedRules.defaultModel,
						ownRules.defaultModel !== undefined,
						(defaultModel) => ({ defaultModel }),
					)}
				</ul>
				<OverrideRows
					models={models.offered}
					onChange={here === undefined ? changeSharedOverrides : change}
					overrides={rules}
					sessionModel={rules.defaultModel}
				/>
				{(["worker", "reader", "reviewer"] as const).map((kind) =>
					here === undefined || ownRules[kind] === undefined ? null : (
						<p className={styles.standing} data-chief-only-here={kind} key={kind}>
							<b>{t("onlyHere")}</b>
							{change === undefined ? null : (
								<button
									className={styles.link}
									data-chief-use-shared=""
									onClick={() => change({ [kind]: "shared" })}
									type="button"
								>
									{t("useSharedFor", tOrchestrate(kind), overrideWords(sharedRules[kind]))}
								</button>
							)}
						</p>
					),
				)}
				<ul className={styles.ruleRows}>
					{row(
						"chief",
						t("chiefItself"),
						t("chiefDoes"),
						rules.chiefModel,
						sharedRules.chiefModel,
						ownRules.chiefModel !== undefined,
						(chiefModel) => ({ chiefModel }),
					)}
				</ul>
			</div>
			<h3>{t("threadsAtOnce")}</h3>
			<Segments
				choices={THREADS.map((id) => ({ id, name: id }))}
				chosen={String(rules.threads) as (typeof THREADS)[number]}
				label={t("threadsAtOnce")}
				name="threads"
				onChoose={change === undefined ? undefined : (threads) => change({ threads: Number(threads) })}
			/>
			{standing(ownRules.threads !== undefined, String(sharedRules.threads), { threads: null })}

			<h3>{t("startTickets")}</h3>
			<Segments<"self" | "hand">
				choices={[
					{ id: "self", name: t("startSelf") },
					{ id: "hand", name: t("startHand") },
				]}
				chosen={rules.start}
				label={t("startTickets")}
				name="start"
				onChoose={change === undefined ? undefined : (start) => change({ start })}
			/>
			{standing(ownRules.start !== undefined, t(sharedRules.start === "self" ? "startSelf" : "startHand"), {
				start: null,
			})}
		</div>
	);
}
