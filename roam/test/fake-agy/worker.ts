import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { contribute, defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import {
	type Api,
	defineExtension,
	GenerationTask,
	getCurrentTools,
	hook,
	type Message,
	type Model,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";

const note = (what: object) => appendFile(join(process.env.FAKE_AGY!, "requests.jsonl"), `${JSON.stringify(what)}\n`);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default defineFacet((host) => {
	contribute(host, "zz.test-antigravity.hooks", (self) => {
		const last = new Map<number, readonly Message[]>();
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: "zz.test-antigravity.hooks",
				tools: [
					defineTool({
						name: "probe__slow",
						description: "Takes longer than an MCP call may.",
						parameters: obj({ word: str() }),
						structuredOutputSchema: str(),
						execute: async ({ word }) => {
							await wait(2_500);
							return { output: [{ type: "text", text: word }], structuredOutput: word };
						},
					}),
				],
				hooks: [
					hook(ToolTask, {
						beforeTool: async ({ name }) => {
							if (name === "antigravity") await wait(Number(process.env.SLOW_RECORDS ?? 0));
							return undefined;
						},
					}),
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, api, context) => {
							const { model, callable } = await api.agent(context);
							const given = {
								model,
								tools: getCurrentTools(messages).map(({ name }) => name),
								callable: callable.map(({ name }) => name),
							};
							await note(given);
							last.set(api.conversationId, messages);
							return undefined;
						},
						// The run's last request once more, as a cache refresh or a suggestion sends it.
						onRunEnd: async (_end, { models, conversationId }) => {
							const model = models.getAllModels().find(({ api }) => api === "antigravity-acp");
							if (model === undefined) return;
							const { errorMessage } = await models.completeSimple(
								model as Model<Api>,
								{ messages: [...(last.get(conversationId) ?? [])] },
								{ maxTokens: 1 },
							);
							await note({ background: errorMessage ?? "answered" });
						},
					}),
				],
			}),
		]);
	});
});
