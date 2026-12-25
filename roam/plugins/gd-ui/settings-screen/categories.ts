// Where each kind of thing sits in Settings. A kind this map doesn't know goes by the interface it implements, else
// under More with its own title and icon. `words` are what a search finds it by, beside its title.

export const CATEGORIES = ["appearance", "sessions", "models", "prompt", "tools", "system", "people", "more"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_WORDS = {
	appearance: "screenAppearance",
	sessions: "screenSessions",
	models: "screenModels",
	prompt: "screenPrompt",
	tools: "screenTools",
	system: "screenSystem",
	people: "screenPeople",
	more: "screenMore",
} as const satisfies Record<Category, string>;

type Known = readonly [category: Category, words?: string];

const KINDS: Readonly<Record<string, Known>> = {
	"gdezan.gd-ui.look": ["appearance", "look theme text size sidebar header message box conversation command menu"],
	"pi.sessions.agent": ["sessions", "model thinking agent"],
	"pi.sessions.defaults": ["sessions", "new session model folder location private shared opens with"],
	"gdezan.text-generator.settings": ["sessions", "name title rename suggestion small model"],
	"gdezan.git.commits": ["sessions", "git push pull request branch commit message"],
	"gdezan.git.worktrees": ["sessions", "git worktree branch cleanup new session folder"],
	"gdezan.orchestrate.mode": ["sessions", "subagents roles orchestration delegate"],
	"gdezan.compaction.settings": ["sessions", "summarize context window compaction"],
	"gdezan.favorite-models.favorites": ["models", "star picker favorite"],
	"gdezan.provider-usage.usage": ["models", "limit quota cost spend usage"],
	"gdezan.antigravity.models": ["models", "gemini google sign in"],
	"pi.prompt.instructions": ["prompt", "system prompt rules"],
	"pi.prompt.agents-files": ["prompt", "agents.md claude.md rules context"],
	"pi.prompt.skills": ["prompt", "skill.md"],
	"pi.prompt.templates": ["prompt", "slash command template"],
	"pi.tools.coding": ["tools", "read write edit bash"],
	"pi.harness.codemode": ["tools", "scripts javascript code mode"],
	"pi.harness.places": ["tools", "workspaces things"],
	"pi.terminals.tools": ["tools", "terminal tmux shell"],
	"pi.subagents.tools": ["tools", "subagent spawn"],
	"pi.agent-to-agent.messages": ["tools", "agents message"],
	"pi.context.tools": ["tools", "history search compaction"],
	"pi.control.tools": ["tools", "plugins install"],
	"pi.docs.tools": ["tools", "documentation"],
	"pi.model-tools.tools": ["tools", "image picture"],
	"pi.vcs.tools": ["tools", "review diff comments"],
	"pi.ports.forwards": ["tools", "port forward preview dev server"],
	"gdezan.web-search.settings": ["tools", "internet online fetch page browse"],
	"pi.mcp.server": ["tools", "mcp server model context protocol"],
	"pi.mcp.files": ["tools", "mcp.json servers"],
	"pi.environments.this-device": ["system", "machine computer terminal"],
	"pi.ssh.host": ["system", "machine ssh host"],
	"gdezan.gd-ui.folders": ["system", "clone repository folder"],
	"pi.public-address.address": ["system", "host name domain remote access phone"],
	"pi.radius.account": ["system", "account billing remote sign in"],
	"pi.radius.machine": ["system", "machine radius"],
	"pi.secrets.file": ["system", "secrets credentials keys vault password"],
	"pi.backup.backup": ["system", "restore copy save backup"],
};

const INTERFACES: Readonly<Record<string, Known>> = {
	"pi.providers.model-provider": ["models", "sign in api key subscription login models account"],
	"pi.harness.agent-tools": ["tools", "tools agents"],
	"pi.environments.machine": ["system", "machine"],
};

export const categoryOf = (kind: string, implemented: string | undefined): Known =>
	KINDS[kind] ?? INTERFACES[implemented ?? ""] ?? ["more"];
