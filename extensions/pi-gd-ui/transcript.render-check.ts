import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, ExtensionEvent } from "@earendil-works/pi-coding-agent";

// Run with Node's type stripping. An optional first argument selects the installed Pi package.
const { registerTranscript } = await import("./transcript.ts");
assert.equal(typeof registerTranscript, "function", "missing registerTranscript export");
const root = process.argv[2]
  ? resolve(process.argv[2])
  : dirname(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))));
const load = (path: string) => import(pathToFileURL(join(root, "dist", path)).href);
const { Container, Text, setKeybindings, visibleWidth } = await import(
  pathToFileURL(join(root, "../pi-tui/dist/index.js")).href
);
const { KeybindingsManager } = await load("core/keybindings.js");
const { initTheme } = await load("modes/interactive/theme/theme.js");
const { ToolExecutionComponent } = await load("modes/interactive/components/tool-execution.js");
const { InteractiveMode } = await load("modes/interactive/interactive-mode.js");
const { createReadToolDefinition } = await load("core/tools/read.js");
const { createEditToolDefinition } = await load("core/tools/edit.js");
const { createExtensionRuntime, loadExtensionFromFactory } = await load(
  "core/extensions/loader.js",
);
const { ExtensionRunner } = await load("core/extensions/runner.js");
const { createEventBus } = await load("core/event-bus.js");
const { SessionManager } = await load("core/session-manager.js");
setKeybindings(new KeybindingsManager());
initTheme("dark");

const cwd = process.cwd();
const WIDTH = 80;
const plain = (lines: string[]) => lines.map((line) => stripVTControlCharacters(line).trim());
const nonblank = (lines: string[]) => plain(lines).filter(Boolean);
const text = (value: string) => ({ type: "text" as const, text: value });
const image = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=",
};
const read = (
  id: string,
  content = [text(`output-${id}`)] as (ReturnType<typeof text> | typeof image)[],
  path = `${id}.txt`,
) => ({
  id,
  name: "read",
  args: { path },
  content,
  isError: false,
});
const failedSearch = {
  id: "search",
  name: "ffgrep",
  args: { pattern: "missing" },
  content: [text("search failed: permission denied")],
  isError: true,
};
const edit = {
  id: "edit",
  name: "edit",
  args: {
    path: "changed.txt",
    oldText: "old",
    newText: "new",
    edits: [{ oldText: "old", newText: "new" }],
  },
  content: [text("Successfully replaced text in changed.txt.")],
  isError: false,
};
type Fixture = ReturnType<typeof read> | typeof failedSearch | typeof edit;
const call = (f: Fixture) => ({ type: "toolCall", id: f.id, name: f.name, arguments: f.args });
const assistant = (content: unknown[]) => ({
  role: "assistant",
  content,
  timestamp: Date.now(),
  stopReason: "toolUse",
  api: "openai-completions",
  provider: "fixture",
  model: "fixture",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});
const resultMessage = (f: Fixture) => ({
  role: "toolResult",
  toolCallId: f.id,
  toolName: f.name,
  content: f.content,
  isError: f.isError,
  timestamp: Date.now(),
});

async function harness(enabled: boolean, history: unknown[] = []) {
  const sessionManager = SessionManager.inMemory(cwd);
  for (const message of history) sessionManager.appendMessage(message);
  const runtime = createExtensionRuntime();
  const eventBus = createEventBus();
  const extension = await loadExtensionFromFactory(
    async (pi: ExtensionAPI) => {
      if (enabled) await registerTranscript(pi);
    },
    cwd,
    eventBus,
    runtime,
  );
  const runner = new ExtensionRunner([extension], runtime, cwd, sessionManager, undefined);
  const errors: unknown[] = [];
  runner.onError((error: unknown) => errors.push(error));
  runner.setUIContext({ notify() {}, setStatus() {}, setWidget() {} }, "tui");
  const definitions = new Map([
    ["read", createReadToolDefinition(cwd)],
    ["edit", createEditToolDefinition(cwd)],
    [
      "ffgrep",
      {
        name: "ffgrep",
        renderCall: (args: { pattern: string }) => new Text(`Search ${args.pattern}`, 0, 0),
        renderResult: (result: { content: { text: string }[] }) =>
          new Text(result.content.map((c) => c.text).join("\n"), 0, 0),
      },
    ],
  ]);
  const mode = {
    session: {
      extensionRunner: runner,
      getToolDefinition: (name: string) => definitions.get(name),
    },
    chatContainer: new Container(),
    loadedResourcesContainer: new Container(),
    pendingMessagesContainer: new Container(),
    toolOutputExpanded: false,
    showStatus() {},
  };
  const rows = new Map<string, InstanceType<typeof ToolExecutionComponent>>();
  const ui = { requestRender() {} };
  const emit = async (event: ExtensionEvent) => {
    if (event.type === "message_end") await runner.emitMessageEnd(event);
    else await runner.emit(event);
    assert.deepEqual(errors, [], `extension error during ${event.type}`);
  };
  const add = (f: Fixture) => {
    const definition = InteractiveMode.prototype.getRegisteredToolDefinition.call(mode, f.name);
    const row = new ToolExecutionComponent(
      f.name,
      f.id,
      f.args,
      { showImages: false, outputPad: 1 },
      definition,
      ui,
      cwd,
    );
    rows.set(f.id, row);
    mode.chatContainer.addChild(row);
    row.setArgsComplete();
    return row;
  };
  const finish = (f: Fixture) =>
    rows.get(f.id)!.updateResult({ content: f.content, isError: f.isError, durationMs: 12 }, false);
  const message = async (value: any) => {
    await emit({ type: "message_start", message: value });
    await emit({ type: "message_end", message: value });
    return sessionManager.appendMessage(value);
  };
  await emit({ type: "session_start", reason: history.length ? "resume" : "startup" });
  return {
    add,
    finish,
    rows,
    async batch(
      fixtures: Fixture[],
      options: {
        continued?: boolean;
        continues?: boolean;
        prose?: string;
        whileRunning?: () => void;
      } = {},
    ) {
      if (!options.continued) await emit({ type: "agent_start" });
      const turnIndex = options.continued ? 1 : 0;
      await emit({ type: "turn_start", turnIndex, timestamp: Date.now() });
      const msg = assistant([
        ...(options.prose ? [text(options.prose)] : []),
        ...fixtures.map(call),
      ]);
      const messageEntryId = await message(msg);
      if (options.prose) mode.chatContainer.addChild(new Text(options.prose, 0, 0));
      fixtures.forEach(add);
      for (const f of fixtures) {
        await emit({
          type: "tool_execution_start",
          toolCallId: f.id,
          toolName: f.name,
          args: f.args,
        });
        rows.get(f.id)!.markExecutionStarted();
      }
      options.whileRunning?.();
      for (const f of [...fixtures].reverse()) {
        await emit({
          type: "tool_execution_end",
          toolCallId: f.id,
          toolName: f.name,
          result: { content: f.content },
          isError: f.isError,
          durationMs: 12,
        });
        finish(f);
      }
      const toolResults = fixtures.map(resultMessage);
      const toolResultEntryIds = [];
      for (const result of toolResults) toolResultEntryIds.push(await message(result));
      await emit({
        type: "turn_end",
        turnIndex,
        message: msg,
        toolResults,
        messageEntryId,
        toolResultEntryIds,
        entries: [],
        continue: false,
        context: { canContinue: true },
        outcome: "completed",
      } as ExtensionEvent);
      if (!options.continues)
        await emit({ type: "agent_end", messages: [msg, ...toolResults] } as ExtensionEvent);
    },
    render(width = WIDTH): string[] {
      const lines = mode.chatContainer.render(width);
      for (const line of lines)
        assert.ok(visibleWidth(line) <= width, `row exceeds ${width} cells`);
      return lines;
    },
    expand(expanded: boolean) {
      InteractiveMode.prototype.setToolsExpanded.call(mode, expanded);
    },
  };
}

let failures = 0;
async function check(name: string, run: () => Promise<void>) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${name}:`, error);
  }
}

await check("parallel reads fold into one summary and expand into a tree", async () => {
  const fixtures = [read("alpha"), read("beta"), read("gamma")];
  const grouped = await harness(true);
  await grouped.batch(fixtures, {
    whileRunning() {
      const lines = nonblank(grouped.render());
      assert.match(lines[0], /^● Reading 3 files…/, "running summary");
      assert.match(lines[1], /^└ Read \w+\.txt$/, "running summary names the active call");
    },
  });
  const folded = grouped.render();
  assert.deepEqual(nonblank(folded), ["Read 3 files"], "one quiet summary row");
  assert.ok(folded.length <= 2, "hidden calls leave no blank rows (Pi adds one leading spacer)");
  for (const width of [40, 80, 120]) {
    grouped.expand(true);
    const tree = nonblank(grouped.render(width));
    assert.equal(tree[0], "● Read 3 files");
    for (const f of fixtures) {
      assert.ok(
        tree.some((line) => line.includes(`● Read ${f.id}.txt`)),
        `${f.id} branch`,
      );
      assert.ok(tree.join("\n").includes(`output-${f.id}`), `${f.id} output`);
    }
    grouped.expand(false);
    if (width === WIDTH) assert.deepEqual(grouped.render(width), folded, "recollapse");
  }
});

await check("a failed search marks its group, while prose and edits keep their rows", async () => {
  const grouped = await harness(true);
  await grouped.batch([read("before-a"), read("before-b"), failedSearch], { continues: true });
  await grouped.batch([edit], { continued: true, prose: "Now change the file." });
  const lines = nonblank(grouped.render(100));
  assert.equal(lines[0], "● Read 2 files, searched 1 pattern · 1 failed");
  assert.equal(lines[1], '└ Search "missing" — search failed: permission denied');
  assert.equal(lines[2], "Now change the file.");
  assert.match(lines[3], /^● Update changed\.txt$/);
  grouped.expand(true);
  const tree = nonblank(grouped.render(100)).join("\n");
  assert.ok(tree.includes('Search "missing"'), "expanded tree names the failed search");
  assert.ok(tree.includes("search failed: permission denied"), "expanded tree shows the error");
});

await check("assistant prose separates otherwise adjacent groups", async () => {
  const grouped = await harness(true);
  await grouped.batch([read("prose-before-a"), read("prose-before-b")], { continues: true });
  await grouped.batch([read("prose-after-a"), read("prose-after-b")], {
    continued: true,
    prose: "I will inspect another folder.",
  });
  assert.deepEqual(nonblank(grouped.render()), [
    "Read 2 files",
    "I will inspect another folder.",
    "Read 2 files",
  ]);
});

await check("resume groups completed calls and keeps an interrupted call visible", async () => {
  const fixtures = [read("saved-a"), read("saved-b"), read("pending")];
  const history = [
    assistant(fixtures.slice(0, 2).map(call)),
    ...fixtures.slice(0, 2).map(resultMessage),
    assistant([call(fixtures[2])]),
  ];
  const grouped = await harness(true, history);
  fixtures.forEach(grouped.add);
  fixtures.slice(0, 2).forEach(grouped.finish);
  assert.deepEqual(nonblank(grouped.render()), ["Read 2 files", "Read pending.txt"]);
});

await check("an image read keeps its own row between groups", async () => {
  const pict = read("picture", [text("image output"), image], "picture.png");
  const fixtures = [read("left-a"), read("left-b"), pict, read("right-a"), read("right-b")];
  const grouped = await harness(true);
  await grouped.batch(fixtures);
  assert.deepEqual(nonblank(grouped.render()), [
    "Read 2 files",
    "Read picture.png",
    "Read 2 files",
  ]);
});

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
