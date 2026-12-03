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
) => ({
  id,
  name: "read",
  args: { path: `${id}.txt` },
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
    (pi: ExtensionAPI) => {
      if (enabled) registerTranscript(pi);
    },
    cwd,
    eventBus,
    runtime,
  );
  const runner = new ExtensionRunner([extension], runtime, cwd, sessionManager, undefined);
  const errors: unknown[] = [];
  runner.onError((error: unknown) => errors.push(error));
  runner.setUIContext({ notify() {}, setStatus() {} }, "tui");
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

await check("parallel reads collapse and expand to the original native render", async () => {
  const fixtures = [read("alpha"), read("beta"), read("gamma")];
  const native = await harness(false);
  const grouped = await harness(true);
  await native.batch(fixtures);
  await grouped.batch(fixtures, {
    whileRunning() {
      const [summary] = nonblank(grouped.render());
      assert.match(summary, /3 running/);
      assert.match(summary, /alpha\.txt/);
    },
  });
  const folded = grouped.render();
  assert.equal(nonblank(folded).length, 1, "one visible summary row for three completed reads");
  assert.ok(
    folded.length <= 2,
    "hidden calls must not leave blank rows (Pi may add one leading spacer)",
  );
  assert.ok(/\b3\b/.test(nonblank(folded)[0]), "summary must count all three reads");
  for (const width of [40, 80, 120]) {
    native.expand(true);
    grouped.expand(true);
    assert.deepEqual(
      grouped.render(width),
      native.render(width),
      "expanded rows must restore native ANSI rendering",
    );
    for (const f of fixtures)
      assert.ok(
        nonblank(grouped.render(width)).join("\n").includes(`output-${f.id}`),
        "expanded read output must be visible",
      );
    grouped.expand(false);
    if (width === WIDTH)
      assert.deepEqual(grouped.render(width), folded, "recollapse must restore the summary");
  }
});

await check("folded search exposes the failure, while prose and edit remain visible", async () => {
  const first = [read("before-a"), read("before-b"), failedSearch];
  const second = [read("after-a"), read("after-b"), edit];
  const grouped = await harness(true);
  const native = await harness(false);
  for (const h of [grouped, native]) {
    await h.batch(first, { continues: true });
    await h.batch(second, { continued: true, prose: "Now change the file." });
  }
  assert.deepEqual(
    grouped.rows.get(edit.id)!.render(WIDTH),
    native.rows.get(edit.id)!.render(WIDTH),
    "edit must retain native rendering",
  );
  const rendered = nonblank(grouped.render()).join("\n");
  assert.ok(/\b1\s+failed\b/i.test(rendered), "summary must report the failed call count");
  assert.ok(rendered.includes("missing"), "summary must identify the failed search");
  assert.ok(
    nonblank(grouped.render(120)).join("\n").includes("search failed: permission denied"),
    "summary must expose the failure reason when it fits",
  );
  assert.ok(rendered.includes("Now change the file."));
  assert.ok(rendered.includes("changed.txt"));
  assert.ok(
    grouped.render().length < native.render().length,
    "text groups should still fold around these boundaries",
  );
  grouped.expand(true);
  native.expand(true);
  assert.deepEqual(grouped.render(), native.render());
});

await check("assistant prose separates otherwise adjacent exploration groups", async () => {
  const first = [read("prose-before-a"), read("prose-before-b")];
  const second = [read("prose-after-a"), read("prose-after-b")];
  const grouped = await harness(true);
  await grouped.batch(first, { continues: true });
  await grouped.batch(second, { continued: true, prose: "I will inspect another folder." });
  const lines = nonblank(grouped.render());
  assert.equal(lines.length, 3, "two summary rows with prose between them");
  assert.equal(lines[1], "I will inspect another folder.");
  assert.ok(
    /\b2\b/.test(lines[0]) && /\b2\b/.test(lines[2]),
    "each summary counts only its own group",
  );
});

await check("resume restores completed reads but does not hide an incomplete call", async () => {
  const fixtures = [read("saved-a"), read("saved-b"), read("pending")];
  const history = [
    assistant(fixtures.slice(0, 2).map(call)),
    ...fixtures.slice(0, 2).map(resultMessage),
    assistant([call(fixtures[2])]),
  ];
  const grouped = await harness(true, history);
  const native = await harness(false, history);
  for (const h of [grouped, native]) {
    fixtures.forEach(h.add);
    fixtures.slice(0, 2).forEach(h.finish);
  }
  assert.deepEqual(
    grouped.rows.get("pending")!.render(WIDTH),
    native.rows.get("pending")!.render(WIDTH),
    "unfinished call must remain visible",
  );
  assert.equal(
    nonblank(fixtures.slice(0, 2).flatMap((f) => grouped.rows.get(f.id)!.render(WIDTH))).length,
    1,
    "completed historical reads should fold",
  );
  grouped.expand(true);
  native.expand(true);
  assert.deepEqual(grouped.render(), native.render());
});

await check("an image-bearing read breaks adjacent text groups", async () => {
  const pict = read("picture", [text("image output"), image]);
  const fixtures = [read("left-a"), read("left-b"), pict, read("right-a"), read("right-b")];
  const grouped = await harness(true);
  const native = await harness(false);
  await grouped.batch(fixtures);
  await native.batch(fixtures);
  assert.deepEqual(
    grouped.rows.get(pict.id)!.render(WIDTH),
    native.rows.get(pict.id)!.render(WIDTH),
    "image-bearing call must retain native rendering",
  );
  assert.equal(
    nonblank(fixtures.slice(0, 2).flatMap((f) => grouped.rows.get(f.id)!.render(WIDTH))).length,
    1,
    "left group",
  );
  assert.equal(
    nonblank(fixtures.slice(3).flatMap((f) => grouped.rows.get(f.id)!.render(WIDTH))).length,
    1,
    "right group",
  );
  grouped.expand(true);
  native.expand(true);
  assert.deepEqual(grouped.render(), native.render());
});

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
